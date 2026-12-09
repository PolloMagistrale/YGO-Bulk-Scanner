import { useMemo, type CSSProperties } from 'react';
import type { Settings } from '../domain/model';
import { cardHue, rarityTier, RARITY_TIER_LABELS, type RarityTier } from '../domain/rarity';
import { computeStats, makeBackup } from '../export/exporters';
import { Icon, LogoMark } from './Icon';
import { useApp } from './context';
import { downloadText, stamp } from './files';
import { TABS, type Tab } from './nav';
import { THEMES, type ThemePref } from './theme';
import { ConditionSelect, Field, LocationSelect } from './ui';

/** Barra di sinistra: navigazione, tema e impostazioni rapide. Su schermi larghi è fissa, su telefono è un cassetto. */
export function SideLeft({ tab, onTab, pref, onTheme, open, onClose }: {
  tab: Tab;
  onTab: (t: Tab) => void;
  pref: ThemePref;
  onTheme: (p: ThemePref) => void;
  open: boolean;
  onClose: () => void;
}) {
  const { data, repo, run, scanLocationId, setScanLocationId } = useApp();
  const total = data.items.reduce((n, i) => n + i.quantity, 0);
  const setSetting = (patch: Partial<Settings>): void => void run(() => repo.updateSettings(patch));

  return (
    <aside className="side side-left" data-open={open} aria-label="Menu laterale">
      <div className="side-head">
        <div className="brand">
          <LogoMark size={38} />
          <div className="brand-text">
            <p className="brand-title">YGO Bulk Scanner</p>
            <span>{total} {total === 1 ? 'carta' : 'carte'} in collezione</span>
          </div>
        </div>
        <button type="button" className="icon-btn side-close" onClick={onClose} aria-label="Chiudi menu"><Icon name="close" /></button>
      </div>

      <nav className="side-nav" aria-label="Sezioni">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? 'active' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => { onTab(t.id); onClose(); }}>
            <Icon name={t.icon} size={22} />
            <span>{t.label}</span>
            {t.id === 'pending' && data.pending.length > 0 && <b className="badge static">{data.pending.length}</b>}
          </button>
        ))}
      </nav>

      <h3>Aspetto</h3>
      <div className="theme-dots" role="group" aria-label="Tema">
        {THEMES.map((t) => (
          <button key={t.id} type="button" className={`theme-dot ${pref === t.id ? 'on' : ''}`} aria-pressed={pref === t.id} aria-label={`Tema: ${t.name}`} title={t.tagline} onClick={() => onTheme(t.id)}>
            <span className="dot" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${t.swatch[0]} 0 45%, ${t.swatch[2]} 45% 72%, ${t.swatch[3]} 72% 100%)` }} />
            <span>{t.name.split(' ')[0]}</span>
          </button>
        ))}
      </div>

      <h3>Impostazioni rapide</h3>
      <div className="form">
        <Field label="Condizione predefinita">
          <ConditionSelect value={data.settings.defaultCondition} onChange={(v) => setSetting({ defaultCondition: v })} />
        </Field>
        <Field label="Modalità inventario">
          <select value={data.settings.inventoryMode} onChange={(e) => setSetting({ inventoryMode: e.target.value as Settings['inventoryMode'] })}>
            <option value="aggregated">Quantità aggregate</option>
            <option value="individual">Copie individuali</option>
          </select>
        </Field>
        <Field label="Le scansioni vanno in">
          <LocationSelect value={scanLocationId} onChange={setScanLocationId} locations={data.locations} />
        </Field>
      </div>
      <p className="side-foot muted">I dati restano su questo dispositivo. Fai backup ogni tanto.</p>
    </aside>
  );
}

const TIER_ORDER: readonly RarityTier[] = ['common', 'rare', 'super', 'ultra', 'gold', 'secret', 'ghost', 'special'];

/** Barra di destra: la «plancia» con numeri, rarità, ultime carte e azioni veloci. */
export function SidePanel({ onTab, open, onClose }: { onTab: (t: Tab) => void; open: boolean; onClose: () => void }) {
  const { data, repo, run, toast } = useApp();
  const stats = useMemo(() => computeStats(data.items), [data.items]);
  const tiers = useMemo(() => {
    const m = new Map<RarityTier, number>();
    for (const r of stats.byRarity) m.set(rarityTier(r.rarity), (m.get(rarityTier(r.rarity)) ?? 0) + r.copies);
    return TIER_ORDER.map((t) => ({ tier: t, copies: m.get(t) ?? 0 })).filter((x) => x.copies > 0);
  }, [stats]);
  const recent = useMemo(() => [...data.items].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5), [data.items]);

  return (
    <aside className="side side-right" data-open={open} aria-label="Plancia">
      <div className="side-head">
        <h2 className="side-title">Plancia</h2>
        <button type="button" className="icon-btn side-close" onClick={onClose} aria-label="Chiudi plancia"><Icon name="close" /></button>
      </div>

      <div className="side-stats">
        <div><b>{stats.totalCopies}</b><span>copie</span></div>
        <div><b>{stats.distinctCards}</b><span>carte diverse</span></div>
      </div>

      <h3>Rarità</h3>
      {tiers.length === 0 ? (
        <p className="muted">Nessuna carta ancora.</p>
      ) : (
        <>
          <div className="tierbar" role="img" aria-label={tiers.map((x) => `${RARITY_TIER_LABELS[x.tier]} ${x.copies}`).join(', ')}>
            {tiers.map((x) => <i key={x.tier} data-tier={x.tier} style={{ flexGrow: x.copies }} />)}
          </div>
          <ul className="tierlist">
            {tiers.map((x) => <li key={x.tier}><i data-tier={x.tier} /><span>{RARITY_TIER_LABELS[x.tier]}</span><em>{x.copies}</em></li>)}
          </ul>
        </>
      )}

      <h3>Ultime carte</h3>
      {recent.length === 0 ? (
        <p className="muted">Qui compariranno le ultime carte aggiunte.</p>
      ) : (
        <ul className="recent">
          {recent.map((i) => (
            <li key={i.id} data-tier={rarityTier(i.rarity)}>
              <span className="mini sm" style={{ '--h': cardHue(i.cardId) } as CSSProperties} aria-hidden="true"><span className="mini-art" /></span>
              <span className="recent-text"><strong>{i.cardName}</strong><small>{i.setCode} · ×{i.quantity}</small></span>
            </li>
          ))}
        </ul>
      )}

      <h3>Azioni veloci</h3>
      <div className="side-actions">
        <button
          type="button"
          disabled={!data.nextUndo}
          onClick={async () => {
            const r = await run(() => repo.undoLast());
            if (r.ok) toast(`Annullata: ${r.value.summary}`);
          }}
        >
          <Icon name="undo" size={20} /> {data.nextUndo ? 'Annulla ultima operazione' : 'Niente da annullare'}
        </button>
        {data.nextUndo && <small className="muted">{data.nextUndo.summary}</small>}
        <button type="button" onClick={() => { onTab('pending'); onClose(); }} disabled={data.pending.length === 0}>
          <Icon name="verify" size={20} /> {data.pending.length > 0 ? `Da verificare (${data.pending.length})` : 'Nessuna carta da verificare'}
        </button>
        <button
          type="button"
          onClick={async () => {
            const r = await run(() => repo.exportAll());
            if (r.ok) downloadText(`ygo-backup-${stamp()}.json`, makeBackup(r.value), 'application/json');
          }}
        >
          <Icon name="download" size={20} /> Scarica backup
        </button>
      </div>
    </aside>
  );
}
