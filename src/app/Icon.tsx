import type { ReactElement } from 'react';

export type IconName = 'scan' | 'stack' | 'verify' | 'box' | 'sliders' | 'palette' | 'check' | 'camera-off' | 'menu' | 'panel' | 'close' | 'undo' | 'download' | 'bolt' | 'refresh' | 'chevron-up' | 'chevron-down' | 'keyboard';

const PATHS: Record<IconName, ReactElement> = {
  scan: (
    <>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <rect x="8" y="7" width="8" height="10" rx="1.6" />
    </>
  ),
  stack: (
    <>
      <rect x="7" y="3" width="13" height="16" rx="2" />
      <path d="M4 7.5V19a2 2 0 0 0 2 2h9.5" />
    </>
  ),
  verify: (
    <>
      <path d="M12 2.5 21.5 12 12 21.5 2.5 12z" />
      <path d="M9.6 9.7a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8" />
      <circle cx="12" cy="16.6" r=".7" fill="currentColor" stroke="none" />
    </>
  ),
  box: (
    <>
      <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
      <path d="m3 7.5 9 4.5 9-4.5M12 12v9" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h9M19 7h1M4 17h1M11 17h9M4 12h5M15 12h5" />
      <circle cx="16" cy="7" r="2.2" />
      <circle cx="8" cy="17" r="2.2" />
      <circle cx="12" cy="12" r="2.2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1.3 0 1.9-.9 1.5-1.9-.4-1 .2-2.1 1.4-2.1H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" />
      <circle cx="7.6" cy="11.4" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10.4" cy="7.4" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="7.8" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  panel: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2.4" />
      <path d="M14.5 4v16M17.5 8.5h0M17.5 12h0" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  undo: <path d="M9 7 4.5 11.5 9 16M5 11.5h8.5a5 5 0 0 1 0 10H11" />,
  download: <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19.5h14" />,
  bolt: <path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12z" />,
  refresh: <path d="M20 11a8 8 0 0 0-14.3-4.5L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.3 4.5L20 15.5M20 20v-4.5h-4.5" />,
  'chevron-up': <path d="m6 15 6-6 6 6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
    </>
  ),
  'camera-off': (
    <>
      <path d="M3 3l18 18" />
      <path d="M9 5h5l1.5 2H19a2 2 0 0 1 2 2v7M5 7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12" />
    </>
  ),
};

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}

/** Marchio originale: tre carte a ventaglio con un rombo luminoso. Nessun riferimento a loghi esistenti. */
export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false">
      <rect x="7" y="9" width="15" height="22" rx="2.4" transform="rotate(-16 14.5 20)" fill="var(--surface-2)" stroke="var(--accent-2)" strokeWidth="1.5" />
      <rect x="18" y="9" width="15" height="22" rx="2.4" transform="rotate(16 25.5 20)" fill="var(--surface-2)" stroke="var(--accent-2)" strokeWidth="1.5" />
      <rect x="12.5" y="7" width="15" height="24" rx="2.6" fill="var(--surface)" stroke="var(--accent)" strokeWidth="1.8" />
      <path d="M20 13.5 24.5 19 20 24.5 15.5 19z" fill="var(--accent)" />
      <path d="M16 28h8" stroke="var(--accent-2)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M32 4.5v4M30 6.5h4" stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
