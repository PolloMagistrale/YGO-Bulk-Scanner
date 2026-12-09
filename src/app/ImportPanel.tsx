import { useCallback, useRef, useState } from 'react';
import type { Identified } from '../domain/toItem';
import { buildItemInput, initialChoices } from '../domain/toItem';
import type { Edition } from '../domain/model';
import { readCsvTable, reviewRowsToCsv, verifyRows, type ImportRow, type RowResult } from '../import/csv';
import { openPdf } from '../import/pdf';
import { linesFromPieces, rowsFromLines } from '../import/textRows';
import type { OcrEngine } from '../scan/ocr';
import { commitReading, printKeyOf, type Reading } from '../scan/pipeline';
import { loadImageFile, readPhoto } from '../scan/photoRead';
import { errorText, useApp } from './context';
import { downloadText, readFileText, stamp } from './files';
import { Icon } from './Icon';

type Kind = 'foto' | 'pdf' | 'csv' | 'testo';

interface Job {
  id: number;
  name: string;
  kind: Kind;
  state: 'working' | 'done' | 'error';
  /** Una riga di avanzamento o di esito per volta, in ordine. */
  lines: string[];
  thumb?: string;
  report?: RowResult[];
  reportDone?: string;
  choose?: { identified: Identified; edition: Edition | null; reading: Reading };
}

function kindOf(file: File, head: Uint8Array): Kind | null {
  const name = file.name.toLowerCase();
  const sig = String.fromCharCode(...head.slice(0, 5));
  if (sig.startsWith('%PDF') || file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/.test(name)) return 'foto';
  if (/\.(csv|tsv)$/.test(name) || file.type === 'text/csv') return 'csv';
  if (/\.(txt|text)$/.test(name) || file.type.startsWith('text/')) return 'testo';
  return null;
}

/**
 * Importa foto, PDF e CSV. Regola: una foto riconosciuta con certezza si aggiunge (come lo scanner);
 * PDF e CSV passano da un RAPPORTO che si conferma a mano; ogni dubbio finisce in «Da verificare».
 */
export function ImportPanel({ getEngine }: { getEngine: () => Promise<OcrEngine | null> }) {
  const { repo, catalog, data, scanLocationId, refresh, toast } = useApp();
  const [jobs, setJobs] = useState<Job[]>([]);
  const nextId = useRef(0);

  const patch = useCallback((id: number, fn: (j: Job) => Job): void => {
    setJobs((list) => list.map((j) => (j.id === id ? fn(j) : j)));
  }, []);
  const say = useCallback((id: number, line: string): void => patch(id, (j) => ({ ...j, lines: [...j.lines, line] })), [patch]);

  const deps = useCallback(
    () => ({ repo, catalog, defaultCondition: data.settings.defaultCondition, locationId: scanLocationId, lastKey: null }),
    [catalog, data.settings.defaultCondition, repo, scanLocationId],
  );

  /** Una foto con UNA carta: la legge e applica le stesse regole dello scanner. */
  const importCardImage = useCallback(
    async (id: number, source: ImageBitmap | HTMLCanvasElement, label: string): Promise<void> => {
      const engine = await getEngine();
      if (!engine) {
        say(id, `${label}: OCR non disponibile, la carta non è stata letta.`);
        return;
      }
      const pr = await readPhoto(source, engine, catalog, { thorough: true });
      const reading = pr.read.reading;
      const outcome = await commitReading(reading, pr.ident, deps());
      await refresh();
      patch(id, (j) => ({ ...j, thumb: j.thumb ?? reading.thumbnail }));
      if (outcome.kind === 'added') say(id, `${label}: aggiunta ${outcome.label} · ${outcome.input.rarity}`);
      else if (outcome.kind === 'pending') say(id, `${label}: non sicura, messa in «Da verificare» (${outcome.pending.detail})`);
      else if (outcome.kind === 'confirm' && !outcome.identified.needsLanguageChoice && outcome.identified.needsRarityChoice) {
        say(id, `${label}: ${outcome.identified.card.names.en} (${outcome.identified.setCode.printed}) · scegli la rarità qui sotto`);
        patch(id, (j) => ({ ...j, choose: { identified: outcome.identified, edition: outcome.edition, reading } }));
      } else if (outcome.kind === 'confirm') {
        const p = await repo.addPending({ reason: 'lingua_da_scegliere', detail: 'Carta riconosciuta ma la lingua non si ricava dal codice.', capture: { setCodeText: reading.setCodeText, nameText: reading.nameText, thumbnail: reading.thumbnail }, candidates: [{ cardId: outcome.identified.card.id, name: outcome.identified.card.names.en }] });
        await refresh();
        say(id, `${label}: ${p.detail} In «Da verificare».`);
      } else say(id, `${label}: stessa carta già inserita.`);
    },
    [catalog, deps, getEngine, patch, refresh, repo, say],
  );

  const verify = useCallback(
    async (id: number, rows: ImportRow[]): Promise<void> => {
      const results = await verifyRows(rows, { catalog, defaultCondition: data.settings.defaultCondition, defaultLocationId: scanLocationId, locations: data.locations });
      const ok = results.filter((r) => r.status === 'ok').length;
      say(id, `${rows.length} righe lette: ${ok} verificate, ${results.length - ok} da controllare. Nulla è stato ancora aggiunto.`);
      patch(id, (j) => ({ ...j, report: results }));
    },
    [catalog, data.locations, data.settings.defaultCondition, patch, say, scanLocationId],
  );

  const run = useCallback(
    async (file: File): Promise<void> => {
      nextId.current += 1;
      const id = nextId.current;
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const kind = kindOf(file, head);
      if (!kind) {
        setJobs((l) => [{ id, name: file.name, kind: 'testo', state: 'error', lines: ['Formato non supportato. Usa foto (JPG, PNG, WebP), PDF o CSV.'] }, ...l]);
        return;
      }
      setJobs((l) => [{ id, name: file.name, kind, state: 'working', lines: [] }, ...l]);
      try {
        if (kind === 'foto') {
          const bmp = await loadImageFile(file);
          try {
            await importCardImage(id, bmp, 'Foto');
          } finally {
            bmp.close?.();
          }
        } else if (kind === 'csv' || kind === 'testo') {
          const text = await readFileText(file);
          const table = kind === 'csv' || /[,;\t]/.test(text.split(/\r?\n/)[0] ?? '') ? readCsvTable(text) : ({ ok: false, error: '' } as const);
          if (table.ok) await verify(id, table.rows);
          else {
            const rows = rowsFromLines(text.split(/\r?\n/));
            if (rows.length === 0) throw new Error(table.error || 'Nel testo non ho trovato codici set (come LOB-EN001).');
            say(id, `Elenco di testo: ${rows.length} righe con un codice set.`);
            await verify(id, rows);
          }
        } else {
          const pdf = await openPdf(await file.arrayBuffer(), import.meta.env.BASE_URL);
          try {
            say(id, `PDF di ${pdf.pages.length} pagine.`);
            const rows: ImportRow[] = [];
            for (const page of pdf.pages) {
              if (page.hasText) {
                const found = rowsFromLines(page.lines, rows.length + 2);
                say(id, `Pagina ${page.number}: scritte${page.imageCount > 0 ? ' e immagini' : ''}, ${found.length} carte trovate.`);
                rows.push(...found);
                continue;
              }
              if (page.imageCount === 0) {
                say(id, `Pagina ${page.number}: vuota.`);
                continue;
              }
              // pagina-immagine: si legge come elenco scansionato; se non ci sono codici, come foto di una carta
              const canvas = await pdf.render(page.number, 2400);
              const engine = await getEngine();
              if (!engine) {
                say(id, `Pagina ${page.number}: immagine, ma l'OCR non è disponibile.`);
                continue;
              }
              const res = await engine.recognize(canvas, 'full');
              const found = rowsFromLines(linesFromPieces(res.words.map((w) => ({ text: w.text, x: w.bbox.x0, y: -w.bbox.y0, h: w.bbox.y1 - w.bbox.y0 }))), rows.length + 2);
              if (found.length > 0) {
                say(id, `Pagina ${page.number}: immagine con scritte, ${found.length} carte trovate.`);
                rows.push(...found);
              } else {
                await importCardImage(id, canvas, `Pagina ${page.number} (immagine)`);
              }
            }
            if (rows.length > 0) await verify(id, rows);
          } finally {
            await pdf.close();
          }
        }
        patch(id, (j) => ({ ...j, state: 'done' }));
      } catch (error) {
        patch(id, (j) => ({ ...j, state: 'error', lines: [...j.lines, `Non riuscito: ${errorText(error)}`] }));
      }
    },
    [getEngine, importCardImage, patch, say, verify],
  );

  const onFiles = (files: FileList | null): void => {
    if (!files) return;
    const list = [...files];
    void (async () => {
      for (const f of list) await run(f); // uno alla volta: l'OCR è uno solo
    })();
  };

  const addVerified = async (job: Job): Promise<void> => {
    const todo = (job.report ?? []).filter((r) => r.status === 'ok' && r.input);
    let added = 0;
    let copies = 0;
    const failed: string[] = [];
    for (const r of todo) {
      try {
        await repo.addItem(r.input!);
        added++;
        copies += r.input!.quantity ?? 1;
      } catch (error) {
        failed.push(`riga ${r.line}: ${errorText(error)}`);
      }
      if (added % 25 === 0) patch(job.id, (j) => ({ ...j, reportDone: `Aggiungo… ${added}/${todo.length}` }));
    }
    await refresh();
    patch(job.id, (j) => ({
      ...j,
      report: (j.report ?? []).filter((r) => r.status !== 'ok'),
      reportDone: `Aggiunte ${added} righe (${copies} carte).${failed.length ? ` Non riuscite: ${failed.join('; ')}` : ''}`,
    }));
    toast(`Importate ${copies} carte`);
  };

  const sendToReview = async (job: Job): Promise<void> => {
    const todo = (job.report ?? []).filter((r) => r.status === 'review');
    for (const r of todo) {
      await repo.addPending({
        reason: 'importazione',
        detail: `Riga ${r.line} di «${job.name}»: ${r.issues.join(' | ')}`,
        capture: { setCodeText: r.raw.setCode || undefined, nameText: r.raw.name || undefined },
        candidates: r.candidates.map((c) => ({ cardId: c.cardId, name: c.name })),
      });
    }
    await refresh();
    patch(job.id, (j) => ({ ...j, report: [], reportDone: `${j.reportDone ? `${j.reportDone} ` : ''}${todo.length} righe in «Da verificare».` }));
    toast(`${todo.length} righe in «Da verificare»`);
  };

  const chooseRarity = async (job: Job, rarity: string): Promise<void> => {
    const c = job.choose;
    if (!c) return;
    const built = buildItemInput(c.identified, { ...initialChoices(c.identified, { condition: data.settings.defaultCondition, locationId: scanLocationId, edition: c.edition }), rarity });
    if (!built.ok) return;
    await repo.addItem(built.input);
    await refresh();
    patch(job.id, (j) => ({ ...j, choose: undefined, lines: [...j.lines, `Aggiunta ${built.input.cardName} (${built.input.setCode}) · ${rarity} [${printKeyOf(built.input)}]`.replace(/ \[[^\]]*\]$/, '')] }));
  };

  return (
    <section className="import-panel" aria-label="Importa">
      <h3>Importa foto, PDF o CSV</h3>
      <p className="muted small">
        Una foto con una carta riconosciuta con certezza viene aggiunta. PDF e CSV prima mostrano un rapporto riga per riga: aggiungi solo quando lo confermi.
        Quello che non torna con il catalogo finisce in «Da verificare».
      </p>
      <div className="row">
        <label className="button primary">
          <Icon name="scan" /> Scatta una foto
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <label className="button">
          <Icon name="download" /> Scegli file
          <input type="file" data-testid="import-files" multiple accept="image/*,.pdf,application/pdf,.csv,.tsv,.txt,text/csv,text/plain" hidden onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
      <ul className="import-jobs">
        {jobs.map((j) => (
          <li key={j.id} className="import-job" data-state={j.state}>
            <div className="import-head">
              {j.thumb && <img className="last-thumb" src={j.thumb} alt="" />}
              <div>
                <strong>{j.name}</strong> <span className="badge">{j.kind === 'foto' ? 'Foto' : j.kind === 'pdf' ? 'PDF' : j.kind === 'csv' ? 'CSV' : 'Testo'}</span>
                {j.state === 'working' && <span className="muted small"> · in lavorazione…</span>}
              </div>
            </div>
            <ul className="import-lines">{j.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            {j.choose && (
              <div className="quick">
                {j.choose.identified.rarity.options.map((r) => <button key={r} type="button" className="primary" onClick={() => void chooseRarity(j, r)}>{r}</button>)}
              </div>
            )}
            {j.report && j.report.length > 0 && (
              <>
                <div className="quick">
                  {j.report.some((r) => r.status === 'ok') && <button type="button" className="primary" onClick={() => void addVerified(j)}>Aggiungi le {j.report.filter((r) => r.status === 'ok').length} verificate</button>}
                  {j.report.some((r) => r.status === 'review') && <button type="button" onClick={() => void sendToReview(j)}>Metti le {j.report.filter((r) => r.status === 'review').length} dubbie in «Da verificare»</button>}
                  {j.report.some((r) => r.status === 'review') && <button type="button" onClick={() => downloadText(`da-correggere-${stamp()}.csv`, reviewRowsToCsv(j.report ?? []), 'text/csv;charset=utf-8')}>Scarica le righe da correggere</button>}
                </div>
                <div className="import-table" role="region" aria-label="Rapporto" tabIndex={0}>
                  <table>
                    <thead><tr><th>Riga</th><th>Carta</th><th>Qtà</th><th>Rarità</th><th>Esito</th></tr></thead>
                    <tbody>
                      {j.report.slice(0, 300).map((r) => (
                        <tr key={r.line} data-status={r.status}>
                          <td>{r.line}</td><td>{r.label}</td><td>{r.input?.quantity ?? r.raw.quantity}</td><td>{r.input?.rarity ?? r.raw.rarity}</td>
                          <td>{r.status === 'ok' ? `OK${r.warnings.length ? ` · ${r.warnings.join('; ')}` : ''}` : r.issues.join('; ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {j.report.length > 300 && <p className="muted small">Mostrate le prime 300 righe di {j.report.length}; i pulsanti valgono per tutte.</p>}
                </div>
              </>
            )}
            {j.reportDone && <p className="import-done">{j.reportDone}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
