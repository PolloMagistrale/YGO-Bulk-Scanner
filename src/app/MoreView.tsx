import { useMemo, useState } from 'react';
import { downloadCatalog, parseCatalogFiles } from '../catalog/download';
import { CONDITIONS } from '../domain/conditions';
import { LANGUAGES, LANGUAGE_LABELS } from '../domain/languages';
import type { Settings } from '../domain/model';
import { rarityTier } from '../domain/rarity';
import { computeStats, inventoryToCardmarketWants, inventoryToCsv, makeBackup, validateBackup } from '../export/exporters';
import { errorText, useApp } from './context';
import { downloadText, readFileText, stamp } from './files';
import { ThemePicker } from './ThemePicker';
import type { ThemePref } from './theme';
import { ConditionSelect, Field } from './ui';

type Section = 'stats' | 'history' | 'data' | 'look';
const SECTION_LABEL: Record<Section, string> = { stats: 'Statistiche', history: 'Cronologia', data: 'Dati', look: 'Aspetto' };

export function MoreView({ pref, onTheme }: { pref: ThemePref; onTheme: (p: ThemePref) => void }) {
  const [section, setSection] = useState<Section>('stats');
  return (
    <section className="view">
      <nav className="subtabs" aria-label="Sezioni">
        {(['stats', 'history', 'data', 'look'] as const).map((s) => (
          <button key={s} type="button" className={section === s ? 'active' : ''} onClick={() => setSection(s)}>
            {SECTION_LABEL[s]}
          </button>
        ))}
      </nav>
      {section === 'stats' && <Stats />}
      {section === 'history' && <History />}
      {section === 'data' && <DataTools />}
      {section === 'look' && (
        <>
          <p className="muted">Il tema viene ricordato su questo dispositivo.</p>
          <ThemePicker value={pref} onChange={onTheme} />
        </>
      )}
    </section>
  );
}

const COND_HUE: Record<string, number> = { M: 190, NM: 145, EX: 95, GD: 55, LP: 32, PL: 12, PO: 352 };

function Donut({ parts, total }: { parts: Array<{ key: string; value: number }>; total: number }) {
  const R = 52;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <svg className="donut" viewBox="0 0 140 140" role="img" aria-label={`${total} copie per condizione`}>
      <circle cx="70" cy="70" r={R} fill="none" stroke="var(--surface-2)" strokeWidth="16" />
      {total > 0 && parts.filter((p) => p.value > 0).map((p) => {
        const len = (p.value / total) * C;
        const el = (
          <circle key={p.key} cx="70" cy="70" r={R} fill="none" strokeWidth="16" stroke={`hsl(${COND_HUE[p.key] ?? 200} 70% 55%)`}
            strokeDasharray={`${Math.max(0, len - 2)} ${C - Math.max(0, len - 2)}`} strokeDashoffset={-offset} transform="rotate(-90 70 70)" />
        );
        offset += len;
        return el;
      })}
      <text x="70" y="68" textAnchor="middle" className="donut-n">{total}</text>
      <text x="70" y="86" textAnchor="middle" className="donut-l">copie</text>
    </svg>
  );
}

function Stats() {
  const { data } = useApp();
  const s = useMemo(() => computeStats(data.items), [data.items]);
  const parts = CONDITIONS.map((c) => ({ key: c, value: s.byCondition[c] ?? 0 }));
  return (
    <>
      <div className="cards">
        <div className="stat"><b>{s.distinctCards}</b><span>carte diverse</span></div>
        <div className="stat"><b>{s.distinctEntries}</b><span>voci</span></div>
        <div className="stat"><b>{data.pending.length}</b><span>da verificare</span></div>
        <div className="stat"><b>{s.unplaced}</b><span>senza posizione</span></div>
      </div>

      <div className="panel split">
        <Donut parts={parts} total={s.totalCopies} />
        <ul className="legend">
          {parts.map((p) => (
            <li key={p.key}>
              <i style={{ background: `hsl(${COND_HUE[p.key] ?? 200} 70% 55%)` }} />
              <span>{p.key}</span>
              <em>{p.value}</em>
            </li>
          ))}
        </ul>
      </div>

      <h3>Per lingua</h3>
      <div className="chips big">
        {LANGUAGES.filter((l) => s.byLanguage[l]).map((l) => <em className="chip" key={l}>{LANGUAGE_LABELS[l]} · {s.byLanguage[l]}</em>)}
        {Object.keys(s.byLanguage).length === 0 && <span className="muted">—</span>}
      </div>
      <h3>Rarità più numerose</h3>
      <div className="chips big">
        {s.byRarity.slice(0, 8).map((r) => <em className="chip tier" data-tier={rarityTier(r.rarity)} key={r.rarity}>{r.rarity} · {r.copies}</em>)}
        {s.byRarity.length === 0 && <span className="muted">—</span>}
      </div>
    </>
  );
}

function History() {
  const { data, repo, run, toast } = useApp();
  return (
    <>
      <button
        type="button"
        className="primary"
        disabled={!data.nextUndo}
        onClick={async () => {
          const r = await run(() => repo.undoLast());
          if (r.ok) toast(`Annullata: ${r.value.summary}`);
        }}
      >
        {data.nextUndo ? `Annulla: ${data.nextUndo.summary}` : 'Niente da annullare'}
      </button>
      <p className="muted">L'annullamento è sicuro: se i dati sono stati cambiati dopo l'operazione, viene rifiutato e non scrive nulla. Si annulla sempre l'operazione più recente.</p>
      <ul className="history">
        {data.history.map((h) => (
          <li key={h.id} className={h.undone ? 'undone' : ''}>
            <small>{new Date(h.at).toLocaleString('it-IT')}</small>
            <span>{h.summary}{h.undone ? ' (annullata)' : ''}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function DataTools() {
  const { data, repo, catalog, run, toast, persisted } = useApp();
  const [progress, setProgress] = useState<string | null>(null);
  const [backupInfo, setBackupInfo] = useState<{ text: string; counts: Record<string, number> } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [wants, setWants] = useState<string | null>(null);

  const setSetting = (patch: Partial<Settings>): void => void run(() => repo.updateSettings(patch));

  const importCatalogFile = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return;
    try {
      const english = JSON.parse(await readFileText(files[0] as File));
      const meta = await catalog.replace(parseCatalogFiles(english), 'file');
      toast(`Catalogo importato: ${meta.cardCount} carte, ${meta.printCount} stampe (solo nomi inglesi)`);
    } catch (error) {
      toast(`Importazione non riuscita: ${errorText(error)}. Il catalogo precedente è intatto.`, undefined, 'error');
    }
    await run(async () => undefined);
  };

  return (
    <>
      <h3>Catalogo carte</h3>
      {data.catalogMeta ? (
        <p>
          {data.catalogMeta.cardCount} carte · {data.catalogMeta.printCount} stampe · nomi: {data.catalogMeta.languages.join(', ')} · aggiornato il{' '}
          {new Date(data.catalogMeta.importedAt).toLocaleDateString('it-IT')} ({data.catalogMeta.source === 'online' ? 'da internet' : 'da file'})
        </p>
      ) : (
        <p className="warn">Catalogo non presente: senza non si possono identificare le carte.</p>
      )}
      <div className="row wrap">
        <button
          type="button"
          className="primary"
          disabled={progress !== null}
          onClick={async () => {
            try {
              setProgress('Avvio…');
              const parsed = await downloadCatalog((done, total, label) => setProgress(`Scarico ${label} (${done}/${total})…`));
              const meta = await catalog.replace(parsed, 'online');
              toast(`Catalogo scaricato: ${meta.cardCount} carte, ${meta.printCount} stampe${parsed.skipped.length ? ` (${parsed.skipped.length} voci scartate)` : ''}`);
            } catch (error) {
              toast(`${errorText(error)} Il catalogo precedente è intatto.`, undefined, 'error');
            } finally {
              setProgress(null);
              await run(async () => undefined);
            }
          }}
        >{progress ?? 'Scarica da YGOPRODeck'}</button>
        <label className="button">
          Importa da file
          <input type="file" accept="application/json,.json" hidden onChange={(e) => { void importCatalogFile(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
      <p className="muted">
        Se il download non riesce, apri nel browser il link <code>https://db.ygoprodeck.com/api/v7/cardinfo.php</code>, salva la pagina come file .json e importala qui. L'importazione da file contiene solo i nomi inglesi.
        L'API è gratuita e chiede di conservare i dati in locale: l'app li salva sul dispositivo e non li richiede a ogni avvio.
      </p>

      <h3>Impostazioni</h3>
      <Field label="Modalità inventario">
        <select value={data.settings.inventoryMode} onChange={(e) => setSetting({ inventoryMode: e.target.value as Settings['inventoryMode'] })}>
          <option value="aggregated">Quantità aggregate (voci identiche si sommano)</option>
          <option value="individual">Copie individuali (una voce per copia)</option>
        </select>
      </Field>
      <Field label="Condizione predefinita"><ConditionSelect value={data.settings.defaultCondition} onChange={(v) => setSetting({ defaultCondition: v })} /></Field>

      <h3>Backup</h3>
      <p className="muted">
        I dati stanno solo in questo browser{persisted === true ? ' (archiviazione protetta dal browser)' : persisted === false ? ' (il browser potrebbe cancellarli se manca spazio: fai backup regolari)' : ''}. Cancellare i dati del sito li elimina.
      </p>
      <div className="row wrap">
        <button type="button" onClick={async () => { const r = await run(() => repo.exportAll()); if (r.ok) downloadText(`ygo-backup-${stamp()}.json`, makeBackup(r.value), 'application/json'); }}>Scarica backup</button>
        <label className="button">
          Ripristina backup
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const text = await readFileText(file);
              const check = validateBackup(text);
              if (check.ok) { setErrors([]); setBackupInfo({ text, counts: check.counts }); } else { setBackupInfo(null); setErrors(check.errors); }
            }}
          />
        </label>
      </div>
      {errors.length > 0 && (
        <div className="banner error" role="alert">
          <strong>Backup non valido: non è stato ripristinato nulla.</strong>
          <ul>{errors.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
      {backupInfo && (
        <div className="banner warn">
          <p>Il backup contiene {Object.entries(backupInfo.counts).map(([k, v]) => `${v} ${k}`).join(', ')}. Ripristinando, i dati attuali verranno <strong>sostituiti</strong>. Prima di procedere viene scaricata automaticamente una copia dello stato attuale.</p>
          <div className="row">
            <button type="button" onClick={() => setBackupInfo(null)}>Annulla</button>
            <button
              type="button"
              className="danger"
              onClick={async () => {
                const check = validateBackup(backupInfo.text);
                if (!check.ok) return;
                const safety = await run(() => repo.exportAll());
                if (!safety.ok) return;
                downloadText(`ygo-prima-del-ripristino-${stamp()}.json`, makeBackup(safety.value), 'application/json');
                const r = await run(() => repo.replaceAll(check.snapshot));
                if (r.ok) { setBackupInfo(null); toast('Backup ripristinato. La copia dello stato precedente è stata scaricata.'); }
              }}
            >Sostituisci i dati</button>
          </div>
        </div>
      )}

      <h3>Esporta</h3>
      <div className="row wrap">
        <button type="button" onClick={() => downloadText(`ygo-inventario-${stamp()}.csv`, inventoryToCsv(data.items, data.locations), 'text/csv;charset=utf-8')}>CSV inventario</button>
        <button type="button" onClick={() => setWants(inventoryToCardmarketWants(data.items))}>Testo per Cardmarket</button>
      </div>
      {wants !== null && (
        <div className="form">
          <textarea readOnly rows={8} value={wants} onFocus={(e) => e.currentTarget.select()} />
          <p className="muted">
            Formato «una carta per riga» (<code>3x Nome (Espansione)</code>) documentato da Cardmarket per importare liste nelle <strong>Wants</strong>. La pagina non documenta lingua né condizione, quindi qui non sono incluse; non è un caricamento di stock in vendita.
          </p>
          <div className="row wrap">
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(wants); toast('Copiato'); } catch { toast('Copia non consentita dal browser: seleziona il testo e copia a mano.', undefined, 'error'); } }}>Copia</button>
            <button type="button" onClick={() => downloadText(`ygo-cardmarket-${stamp()}.txt`, wants)}>Scarica .txt</button>
          </div>
        </div>
      )}
    </>
  );
}
