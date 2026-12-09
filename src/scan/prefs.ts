/** Impostazioni dello scanner, salvate sul dispositivo (la torcia e la fotocamera cambiano da telefono a telefono). */
export type ScanMode = 'fast' | 'balanced' | 'max';

export interface ScanPrefs {
  /** Accende la torcia da sola quando la carta non si legge o c'è poca luce. */
  autoTorch: boolean;
  /** fast: meno controlli; balanced: codice + nome; max: richiede due letture concordi. */
  mode: ScanMode;
  /** Mostra a schermo cosa ha letto l'OCR (utile per capire perché una carta non viene riconosciuta). */
  showReading: boolean;
}

export const DEFAULT_SCAN_PREFS: ScanPrefs = { autoTorch: true, mode: 'balanced', showReading: false };
export const SCAN_PREFS_KEY = 'ygo-scan-prefs';

export function normalizePrefs(value: unknown): ScanPrefs {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    autoTorch: typeof v.autoTorch === 'boolean' ? v.autoTorch : DEFAULT_SCAN_PREFS.autoTorch,
    mode: v.mode === 'fast' || v.mode === 'balanced' || v.mode === 'max' ? v.mode : DEFAULT_SCAN_PREFS.mode,
    showReading: typeof v.showReading === 'boolean' ? v.showReading : DEFAULT_SCAN_PREFS.showReading,
  };
}

export function loadScanPrefs(storage?: Pick<Storage, 'getItem'>): ScanPrefs {
  try {
    const raw = (storage ?? window.localStorage).getItem(SCAN_PREFS_KEY);
    return normalizePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_SCAN_PREFS;
  }
}

export function saveScanPrefs(prefs: ScanPrefs, storage?: Pick<Storage, 'setItem'>): boolean {
  try {
    (storage ?? window.localStorage).setItem(SCAN_PREFS_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

/** Quante letture al massimo per carta e se servono due letture concordi. */
export function attemptsFor(mode: ScanMode): { max: number; needAgreement: boolean; skipNameWhenSure: boolean } {
  switch (mode) {
    case 'fast':
      return { max: 1, needAgreement: false, skipNameWhenSure: true };
    case 'max':
      return { max: 3, needAgreement: true, skipNameWhenSure: false };
    default:
      return { max: 2, needAgreement: false, skipNameWhenSure: false };
  }
}
