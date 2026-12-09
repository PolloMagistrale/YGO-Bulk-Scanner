import { useCallback, useEffect, useRef, useState } from 'react';
import type { Edition } from '../domain/model';
import { startCamera, type CameraFailure, type CameraSession } from '../scan/camera';
import { extractFromWords } from '../scan/extract';
import { createOcrEngine, type OcrEngine } from '../scan/ocr';
import { handleReading, type Outcome, type Reading } from '../scan/pipeline';
import { ScanTracker, type TrackerState } from '../scan/stability';
import { ConfirmForm } from './ConfirmForm';
import { Icon } from './Icon';
import { errorText, useApp } from './context';
import { Field, LocationSelect, Sheet } from './ui';

const CARD_ASPECT = 59 / 86; // larghezza / altezza di una carta Yu-Gi-Oh!
const TRACK_W = 48;
const TRACK_H = 68;
const TICK_MS = 120;

interface LogLine {
  id: number;
  text: string;
  kind: 'ok' | 'pending' | 'info';
}

/** Stessa area che viene ritagliata per l'OCR, espressa in percentuale del riquadro video. */
function guideStyle(v: { w: number; h: number } | null): { left: string; top: string; width: string; height: string } | undefined {
  if (!v) return undefined;
  const g = guideRect(v.w, v.h);
  return { left: `${(g.x / v.w) * 100}%`, top: `${(g.y / v.h) * 100}%`, width: `${(g.w / v.w) * 100}%`, height: `${(g.h / v.h) * 100}%` };
}

/** Rettangolo guida, in pixel del video, centrato e con proporzioni di carta. */
function guideRect(vw: number, vh: number): { x: number; y: number; w: number; h: number } {
  let h = vh * 0.92;
  let w = h * CARD_ASPECT;
  if (w > vw * 0.92) {
    w = vw * 0.92;
    h = w / CARD_ASPECT;
  }
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

const STATE_TEXT: Record<TrackerState, string> = {
  empty: 'Appoggia una carta nell\'inquadratura',
  settling: 'Tieni ferma la carta…',
  await_removal: 'Letta. Rimuovi la carta',
};

export function ScanView({ active }: { active: boolean }) {
  const { repo, catalog, data, scanLocationId, setScanLocationId, toast, refresh } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const sessionRef = useRef<CameraSession | null>(null);
  const trackerRef = useRef(new ScanTracker());
  const ocrRef = useRef<OcrEngine | null>(null);
  const busyRef = useRef(false);
  const logId = useRef(0);

  const [running, setRunning] = useState(false);
  const [vsize, setVsize] = useState<{ w: number; h: number } | null>(null);
  const [camError, setCamError] = useState<CameraFailure | null>(null);
  const [ocrState, setOcrState] = useState<'idle' | 'loading' | 'ready' | { unavailable: string }>('idle');
  const [trackerState, setTrackerState] = useState<TrackerState>('empty');
  const [progress, setProgress] = useState(0);
  const [reading, setReading] = useState(false);
  const [flash, setFlash] = useState<{ id: number; kind: 'ok' | 'pending' | 'confirm' } | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [confirm, setConfirm] = useState<Extract<Outcome, { kind: 'confirm' }> | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [manualName, setManualName] = useState('');

  const catalogReady = data.catalogMeta !== null;

  const addLog = useCallback((text: string, kind: LogLine['kind']) => {
    logId.current += 1;
    setLog((l) => [{ id: logId.current, text, kind }, ...l].slice(0, 6));
  }, []);

  /** Esito comune a fotocamera e inserimento manuale. */
  const applyOutcome = useCallback(
    async (outcome: Outcome) => {
      await refresh();
      setFlash((f) => ({ id: (f?.id ?? 0) + 1, kind: outcome.kind === 'added' ? 'ok' : outcome.kind === 'pending' ? 'pending' : 'confirm' }));
      if (outcome.kind === 'added') {
        addLog(`Aggiunta: ${outcome.label}`, 'ok');
        toast(`Aggiunta: ${outcome.label}`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
      } else if (outcome.kind === 'pending') {
        addLog(`Da verificare: ${outcome.pending.detail}`, 'pending');
        toast('Salvata in «Da verificare»');
      } else {
        setConfirm(outcome);
      }
    },
    [addLog, refresh, repo, toast],
  );

  const process = useCallback(
    async (input: Reading) => {
      try {
        await applyOutcome(await handleReading(input, { repo, catalog, defaultCondition: data.settings.defaultCondition, locationId: scanLocationId }));
      } catch (error) {
        addLog(`Errore: ${errorText(error)}`, 'info');
        toast(errorText(error), undefined, 'error');
      }
    },
    [addLog, applyOutcome, catalog, data.settings.defaultCondition, repo, scanLocationId, toast],
  );

  // ---- ciclo di acquisizione
  const trackCanvas = useRef<HTMLCanvasElement | null>(null);
  const captureCard = useCallback(async () => {
    const video = videoRef.current;
    if (!video || busyRef.current) return;
    busyRef.current = true;
    setReading(true);
    try {
      const g = guideRect(video.videoWidth, video.videoHeight);
      const shot = document.createElement('canvas');
      shot.width = Math.round(g.w);
      shot.height = Math.round(g.h);
      shot.getContext('2d')?.drawImage(video, g.x, g.y, g.w, g.h, 0, 0, shot.width, shot.height);
      const thumb = document.createElement('canvas');
      thumb.width = 160;
      thumb.height = Math.round(160 / CARD_ASPECT);
      thumb.getContext('2d')?.drawImage(shot, 0, 0, thumb.width, thumb.height);
      const thumbnail = thumb.toDataURL('image/jpeg', 0.6);

      let input: Reading;
      const engine = ocrRef.current;
      if (engine) {
        const result = await engine.recognize(shot);
        const e = extractFromWords(result.words, shot.height);
        input = { setCodeText: e.setCodeText, setCodeConfidence: e.setCodeConfidence, nameText: e.nameText, edition: e.edition as Edition | null, source: 'ocr', thumbnail, rawText: e.rawText };
      } else {
        input = { setCodeText: '', setCodeConfidence: 0, nameText: '', edition: null, source: 'ocr', thumbnail };
      }
      await process(input);
    } catch (error) {
      addLog(`Lettura non riuscita: ${errorText(error)}`, 'info');
      toast(`Lettura non riuscita: ${errorText(error)}`, undefined, 'error');
    } finally {
      busyRef.current = false;
      setReading(false);
    }
  }, [addLog, process, toast]);

  useEffect(() => {
    if (!running) return;
    const canvas = (trackCanvas.current ??= document.createElement('canvas'));
    canvas.width = TRACK_W;
    canvas.height = TRACK_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || !ctx || video.videoWidth === 0 || video.readyState < 2) return;
      const g = guideRect(video.videoWidth, video.videoHeight);
      ctx.drawImage(video, g.x, g.y, g.w, g.h, 0, 0, TRACK_W, TRACK_H);
      const rgba = ctx.getImageData(0, 0, TRACK_W, TRACK_H).data;
      const gray = new Uint8Array(TRACK_W * TRACK_H);
      for (let i = 0; i < gray.length; i++) gray[i] = (rgba[i * 4]! * 77 + rgba[i * 4 + 1]! * 150 + rgba[i * 4 + 2]! * 29) >> 8;
      const out = trackerRef.current.push({ width: TRACK_W, height: TRACK_H, data: gray });
      setTrackerState(out.state);
      setProgress(out.progress);
      if (out.capture) void captureCard();
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [running, captureCard]);

  const stop = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setRunning(false);
    setTrackerState('empty');
    setProgress(0);
  }, []);

  useEffect(
    () => () => {
      sessionRef.current?.stop();
      void ocrRef.current?.terminate();
    },
    [],
  );

  // Lasciando la scheda la fotocamera si spegne: niente acquisizioni in background.
  useEffect(() => {
    if (!active) stop();
  }, [active, stop]);

  const start = async (): Promise<void> => {
    setCamError(null);
    const video = videoRef.current;
    if (!video) return;
    try {
      sessionRef.current = await startCamera(video);
      trackerRef.current.reset();
      setRunning(true);
    } catch (error) {
      setCamError(error as CameraFailure);
      return;
    }
    if (!ocrRef.current && ocrState !== 'loading') {
      setOcrState('loading');
      try {
        ocrRef.current = await createOcrEngine(`${import.meta.env.BASE_URL}ocr/`);
        setOcrState('ready');
      } catch (error) {
        setOcrState({ unavailable: errorText(error) });
      }
    }
  };

  const manualSubmit = async (): Promise<void> => {
    if (manualCode.trim() === '') return;
    await process({ setCodeText: manualCode, setCodeConfidence: 1, nameText: manualName, edition: null, source: 'manual' });
    setManualCode('');
    setManualName('');
  };

  return (
    <section className="view scan">
      {!catalogReady && (
        <div className="banner warn">
          Prima di scansionare serve il catalogo carte. Vai in <strong>Altro → Catalogo</strong> per scaricarlo o importarlo da file.
        </div>
      )}

      {!running && (
        <div className="scan-hero">
          <div className="hero-card" aria-hidden="true">
            <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
            <span className="hero-diamond" />
            <span className="hero-line" />
          </div>
          <h2>Pronto per il duello?</h2>
          <p>Avvia la fotocamera e appoggia una carta nella guida. Tienila ferma: la lettura parte da sola. Poi rimuovila e passa alla prossima.</p>
        </div>
      )}

      <div
        className="camera-box"
        data-state={trackerState}
        hidden={!running}
        style={vsize ? { aspectRatio: `${vsize.w} / ${vsize.h}`, width: `min(100%, calc(70dvh * ${vsize.w / vsize.h}))` } : undefined}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          onLoadedMetadata={(e) => setVsize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        />
        <div className="guide" data-state={trackerState} style={guideStyle(vsize)}>
          <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
          <span className="scanline" />
          <div className="guide-bar" style={{ transform: `scaleX(${progress})` }} />
        </div>
        {flash && (
          <div key={flash.id} className="scan-pop" data-kind={flash.kind} aria-hidden="true" onAnimationEnd={(e) => { if (e.target === e.currentTarget) setFlash(null); }}>
            <span className="scan-pop-ring" />
            <span className="scan-pop-badge">{flash.kind === 'ok' ? <Icon name="check" size={34} /> : <b>?</b>}</span>
          </div>
        )}
        <div className="camera-status" aria-live="polite">{reading ? 'Lettura in corso…' : STATE_TEXT[trackerState]}</div>
      </div>

      {camError && <div className="banner error" role="alert">{camError.message}</div>}
      {typeof ocrState === 'object' && (
        <div className="banner warn" role="status">
          OCR non disponibile ({ocrState.unavailable}). Le carte inquadrate finiranno in «Da verificare» con la loro foto; puoi usare l'inserimento manuale qui sotto.
        </div>
      )}
      {ocrState === 'loading' && <div className="banner">Caricamento OCR locale…</div>}

      <div className="row">
        {!running ? (
          <button type="button" className="primary big" onClick={() => void start()} disabled={!catalogReady}><Icon name="scan" /> Avvia fotocamera</button>
        ) : (
          <button type="button" className="big" onClick={stop}>Ferma fotocamera</button>
        )}
      </div>

      <Field label="Le carte scansionate vanno in">
        <LocationSelect value={scanLocationId} onChange={setScanLocationId} locations={data.locations} />
      </Field>

      <details className="manual" open={!running}>
        <summary>Inserimento manuale</summary>
        <div className="form">
          <Field label="Codice set (es. LOB-IT001)">
            <input value={manualCode} onChange={(e) => setManualCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
          </Field>
          <Field label="Nome (facoltativo, aiuta a verificare)">
            <input value={manualName} onChange={(e) => setManualName(e.target.value)} />
          </Field>
          <button type="button" className="primary" disabled={!catalogReady || manualCode.trim() === ''} onClick={() => void manualSubmit()}>Cerca e aggiungi</button>
        </div>
      </details>

      <ul className="log" aria-label="Ultime letture">
        {log.map((l) => (
          <li key={l.id} className={l.kind}>{l.text}</li>
        ))}
      </ul>

      {confirm && (
        <Sheet title="Conferma carta" onClose={() => setConfirm(null)}>
          <ConfirmForm
            identified={confirm.identified}
            edition={confirm.edition}
            onCancel={() => setConfirm(null)}
            onSubmit={async (input) => {
              try {
                await repo.addItem(input);
                await refresh();
                addLog(`Aggiunta: ${input.cardName} (${input.setCode})`, 'ok');
                toast(`Aggiunta: ${input.cardName}`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
                setConfirm(null);
              } catch (error) {
                toast(errorText(error), undefined, 'error');
              }
            }}
          />
        </Sheet>
      )}
    </section>
  );
}
