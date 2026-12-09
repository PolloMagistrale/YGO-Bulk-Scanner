export type ThemeId = 'notte' | 'sabbia' | 'tenebre' | 'neon' | 'rubino';
export type ThemePref = 'auto' | ThemeId;

export interface ThemeInfo {
  id: ThemePref;
  name: string;
  tagline: string;
  /** Colori dell'anteprima: sfondo, superficie, accento, secondo accento. */
  swatch: readonly [string, string, string, string];
  /** Colore della barra del browser. */
  chrome: string;
}

export const THEMES: readonly ThemeInfo[] = [
  { id: 'auto', name: 'Automatico', tagline: 'Segue il telefono: Notte di giorno e di sera, Sabbia se è chiaro', swatch: ['#0b1020', '#f3ead7', '#e0b84f', '#1f4e8c'], chrome: '#0b1020' },
  { id: 'notte', name: 'Notte dorata', tagline: 'Blu profondo e oro, il tavolo da duello', swatch: ['#0b1020', '#161e3a', '#e0b84f', '#5b86ff'], chrome: '#0b1020' },
  { id: 'sabbia', name: 'Sabbia del faraone', tagline: 'Papiro chiaro, lapislazzuli e bronzo', swatch: ['#f3ead7', '#fbf6ea', '#8a5a0c', '#1f4e8c'], chrome: '#f3ead7' },
  { id: 'tenebre', name: 'Tenebre', tagline: 'Nero, viola arcano e cremisi', swatch: ['#0a0a0d', '#17121f', '#b66dff', '#ff4d6d'], chrome: '#0a0a0d' },
  { id: 'neon', name: 'Neon cyber', tagline: 'Ciano e magenta morbidi, arena digitale', swatch: ['#06141b', '#0c2531', '#3ccbbf', '#d9609f'], chrome: '#06141b' },
  { id: 'rubino', name: 'Rubino e argento', tagline: 'Grafite caldo, rosso rubino e riflessi argento', swatch: ['#120a0d', '#25141a', '#d6dae6', '#e0455e'], chrome: '#120a0d' },
];

export const THEME_STORAGE_KEY = 'ygo-theme';

export function isThemePref(value: unknown): value is ThemePref {
  return typeof value === 'string' && THEMES.some((t) => t.id === value);
}

/** Risolve la preferenza in un tema concreto. */
export function resolveTheme(pref: ThemePref, prefersLight: boolean): ThemeId {
  if (pref !== 'auto') return pref;
  return prefersLight ? 'sabbia' : 'notte';
}

/** Legge la preferenza salvata; qualunque problema (archivio bloccato, valore strano) dà 'auto'. */
export function loadPref(storage?: Pick<Storage, 'getItem'>): ThemePref {
  try {
    const s = storage ?? window.localStorage;
    const value = s.getItem(THEME_STORAGE_KEY);
    return isThemePref(value) ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function savePref(pref: ThemePref, storage?: Pick<Storage, 'setItem'>): boolean {
  try {
    (storage ?? window.localStorage).setItem(THEME_STORAGE_KEY, pref);
    return true;
  } catch {
    return false; // archivio non disponibile: il tema vale solo per questa sessione
  }
}

export function applyTheme(pref: ThemePref): ThemeId {
  const light = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches === true;
  const id = resolveTheme(pref, light);
  const root = document.documentElement;
  root.dataset.theme = id;
  root.dataset.pref = pref;
  const info = THEMES.find((t) => t.id === id);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', info?.chrome ?? '#0b1020');
  return id;
}
