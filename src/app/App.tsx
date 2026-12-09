import { useCallback, useEffect, useState } from 'react';
import { AppProvider, useApp } from './context';
import { Icon, LogoMark } from './Icon';
import { InventoryView } from './InventoryView';
import { LocationsView } from './LocationsView';
import { MoreView } from './MoreView';
import { PendingView } from './PendingView';
import { ScanView } from './ScanView';
import { SideLeft, SidePanel } from './Sidebars';
import { TABS, type Tab } from './nav';
import { applyTheme, loadPref, savePref, type ThemePref } from './theme';

/** Preferenza di tema con applicazione immediata e, se è «auto», aggiornamento al cambio di luminosità del sistema. */
export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>(() => loadPref());
  useEffect(() => {
    applyTheme(pref);
    if (pref !== 'auto' || !window.matchMedia) return;
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (): void => void applyTheme('auto');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [pref]);
  const choose = useCallback((next: ThemePref) => {
    savePref(next);
    setPref(next);
  }, []);
  return [pref, choose];
}

function Shell() {
  const { data } = useApp();
  const [tab, setTab] = useState<Tab>('scan');
  const [pref, setPref] = useTheme();
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const total = data.items.reduce((n, i) => n + i.quantity, 0);
  const anyOpen = leftOpen || rightOpen;
  const closeAll = useCallback(() => {
    setLeftOpen(false);
    setRightOpen(false);
  }, []);

  // Esc chiude i cassetti (su schermi larghi le barre sono fisse e questo non fa nulla).
  useEffect(() => {
    if (!anyOpen) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [anyOpen, closeAll]);

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="icon-btn bar-menu" onClick={() => { setRightOpen(false); setLeftOpen(true); }} aria-label="Apri menu"><Icon name="menu" /></button>
        <div className="brand">
          <LogoMark />
          <div className="brand-text">
            <h1>YGO Bulk Scanner</h1>
            <span>{total} {total === 1 ? 'carta' : 'carte'} in collezione</span>
          </div>
        </div>
        <button type="button" className="icon-btn bar-panel" onClick={() => { setLeftOpen(false); setRightOpen(true); }} aria-label="Apri plancia"><Icon name="panel" /></button>
      </header>

      <div className="shell">
        <SideLeft tab={tab} onTab={setTab} pref={pref} onTheme={setPref} open={leftOpen} onClose={() => setLeftOpen(false)} />

        <main>
          {/* Resta montata per non perdere lo stato; la fotocamera si spegne da sola quando la scheda non è attiva. */}
          <div hidden={tab !== 'scan'}><ScanView active={tab === 'scan'} /></div>
          {tab === 'inventory' && <InventoryView />}
          {tab === 'pending' && <PendingView />}
          {tab === 'locations' && <LocationsView />}
          {tab === 'more' && <MoreView pref={pref} onTheme={setPref} />}
        </main>

        <SidePanel onTab={setTab} open={rightOpen} onClose={() => setRightOpen(false)} />
      </div>

      {anyOpen && <button type="button" className="scrim" aria-label="Chiudi" onClick={closeAll} />}

      <nav className="dock" aria-label="Navigazione principale">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
            <span className="dock-icon">
              <Icon name={t.icon} />
              {t.id === 'pending' && data.pending.length > 0 && <b className="badge">{data.pending.length}</b>}
            </span>
            <span className="dock-label">{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
