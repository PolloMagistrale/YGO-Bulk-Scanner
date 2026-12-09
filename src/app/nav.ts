import type { IconName } from './Icon';

export type Tab = 'scan' | 'inventory' | 'pending' | 'locations' | 'more';

export const TABS: ReadonlyArray<{ id: Tab; label: string; icon: IconName }> = [
  { id: 'scan', label: 'Scansiona', icon: 'scan' },
  { id: 'inventory', label: 'Collezione', icon: 'stack' },
  { id: 'pending', label: 'Verifica', icon: 'verify' },
  { id: 'locations', label: 'Posizioni', icon: 'box' },
  { id: 'more', label: 'Altro', icon: 'sliders' },
];
