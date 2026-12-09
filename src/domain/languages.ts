export const LANGUAGES = ['en', 'fr', 'de', 'it', 'es', 'pt', 'ja'] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_LABELS: Readonly<Record<Language, string>> = {
  en: 'Inglese',
  fr: 'Francese',
  de: 'Tedesco',
  it: 'Italiano',
  es: 'Spagnolo',
  pt: 'Portoghese',
  ja: 'Giapponese',
};

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/**
 * Token di lingua stampato nel codice set (LOB-EN001, SDK-E001, ...).
 * Sono convenzioni note dei codici stampati, da confermare su carte reali:
 * il catalogo YGOPRODeck non le documenta.
 */
const TOKEN_TO_LANGUAGE: Readonly<Record<string, Language>> = {
  EN: 'en',
  E: 'en',
  FR: 'fr',
  F: 'fr',
  DE: 'de',
  G: 'de',
  IT: 'it',
  I: 'it',
  SP: 'es',
  ES: 'es',
  S: 'es',
  PT: 'pt',
  P: 'pt',
  JP: 'ja',
  JA: 'ja',
};

/** Token riconosciuti ma non supportati: servono solo a non spezzare male il codice. */
const UNSUPPORTED_TOKENS = ['KR', 'AE', 'SC', 'TC', 'AS'] as const;

/** Tutti i token, dal più lungo al più corto (così "EN" vince su "E"). */
export const LANGUAGE_TOKENS: readonly string[] = [
  ...Object.keys(TOKEN_TO_LANGUAGE),
  ...UNSUPPORTED_TOKENS,
].sort((a, b) => b.length - a.length || a.localeCompare(b));

export function languageFromToken(token: string): Language | null {
  return TOKEN_TO_LANGUAGE[token] ?? null;
}
