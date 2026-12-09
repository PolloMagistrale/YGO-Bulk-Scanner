import { useCallback, useEffect, useRef, useState } from 'react';
import type { Identification } from '../domain/identify';
import type { Edition } from '../domain/model';
import { buildItemInput, initialChoices, type Identified } from '../domain/toItem';
import { startCamera, type CameraFailure, type CameraSession, type TorchControl } from '../scan/camera';
import { meanLuma } from '../scan/imageprep';
import { createOcrEngine, type OcrEngine } from '../scan/ocr';
import { commitReading, handleReading, identifyReading, printKeyOf, type Outcome, type Reading } from '../scan/pipeline';
import { attemptsFor, loadScanPrefs, saveScanPrefs, type ScanMode, type ScanPrefs } from '../scan/prefs';
import { findCard, type CardQuad } from '../scan/cardfind';
import { loadImageFile, readPhoto, readScore } from '../scan/photoRead';
import { CARD_ASPECT, CODE_REGION, NAME_REGION, downscaleTo, guideRect, readCard, type CardRead, type GuideRect, type ReadDebug } from '../scan/reader';
import { ScanTracker, type TrackerState } from '../scan/stability';
import type { NewItemInput } from '../storage/repo';
import { ConfirmForm } from './ConfirmForm';
import { Icon } from './Icon';
import { errorText, useApp } from './context';
import { ImportPanel } from './ImportPanel';
import { Field, LocationSelect, Sheet } from './ui';

const TRACK_W = 64;
const FIND_W = 192;
const TICK_MS = 90;
const LOW_LIGHT_LUMA = 45;
const LOW_LIGHT_TICKS = 10;

interface LogLine {
  id: number;
  text: string;
  kind: 'ok' | 'pending' | 'info';
}

/** Cosa c'è da decidere prima di andare avanti. Le decisioni si mettono in coda: nessuna carta si perde. */
type Decision =
  | { id: number; kind: 'dup'; input: NewItemInput; label: string; key: string; seen: number; thumb?: string }
  | { id: number; kind: 'rarity'; identified: Identified; edition: Edition | null; reading: Reading }
  /** Non riesco a leggere questa carta dal video: chiede una foto fatta con la fotocamera del telefono. */
  | { id: number; kind: 'photo'; reading: Reading; ident: Extract<Identification, { status: 'needs_review' }> };

interface LastCard {
  label: string;
  input: NewItemInput;
  key: string;
  copies: number;
  thumb?: string;
}

/** Stessa area che viene ritagliata per l'OCR, espressa in percentuale del riquadro video. */
/** Contorno della carta trovata (può essere inclinato): percentuali del riquadro video. */
function quadStyle(q: CardQuad | null, v: { w: number; h: number } | null): Record<string, string> | undefined {
  if (!q || !v) return undefined;
  const k = v.w / v.h; // la larghezza vale 1, l'altezza 1/k
  return {
    left: `${q.cx * 100}%`,
    top: `${q.cy * k * 100}%`,
    width: `${q.w * 100}%`,
    height: `${q.h * k * 100}%`,
    transform: `translate(-50%, -50%) rotate(${q.angle}rad)`,
  };
}

function guideStyle(v: { w: number; h: number } | null): { left: string; top: string; width: string; height: string } | undefined {
  if (!v) return undefined;
  const g = guideRect(v.w, v.h);
  return { left: `${(g.x / v.w) * 100}%`, top: `${(g.y / v.h) * 100}%`, width: `${(g.w / v.w) * 100}%`, height: `${(g.h / v.h) * 100}%` };
}


const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

const STATE_TEXT: Record<TrackerState, string> = {
  empty: 'Inquadra una carta: la trovo da solo',
  settling: 'Tieni ferma la carta…',
  await_removal: 'Letta. Rimuovi la carta',
  held: 'Letta. Puoi metterne un\'altra sopra',
};

const MODE_LABELS: Record<ScanMode, string> = {
  fast: 'Veloce',
  balanced: 'Normale (consigliata)',
  max: 'Massima precisione',
};

/** Una stima di quanto è buona una lettura, per scegliere la migliore tra più tentativi. */
// ---------------------------------------------------------------------------

function ManualForm({ onDone }: { onDone?: () => void }) {
  const { repo, catalog, data, scanLocationId, toast, refresh } = useApp();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState<Extract<Outcome, { kind: 'confirm' }> | null>(null);
  const ready = data.catalogMeta !== null;

  const submit = async (): Promise<void> => {
    if (code.trim() === '') return;
    try {
      const outcome = await handleReading(
        { setCodeText: code, setCodeConfidence: 1, nameText: name, edition: null, source: 'manual' },
        { repo, catalog, defaultCondition: data.settings.defaultCondition, locationId: scanLocationId },
      );
      await refresh();
      if (outcome.kind === 'added') {
        toast(`Aggiunta: ${outcome.label}`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
      } else if (outcome.kind === 'pending') {
        toast('Salvata in «Da verificare»');
      } else if (outcome.kind === 'confirm') {
        setConfirm(outcome);
        return;
      }
      setCode('');
      setName('');
      onDone?.();
    } catch (error) {
      toast(errorText(error), undefined, 'error');
    }
  };

  return (
    <>
      <div className="form">
        <Field label="Codice set (es. LOB-IT001)">
          <input value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
        </Field>
        <Field label="Nome (facoltativo, aiuta a verificare)">
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <button type="button" className="primary" disabled={!ready || code.trim() === ''} onClick={() => void submit()}>Cerca e aggiungi</button>
      </div>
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
                toast(`Aggiunta: ${input.cardName}`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
                setConfirm(null);
                setCode('');
                setName('');
                onDone?.();
              } catch (error) {
                toast(errorText(error), undefined, 'error');
              }
            }}
          />
        </Sheet>
      )}
    </>
  );
}

function ScanOptions({ prefs, onPrefs, torch, onTorch, onManual, onStop }: {
  prefs: ScanPrefs;
  onPrefs: (p: ScanPrefs) => void;
  torch: { supported: boolean; on: boolean } | null;
  onTorch: (on: boolean) => void;
  onManual?: () => void;
  onStop?: () => void;
}) {
  const { data, scanLocationId, setScanLocationId } = useApp();
  return (
    <div className="scan-options">
      <div className="opt-group">
        <h4>Luce</h4>
        {torch ? (
          torch.supported ? (
            <button type="button" className={torch.on ? 'primary' : ''} onClick={() => onTorch(!torch.on)}>
              <Icon name="bolt" size={20} /> {torch.on ? 'Spegni la torcia' : 'Accendi la torcia'}
            </button>
          ) : (
            <p className="muted">La torcia non è disponibile su questa fotocamera o in questo browser.</p>
          )
        ) : (
          <p className="muted">Il pulsante torcia compare quando la fotocamera è accesa.</p>
        )}
        <label className="check">
          <input type="checkbox" checked={prefs.autoTorch} onChange={(e) => onPrefs({ ...prefs, autoTorch: e.target.checked })} />
          <span>Accendi la torcia da sola se non riesco a leggere o c'è poca luce</span>
        </label>
      </div>

      <div className="opt-group">
        <h4>Lettura</h4>
        <Field label="Precisione">
          <select value={prefs.mode} onChange={(e) => onPrefs({ ...prefs, mode: e.target.value as ScanMode })}>
            {(Object.keys(MODE_LABELS) as ScanMode[]).map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
          </select>
        </Field>
        <p className="muted small">
          {prefs.mode === 'fast' && 'Legge il codice e salta il nome quando il codice è molto sicuro. Più rapida, un controllo in meno.'}
          {prefs.mode === 'balanced' && 'Legge codice e nome e li confronta; riprova una volta se non è sicura.'}
          {prefs.mode === 'max' && 'Fino a tre letture per carta e servono due letture concordi. La più lenta, la più prudente.'}
        </p>
        <label className="check">
          <input type="checkbox" checked={prefs.showReading} onChange={(e) => onPrefs({ ...prefs, showReading: e.target.checked })} />
          <span>Mostra cosa legge lo scanner (per capire gli errori)</span>
        </label>
      </div>

      <div className="opt-group">
        <h4>Dove vanno le carte</h4>
        <Field label="Le carte scansionate vanno in">
          <LocationSelect value={scanLocationId} onChange={setScanLocationId} locations={data.locations} />
        </Field>
      </div>

      {(onManual || onStop) && (
        <div className="row">
          {onManual && <button type="button" onClick={onManual}><Icon name="keyboard" size={20} /> Inserimento manuale</button>}
          {onStop && <button type="button" className="danger" onClick={onStop}>Ferma fotocamera</button>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

export function ScanView({ active }: { active: boolean }) {
  const { repo, catalog, data, scanLocationId, toast, refresh, run } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<CameraSession | null>(null);
  const torchRef = useRef<TorchControl | null>(null);
  const trackerRef = useRef(new ScanTracker({ mode: 'stack', stableFrames: 6, emptyFrames: 8, captureOnSlide: true, presenceThreshold: 7, changeThreshold: 8, sameThreshold: 5 }));
  const ocrRef = useRef<OcrEngine | null>(null);
  const busyRef = useRef(false);
  const queuedRef = useRef(false);
  const logId = useRef(0);
  const decisionId = useRef(0);
  const lastKeyRef = useRef<string | null>(null);
  const lowLightTicks = useRef(0);
  const lowLightDone = useRef(false);
  const hintTimer = useRef<number | undefined>(undefined);
  const runtime = useRef({ data, scanLocationId, prefs: loadScanPrefs() });
  const captureRef = useRef<(reread?: boolean) => Promise<void>>(async () => undefined);
  const decisionsRef = useRef<Decision[]>([]);
  const lastPendingRef = useRef<string | null>(null);
  /** Stampa per cui l'utente ha detto «No»: non si richiede finché non arriva una carta diversa. */
  const suppressKeyRef = useRef<string | null>(null);

  const [prefs, setPrefsState] = useState<ScanPrefs>(() => loadScanPrefs());
  const [running, setRunning] = useState(false);
  const [vsize, setVsize] = useState<{ w: number; h: number } | null>(null);
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);
  const [camError, setCamError] = useState<CameraFailure | null>(null);
  const [ocrState, setOcrState] = useState<'idle' | 'loading' | 'ready' | { unavailable: string }>('idle');
  const [trackerState, setTrackerState] = useState<TrackerState>('empty');
  const [progress, setProgress] = useState(0);
  const [reading, setReading] = useState(false);
  const [flash, setFlash] = useState<{ id: number; kind: 'ok' | 'pending' | 'confirm' } | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [confirm, setConfirm] = useState<Extract<Outcome, { kind: 'confirm' }> | null>(null);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [last, setLast] = useState<LastCard | null>(null);
  const [sessionCount, setSessionCount] = useState(0);
  const [torchInfo, setTorchInfo] = useState<{ supported: boolean; on: boolean } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [hint, setHintState] = useState<string | null>(null);
  const [sessionPending, setSessionPending] = useState(0);
  const [liveQuad, setLiveQuad] = useState<CardQuad | null>(null);
  const [debug, setDebug] = useState<{ read: ReadDebug; verdict: string } | null>(null);

  runtime.current = { data, scanLocationId, prefs };
  decisionsRef.current = decisions;
  const headDupId = decisions[0]?.kind === 'dup' ? decisions[0].id : null;
  useEffect(() => {
    // La richiesta «quante copie?» scade da sola: nulla viene aggiunto senza una risposta.
    if (headDupId === null) return;
    const t = window.setTimeout(() => {
      const d = decisionsRef.current.find((x) => x.id === headDupId);
      if (d && d.kind === 'dup') suppressKeyRef.current = d.key;
      setDecisions((list) => list.filter((x) => x.id !== headDupId));
    }, 12000);
    return () => window.clearTimeout(t);
  }, [headDupId]);
  const catalogReady = data.catalogMeta !== null;

  const setPrefs = useCallback((next: ScanPrefs) => {
    setPrefsState(next);
    saveScanPrefs(next);
  }, []);

  const setHint = useCallback((text: string | null, ms = 5000) => {
    window.clearTimeout(hintTimer.current);
    setHintState(text);
    if (text) hintTimer.current = window.setTimeout(() => setHintState(null), ms);
  }, []);

  const addLog = useCallback((text: string, kind: LogLine['kind']) => {
    logId.current += 1;
    setLog((l) => [{ id: logId.current, text, kind }, ...l].slice(0, 6));
  }, []);

  const vibrate = (pattern: number | number[]): void => {
    try {
      navigator.vibrate?.(pattern);
    } catch {
      // facoltativo
    }
  };

  // ---- torcia
  const setTorch = useCallback(async (on: boolean): Promise<boolean> => {
    const torch = torchRef.current;
    if (!torch?.supported) return false;
    const result = await torch.set(on);
    setTorchInfo({ supported: true, on: result });
    trackerRef.current.rebaseline();
    return result;
  }, []);

  // ---- esito di una lettura
  const applyOutcome = useCallback(
    async (outcome: Outcome, reading?: Reading) => {
      await refresh();
      const inCamera = sessionRef.current !== null;
      setFlash((f) => ({ id: (f?.id ?? 0) + 1, kind: outcome.kind === 'added' ? 'ok' : outcome.kind === 'pending' ? 'pending' : 'confirm' }));
      if (outcome.kind === 'added') {
        lastKeyRef.current = outcome.key;
        suppressKeyRef.current = null;
        setLast({ label: outcome.label, input: outcome.input, key: outcome.key, copies: outcome.input.quantity ?? 1, thumb: reading?.thumbnail });
        setSessionCount((n) => n + (outcome.input.quantity ?? 1));
        addLog(`Aggiunta: ${outcome.label}`, 'ok');
        vibrate(25);
        if (!inCamera) toast(`Aggiunta: ${outcome.label}`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
      } else if (outcome.kind === 'duplicate') {
        if (suppressKeyRef.current === outcome.key) return; // già detto «No» per questa carta
        setDecisions((list) => {
          // Mai più di una richiesta per la stessa stampa: le riletture della stessa carta non si accumulano.
          const existing = list.find((x) => x.kind === 'dup' && x.key === outcome.key);
          if (existing) return list.map((x) => (x === existing && x.kind === 'dup' ? { ...x, seen: x.seen + 1 } : x));
          vibrate([20, 40, 20]);
          decisionId.current += 1;
          return [...list, { id: decisionId.current, kind: 'dup', input: outcome.input, label: outcome.label, key: outcome.key, seen: 1, thumb: reading?.thumbnail }];
        });
      } else if (outcome.kind === 'pending') {
        addLog(`Da verificare: ${outcome.pending.detail}`, 'pending');
        setSessionPending((n) => n + 1);
        vibrate(60);
        if (!inCamera) toast('Salvata in «Da verificare»');
      } else if (!outcome.identified.needsLanguageChoice && outcome.identified.needsRarityChoice && reading) {
        // Manca solo la rarità: si sceglie con un tocco, senza aprire finestre. Una sola richiesta per stampa.
        const pk = outcome.identified.printKey;
        setDecisions((list) => {
          if (list.some((x) => x.kind === 'rarity' && x.identified.printKey === pk)) return list;
          decisionId.current += 1;
          vibrate([20, 40, 20]);
          return [...list, { id: decisionId.current, kind: 'rarity', identified: outcome.identified, edition: outcome.edition, reading }];
        });
      } else {
        setConfirm(outcome);
      }
    },
    [addLog, refresh, repo, toast],
  );

  // ---- una carta: più tentativi, torcia se non si legge, poi esito
  const captureCard = useCallback(async (reread = false) => {
    const video = videoRef.current;
    const engine = ocrRef.current;
    if (!video || video.videoWidth === 0) return;
    if (busyRef.current) {
      queuedRef.current = true; // un'altra carta è arrivata mentre leggevo: si legge appena finito
      return;
    }
    busyRef.current = true;
    setReading(true);
    try {
      const { data: d, scanLocationId: loc, prefs: p } = runtime.current;
      const deps = { repo, catalog, defaultCondition: d.settings.defaultCondition, locationId: loc, lastKey: lastKeyRef.current };
      if (!engine) {
        const shot = document.createElement('canvas');
        const g = guideRect(video.videoWidth, video.videoHeight);
        shot.width = 160;
        shot.height = Math.round(160 / CARD_ASPECT);
        shot.getContext('2d')?.drawImage(video, g.x, g.y, g.w, g.h, 0, 0, shot.width, shot.height);
        await applyOutcome(await handleReading({ setCodeText: '', setCodeConfidence: 0, nameText: '', edition: null, source: 'ocr', thumbnail: shot.toDataURL('image/jpeg', 0.6) }, deps));
        return;
      }

      const plan = attemptsFor(p.mode);
      let torchRetried = false;
      let tries = 0;
      let stillTried = false;
      for (;;) {
        let best: { read: CardRead; ident: Identification } | null = null;
        let agreed = false;
        let firstKey: string | null = null;
        for (let attempt = 0; attempt < plan.max; attempt++) {
          const g = guideRect(video.videoWidth, video.videoHeight);
          const read = await readCard(video, g, engine, { attempt: attempt + tries, skipNameWhenSure: plan.skipNameWhenSure, keepCrops: p.showReading });
          const ident = await identifyReading(read.reading, catalog);
          setDebug({ read: read.debug, verdict: ident.status === 'identified' ? `Identificata: ${ident.card.names.en}` : ident.detail });
          if (!best || readScore(read, ident) > readScore(best.read, best.ident)) best = { read, ident };
          if (ident.status === 'identified') {
            if (!plan.needAgreement) {
              agreed = true;
              best = { read, ident };
              break;
            }
            if (firstKey === ident.printKey) {
              agreed = true;
              best = { read, ident };
              break;
            }
            firstKey = ident.printKey;
          }
          if (trackerRef.current.getState() !== 'held') break; // la carta è stata mossa: inutile insistere
        }
        if (!best) return;

        const unread = best.read.reading.setCodeText === '';
        if (unread && !torchRetried && p.autoTorch && torchRef.current?.supported && !torchRef.current.on) {
          torchRetried = true;
          await setTorch(true);
          setHint('Non riuscivo a leggere: ho acceso la torcia e riprovo.');
          await sleep(450);
          continue;
        }

        let ident = best.ident;
        if (plan.needAgreement && ident.status === 'identified' && !agreed) {
          ident = { status: 'needs_review', reason: 'confidenza_bassa', detail: 'Le letture della stessa carta non concordano.', candidates: [{ cardId: ident.card.id, name: ident.card.names.en }] };
        }
        if (unread) setHint('Non riesco a leggere il codice. Avvicina la carta, evita i riflessi o illumina meglio, poi tocca «Rileggi».', 7000);
        // Lettura non riuscita: si riprova (con altra preparazione dell'immagine) prima di scrivere qualcosa in «Da verificare».
        if (ident.status === 'needs_review' && !reread && tries < 2 && trackerRef.current.getState() === 'held') {
          tries += 1;
          setHint('Non sono sicuro: riprovo la lettura…', 2500);
          await sleep(500);
          continue;
        }
        // Ultimo tentativo automatico: foto ferma alla massima risoluzione (molto più nitida del video).
        if (ident.status === 'needs_review' && !reread && !stillTried && sessionRef.current) {
          stillTried = true;
          setHint('Provo con una foto ad alta qualità…', 4000);
          const bmp = await sessionRef.current.still();
          if (bmp) {
            try {
              const pr = await readPhoto(bmp, engine, catalog, { keepCrops: p.showReading });
              setDebug({ read: pr.read.debug, verdict: pr.ident.status === 'identified' ? `Identificata (foto HD): ${pr.ident.card.names.en}` : pr.ident.detail });
              if (readScore(pr.read, pr.ident) > readScore(best.read, ident)) {
                best = { read: pr.read, ident: pr.ident };
                ident = pr.ident;
              }
            } finally {
              bmp.close?.();
            }
          }
        }
        // Ancora nulla: niente scritture a caso in «Da verificare». Si chiede una foto fatta con la fotocamera del telefono.
        if (ident.status === 'needs_review' && !reread && sessionRef.current && !decisionsRef.current.some((x) => x.kind === 'photo')) {
          setDecisions((list) => {
            decisionId.current += 1;
            return [...list, { id: decisionId.current, kind: 'photo', reading: best!.read.reading, ident: ident as Extract<Identification, { status: 'needs_review' }> }];
          });
          vibrate([30, 50, 30]);
          return;
        }
        const outcome = await commitReading(best.read.reading, ident, deps);
        if (outcome.kind === 'pending') {
          lastPendingRef.current = outcome.pending.id;
        } else if (reread && lastPendingRef.current && (outcome.kind === 'added' || outcome.kind === 'confirm')) {
          // «Rileggi» è riuscita: la richiesta di verifica lasciata dal tentativo fallito non serve più.
          const stale = lastPendingRef.current;
          lastPendingRef.current = null;
          if (outcome.kind === 'added') await repo.discardPending(stale).catch(() => undefined);
        }
        await applyOutcome(outcome, best.read.reading);
        break;
      }
    } catch (error) {
      addLog(`Lettura non riuscita: ${errorText(error)}`, 'info');
      toast(`Lettura non riuscita: ${errorText(error)}`, undefined, 'error');
    } finally {
      busyRef.current = false;
      setReading(false);
      if (queuedRef.current) {
        queuedRef.current = false;
        void captureRef.current();
      }
    }
  }, [addLog, applyOutcome, catalog, repo, setHint, setTorch, toast]);

  // ---- risposte rapide: copie in più e rarità
  captureRef.current = captureCard;

  const answerDup = useCallback(
    async (decision: Extract<Decision, { kind: 'dup' }>, copies: number) => {
      setDecisions((list) => list.filter((x) => x.id !== decision.id));
      if (copies <= 0) {
        suppressKeyRef.current = decision.key;
        addLog(`Non aggiunta: ${decision.label}`, 'info');
        return;
      }
      const r = await run(() => repo.addItem({ ...decision.input, quantity: copies }));
      if (r.ok) {
        lastKeyRef.current = decision.key;
        setLast((prev) => ({ label: decision.label, input: decision.input, key: decision.key, copies: (prev && prev.key === decision.key ? prev.copies : 0) + copies, thumb: decision.thumb ?? prev?.thumb }));
        setSessionCount((n) => n + copies);
        addLog(`+${copies}: ${decision.label}`, 'ok');
      }
    },
    [addLog, repo, run],
  );

  const addMoreOfLast = useCallback(
    async (n: number) => {
      if (!last) return;
      const r = await run(() => repo.addItem({ ...last.input, quantity: n }));
      if (r.ok) {
        setLast({ ...last, copies: last.copies + n });
        setSessionCount((c) => c + n);
        addLog(`+${n}: ${last.label}`, 'ok');
      }
    },
    [addLog, last, repo, run],
  );

  const reviveCamera = useCallback(async (): Promise<void> => {
    // Dopo aver usato l'app Fotocamera del telefono, il browser può aver fermato il video: lo si riavvia senza perdere i conteggi.
    const video = videoRef.current;
    const track = sessionRef.current?.stream.getVideoTracks()[0];
    if (!video || !sessionRef.current || track?.readyState !== 'live') {
      if (!video || !sessionRef.current) return;
      try {
        sessionRef.current.stop();
        const session = await startCamera(video);
        sessionRef.current = session;
        torchRef.current = session.torch;
        setTorchInfo({ supported: session.torch.supported, on: false });
        trackerRef.current.reset();
      } catch (error) {
        setCamError(error as CameraFailure);
      }
    }
  }, []);

  const answerPhoto = useCallback(
    async (decision: Extract<Decision, { kind: 'photo' }>, file: File | null) => {
      setDecisions((list) => list.filter((x) => x.id !== decision.id));
      const { data: d, scanLocationId: loc } = runtime.current;
      const deps = { repo, catalog, defaultCondition: d.settings.defaultCondition, locationId: loc, lastKey: lastKeyRef.current };
      try {
        let reading = decision.reading;
        let ident: Identification = decision.ident;
        const engine = ocrRef.current;
        if (file && engine) {
          setReading(true);
          setHint('Leggo la foto…', 8000);
          const bmp = await loadImageFile(file);
          try {
            const pr = await readPhoto(bmp, engine, catalog, { thorough: true, keepCrops: runtime.current.prefs.showReading });
            setDebug({ read: pr.read.debug, verdict: pr.ident.status === 'identified' ? `Identificata (foto): ${pr.ident.card.names.en}` : pr.ident.detail });
            if (readScore(pr.read, pr.ident) >= readScore({ reading } as CardRead, ident)) {
              reading = pr.read.reading;
              ident = pr.ident;
            }
          } finally {
            bmp.close?.();
          }
          await reviveCamera();
        }
        await applyOutcome(await commitReading(reading, ident, deps), reading);
      } catch (error) {
        toast(`Lettura non riuscita: ${errorText(error)}`, undefined, 'error');
      } finally {
        setReading(false);
      }
    },
    [applyOutcome, catalog, repo, reviveCamera, setHint, toast],
  );

  const answerRarity = useCallback(
    async (decision: Extract<Decision, { kind: 'rarity' }>, rarity: string | null) => {
      setDecisions((list) => list.filter((x) => x.id !== decision.id));
      const { data: d, scanLocationId: loc } = runtime.current;
      if (rarity === null) {
        const pending = await run(() =>
          commitReading(decision.reading, { status: 'needs_review', reason: 'confidenza_bassa', detail: 'Rarità non scelta.', candidates: [{ cardId: decision.identified.card.id, name: decision.identified.card.names.en }] }, { repo, catalog, defaultCondition: d.settings.defaultCondition, locationId: loc }),
        );
        if (pending.ok) addLog('Rarità non scelta: salvata in «Da verificare»', 'pending');
        return;
      }
      const built = buildItemInput(decision.identified, { ...initialChoices(decision.identified, { condition: d.settings.defaultCondition, locationId: loc, edition: decision.edition }), rarity });
      if (!built.ok) return;
      const r = await run(() => repo.addItem(built.input));
      if (r.ok) {
        const key = printKeyOf(built.input);
        lastKeyRef.current = key;
        const label = `${built.input.cardName} (${built.input.setCode})`;
        setLast({ label, input: built.input, key, copies: 1, thumb: decision.reading.thumbnail });
        setSessionCount((n) => n + 1);
        addLog(`Aggiunta: ${label}`, 'ok');
      }
    },
    [addLog, catalog, repo, run],
  );

  // ---- ciclo di acquisizione
  const trackCanvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!running) return;
    const canvas = (trackCanvas.current ??= document.createElement('canvas'));
    let tick = 0;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.readyState < 2) return;
      // Tutta l'inquadratura, non un riquadro fisso: la carta può stare dove vuole.
      const TRACK_H = Math.max(16, Math.round((TRACK_W * video.videoHeight) / video.videoWidth));
      if (canvas.width !== TRACK_W || canvas.height !== TRACK_H) {
        canvas.width = TRACK_W;
        canvas.height = TRACK_H;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, TRACK_W, TRACK_H);
      const rgba = ctx.getImageData(0, 0, TRACK_W, TRACK_H).data;
      const gray = new Uint8Array(TRACK_W * TRACK_H);
      for (let i = 0; i < gray.length; i++) gray[i] = (rgba[i * 4]! * 77 + rgba[i * 4 + 1]! * 150 + rgba[i * 4 + 2]! * 29) >> 8;
      // contorno della carta trovata, mostrato a schermo (ogni ~270 ms)
      tick++;
      if (tick % 3 === 0) {
        const small = downscaleTo(video, FIND_W);
        const fctx = small.getContext('2d', { willReadFrequently: true });
        if (fctx) {
          const q = findCard(fctx.getImageData(0, 0, small.width, small.height));
          const good = q && q.score >= 0.6 ? q : null;
          setLiveQuad((prev) => (prev && good && Math.abs(prev.cx - good.cx) < 0.006 && Math.abs(prev.cy - good.cy) < 0.006 && Math.abs(prev.w - good.w) < 0.006 && Math.abs(prev.angle - good.angle) < 0.01 ? prev : good));
        }
      }
      const out = trackerRef.current.push({ width: TRACK_W, height: TRACK_H, data: gray });
      setTrackerState(out.state);
      setProgress(out.progress);
      if (out.capture) void captureRef.current();

      // poca luce: torcia automatica (una sola volta per sessione, per non farla lampeggiare)
      const t = torchRef.current;
      if (runtime.current.prefs.autoTorch && t?.supported && !t.on && !lowLightDone.current) {
        lowLightTicks.current = meanLuma(gray) < LOW_LIGHT_LUMA ? lowLightTicks.current + 1 : 0;
        if (lowLightTicks.current >= LOW_LIGHT_TICKS) {
          lowLightDone.current = true;
          void setTorch(true);
          setHint('Poca luce: ho acceso la torcia.');
        }
      }
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [running, setTorch, setHint]);

  // ---- adatta il riquadro al video senza deformarlo
  useEffect(() => {
    const stage = stageRef.current;
    if (!running || !stage || !vsize) return;
    const compute = (): void => {
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      if (w === 0 || h === 0) return;
      const k = Math.min(w / vsize.w, h / vsize.h);
      setFit({ w: Math.floor(vsize.w * k), h: Math.floor(vsize.h * k) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [running, vsize]);

  // ---- a schermo intero niente scorrimento della pagina; lo schermo resta acceso
  useEffect(() => {
    if (!running) return;
    document.documentElement.classList.add('scanning');
    let lock: { release(): Promise<void> } | null = null;
    const request = async (): Promise<void> => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
        lock = (await wl?.request('screen')) ?? null;
      } catch {
        lock = null; // facoltativo
      }
    };
    void request();
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void request();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.documentElement.classList.remove('scanning');
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [running]);

  const stop = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    torchRef.current = null;
    queuedRef.current = false;
    setRunning(false);
    setLiveQuad(null);
    setDrawer(false);
    setTorchInfo(null);
    setTrackerState('empty');
    setProgress(0);
    setHint(null);
    // Nulla va perso: le scelte di rarità non fatte finiscono in «Da verificare», le copie non confermate si segnalano.
    const list = decisionsRef.current;
    setDecisions([]);
    if (list.length > 0) {
      const { data: d, scanLocationId: loc } = runtime.current;
      for (const x of list) {
        if (x.kind === 'photo') {
          void commitReading(x.reading, x.ident, { repo, catalog, defaultCondition: d.settings.defaultCondition, locationId: loc }).then(() => refresh());
        }
        if (x.kind === 'rarity') {
          void commitReading(x.reading, { status: 'needs_review', reason: 'confidenza_bassa', detail: 'Rarità non scelta.', candidates: [{ cardId: x.identified.card.id, name: x.identified.card.names.en }] }, { repo, catalog, defaultCondition: d.settings.defaultCondition, locationId: loc }).then(() => refresh());
        }
      }
      const dups = list.filter((x) => x.kind === 'dup').length;
      const rars = list.length - dups;
      toast(`${rars > 0 ? `${rars} in «Da verificare». ` : ''}${dups > 0 ? `${dups} carte uguali non aggiunte (nessuna risposta).` : ''}`.trim());
    }
  }, [catalog, refresh, repo, setHint, toast]);

  useEffect(
    () => () => {
      sessionRef.current?.stop();
      void ocrRef.current?.terminate();
    },
    [],
  );

  // Lasciando la scheda la fotocamera si spegne: niente acquisizioni in background.
  useEffect(() => {
    if (!active && sessionRef.current) stop();
  }, [active, stop]);

  const start = async (): Promise<void> => {
    setCamError(null);
    const video = videoRef.current;
    if (!video) return;
    try {
      const session = await startCamera(video);
      sessionRef.current = session;
      torchRef.current = session.torch;
      setTorchInfo({ supported: session.torch.supported, on: false });
      trackerRef.current.reset();
      lastKeyRef.current = null;
      suppressKeyRef.current = null;
      lowLightTicks.current = 0;
      lowLightDone.current = false;
      setSessionCount(0);
      setSessionPending(0);
      lastPendingRef.current = null;
      setLast(null);
      setDecisions([]);
      setRunning(true);
    } catch (error) {
      setCamError(error as CameraFailure);
      return;
    }
    await ensureOcr();
  };

  /** L'OCR si carica una volta sola, alla prima necessità (scanner o importazione). */
  const ocrLoading = useRef<Promise<OcrEngine | null> | null>(null);
  const ensureOcr = useCallback((): Promise<OcrEngine | null> => {
    if (ocrRef.current) return Promise.resolve(ocrRef.current);
    if (!ocrLoading.current) {
      setOcrState('loading');
      ocrLoading.current = createOcrEngine(`${import.meta.env.BASE_URL}ocr/`)
        .then((engine) => {
          ocrRef.current = engine;
          setOcrState('ready');
          return engine;
        })
        .catch((error) => {
          setOcrState({ unavailable: errorText(error) });
          ocrLoading.current = null;
          return null;
        });
    }
    return ocrLoading.current;
  }, []);

  const head = decisions[0];
  const fitStyle = fit ? { width: `${fit.w}px`, height: `${fit.h}px` } : undefined;
  const statusText = reading ? 'Lettura in corso…' : STATE_TEXT[trackerState];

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
          <p>Avvia la fotocamera e inquadra una carta: la trova da sola, ovunque sia. Tienila ferma e la lettura parte. Per la successiva falla scivolare sopra, senza togliere la prima.</p>
        </div>
      )}

      {camError && <div className="banner error" role="alert">{camError.message}</div>}
      {typeof ocrState === 'object' && (
        <div className="banner warn" role="status">
          OCR non disponibile ({ocrState.unavailable}). Le carte inquadrate finiranno in «Da verificare» con la loro foto; puoi usare l'inserimento manuale.
        </div>
      )}
      {ocrState === 'loading' && <div className="banner">Caricamento OCR locale…</div>}

      {!running && (
        <>
          <div className="row">
            <button type="button" className="primary big" onClick={() => void start()} disabled={!catalogReady}><Icon name="scan" /> Avvia fotocamera</button>
          </div>
          <ImportPanel getEngine={ensureOcr} />
          <details className="manual">
            <summary>Opzioni dello scanner</summary>
            <ScanOptions prefs={prefs} onPrefs={setPrefs} torch={null} onTorch={() => undefined} />
          </details>
          <details className="manual">
            <summary>Inserimento manuale</summary>
            <ManualForm />
          </details>
          <ul className="log" aria-label="Ultime letture">
            {log.map((l) => (
              <li key={l.id} className={l.kind}>{l.text}</li>
            ))}
          </ul>
        </>
      )}

      {/* Schermo intero: la pagina non scorre, tutto è sul video. */}
      <div className="scanner" hidden={!running} data-state={trackerState}>
        <div className="scanner-top">
          <button type="button" className="hud-btn" onClick={stop} aria-label="Chiudi fotocamera"><Icon name="close" /></button>
          <span className="hud-count" aria-live="polite">{sessionCount} {sessionCount === 1 ? 'carta' : 'carte'}{sessionPending > 0 ? ` · ${sessionPending} da verificare` : ''}</span>
          <span className="hud-spacer" />
          <button type="button" className="hud-btn" onClick={() => void captureRef.current(true)} aria-label="Rileggi la carta"><Icon name="refresh" /></button>
          <button
            type="button"
            className={`hud-btn ${torchInfo?.on ? 'on' : ''}`}
            aria-label="Torcia"
            aria-pressed={torchInfo?.on ?? false}
            disabled={!torchInfo?.supported}
            title={torchInfo?.supported ? 'Accendi o spegni la torcia' : 'Torcia non disponibile'}
            onClick={() => void setTorch(!(torchInfo?.on ?? false))}
          >
            <Icon name="bolt" />
          </button>
        </div>

        <div className="scanner-stage" ref={stageRef}>
          <div className="camera-box" data-state={trackerState} style={fitStyle}>
            <video
              ref={videoRef}
              playsInline
              muted
              onLoadedMetadata={(e) => setVsize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
            />
            <div className="guide" data-state={trackerState} data-found={liveQuad ? 'yes' : 'no'} style={quadStyle(liveQuad, vsize) ?? guideStyle(vsize)}>
              <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
              <span className="scanline" />
              {prefs.showReading && (
                <>
                  <span className="region" style={{ left: `${NAME_REGION.x0 * 100}%`, top: `${NAME_REGION.y0 * 100}%`, width: `${(NAME_REGION.x1 - NAME_REGION.x0) * 100}%`, height: `${(NAME_REGION.y1 - NAME_REGION.y0) * 100}%` }}><b>nome</b></span>
                  <span className="region" style={{ left: `${CODE_REGION.x0 * 100}%`, top: `${CODE_REGION.y0 * 100}%`, width: `${(CODE_REGION.x1 - CODE_REGION.x0) * 100}%`, height: `${(CODE_REGION.y1 - CODE_REGION.y0) * 100}%` }}><b>codice</b></span>
                </>
              )}
              <div className="guide-bar" style={{ transform: `scaleX(${progress})` }} />
            </div>
            {flash && (
              <div key={flash.id} className="scan-pop" data-kind={flash.kind} aria-hidden="true" onAnimationEnd={(e) => { if (e.target === e.currentTarget) setFlash(null); }}>
                <span className="scan-pop-ring" />
                <span className="scan-pop-badge">{flash.kind === 'ok' ? <Icon name="check" size={34} /> : <b>?</b>}</span>
              </div>
            )}
          </div>

          {hint && <div className="scanner-hint" role="status">{hint}</div>}

          {prefs.showReading && debug && (
            <div className="scan-debug" aria-live="polite">
              <div><b>Codice:</b> {debug.read.codeRaw.replace(/\s+/g, ' ') || '—'}</div>
              <div><b>Nome:</b> {debug.read.nameRaw.replace(/\s+/g, ' ') || '—'}</div>
              <div><b>Esito:</b> {debug.verdict}</div>
              <div className="muted small">{debug.read.ms} ms · tentativo {debug.read.attempt + 1} · {debug.read.passes.join(', ')}</div>
              <div className="crops">
                {debug.read.codeCrop && <img src={debug.read.codeCrop} alt="Ritaglio del codice" />}
                {debug.read.nameCrop && <img src={debug.read.nameCrop} alt="Ritaglio del nome" />}
              </div>
            </div>
          )}
        </div>

        <div className="scanner-bottom">
          {head?.kind === 'dup' && (
            <div className="decision" role="group" aria-label="Copie della stessa carta">
              <div className="decision-card">
                {head.thumb && <img className="last-thumb" src={head.thumb} alt="" />}
                <p><strong>{head.input.cardName}</strong><br /><span className="last-set">{head.input.setName} · {head.input.setCode}</span><br />Un'altra copia? Quante aggiungo?</p>
              </div>
              <div className="quick">
                {[1, 2, 3, 4].map((n) => <button key={n} type="button" className="primary" onClick={() => void answerDup(head, n)}>+{n}</button>)}
                <button type="button" onClick={() => void answerDup(head, 0)}>No</button>
              </div>
              {decisions.length > 1 && <small className="muted">Altre {decisions.length - 1} in attesa</small>}
            </div>
          )}
          {head?.kind === 'photo' && (
            <div className="decision" role="group" aria-label="Foto della carta">
              <div className="decision-card">
                {head.reading.thumbnail && <img className="last-thumb" src={head.reading.thumbnail} alt="" />}
                <p><strong>Non riesco a leggere questa carta.</strong><br />Scatta una foto da vicino, con la carta ben dritta e senza riflessi.</p>
              </div>
              <div className="quick">
                <label className="button primary">
                  Scatta una foto
                  <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; void answerPhoto(head, f); }} />
                </label>
                <label className="button">
                  Scegli dalla galleria
                  <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; void answerPhoto(head, f); }} />
                </label>
                <button type="button" onClick={() => void answerPhoto(head, null)}>Salta</button>
              </div>
              {decisions.length > 1 && <small className="muted">Altre {decisions.length - 1} in attesa</small>}
            </div>
          )}
          {head?.kind === 'rarity' && (
            <div className="decision" role="group" aria-label="Scelta della rarità">
              <p><strong>{head.identified.card.names.en}</strong> ({head.identified.setCode.printed}): quale rarità?</p>
              <div className="quick">
                {head.identified.rarity.options.map((r) => <button key={r} type="button" className="primary" onClick={() => void answerRarity(head, r)}>{r}</button>)}
                <button type="button" onClick={() => void answerRarity(head, null)}>Dopo</button>
              </div>
              {decisions.length > 1 && <small className="muted">Altre {decisions.length - 1} in attesa</small>}
            </div>
          )}
          {!head && last && (
            <div className="last-card">
              {last.thumb && <img className="last-thumb" src={last.thumb} alt="" />}
              <div className="last-text">
                <strong>{last.input.cardName}</strong>
                <span className="last-set">{last.input.setName} · {last.input.setCode}</span>
                <small>{last.input.rarity}{last.copies > 1 ? ` · ×${last.copies}` : ''}</small>
              </div>
              <div className="quick small">
                {[1, 2, 3].map((n) => <button key={n} type="button" onClick={() => void addMoreOfLast(n)} aria-label={`Aggiungi altre ${n} copie`}>+{n}</button>)}
                <button type="button" onClick={async () => { const r = await run(() => repo.undoLast()); if (r.ok) { setLast(null); lastKeyRef.current = null; setSessionCount((c) => Math.max(0, c - 1)); addLog(`Annullata: ${r.value.summary}`, 'info'); } }}>Annulla</button>
              </div>
            </div>
          )}
          <div className="camera-status" aria-live="polite">{statusText}</div>
          <button type="button" className="drawer-handle" aria-expanded={drawer} onClick={() => setDrawer((o) => !o)}>
            <Icon name={drawer ? 'chevron-down' : 'chevron-up'} size={20} /> Opzioni
          </button>
          <div className="drawer" data-open={drawer}>
            <ScanOptions
              prefs={prefs}
              onPrefs={setPrefs}
              torch={torchInfo}
              onTorch={(on) => void setTorch(on)}
              onManual={() => { setDrawer(false); setManualOpen(true); }}
              onStop={stop}
            />
          </div>
        </div>
      </div>

      {manualOpen && (
        <Sheet title="Inserimento manuale" onClose={() => setManualOpen(false)}>
          <ManualForm onDone={() => setManualOpen(false)} />
        </Sheet>
      )}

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
                setLast({ label: `${input.cardName} (${input.setCode})`, input, key: printKeyOf(input), copies: input.quantity ?? 1 });
                lastKeyRef.current = printKeyOf(input);
                setSessionCount((n) => n + (input.quantity ?? 1));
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
