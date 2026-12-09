import { LANGUAGE_TOKENS, languageFromToken, type Language } from './languages';

/**
 * Codice set stampato sulla carta, scomposto.
 *
 * Forme reali viste nel catalogo: GLD1-EN001, MRD-098 (senza lingua), SBC1-ENC09
 * (lettera dentro il numero). Per l'abbinamento al catalogo si usa `key`, che NON
 * contiene la lingua: LOB-IT001 e LOB-EN001 sono la stessa stampa in lingue diverse.
 */
export interface ParsedSetCode {
  prefix: string;
  /** Token di lingua stampato ('' se assente). */
  languageToken: string;
  /** Lingua supportata dal token, null se assente o non supportato. */
  language: Language | null;
  /** Parte numerica, può contenere lettere (es. "001", "C09"). */
  number: string;
  /** PREFISSO-NUMERO, senza lingua: chiave di abbinamento al catalogo. */
  key: string;
  /** Forma normalizzata completa (PREFISSO-LINGUA+NUMERO). */
  printed: string;
}

const PREFIX_RE = /^[A-Z0-9]{2,6}$/;
const NUMBER_RE = /^[A-Z]{0,2}\d{1,4}$/;

/** Maiuscolo, separatori uniformati ("LOB EN001" -> "LOB-EN001"), caratteri estranei tolti. */
export function normalizeSetCodeText(raw: string): string {
  let text = raw
    .toUpperCase()
    .replace(/[‐-―−_]/g, '-')
    .replace(/[^A-Z0-9 -]/g, '');
  text = text.replace(/\s+/g, ' ').trim().replace(/ ?- ?/g, '-');
  if (!text.includes('-')) text = text.replace(' ', '-');
  return text.replace(/ /g, '');
}

function build(prefix: string, token: string, number: string): ParsedSetCode {
  return {
    prefix,
    languageToken: token,
    language: token === '' ? null : languageFromToken(token),
    number,
    key: `${prefix}-${number}`,
    printed: `${prefix}-${token}${number}`,
  };
}

/** Lettura rigorosa: nessuna correzione OCR. Restituisce null se non sembra un codice set. */
export function parseSetCode(raw: string): ParsedSetCode | null {
  const parts = normalizeSetCodeText(raw).split('-');
  if (parts.length !== 2) return null;
  const prefix = parts[0] as string;
  const rest = parts[1] as string;
  if (!PREFIX_RE.test(prefix) || rest.length === 0) return null;
  for (const token of LANGUAGE_TOKENS) {
    if (rest.startsWith(token)) {
      const number = rest.slice(token.length);
      if (NUMBER_RE.test(number)) return build(prefix, token, number);
    }
  }
  return NUMBER_RE.test(rest) ? build(prefix, '', rest) : null;
}

/** Scambi visivi tipici dell'OCR, in entrambe le direzioni. */
const CONFUSIONS: Readonly<Record<string, readonly string[]>> = {
  '0': ['O'],
  O: ['0', 'D'],
  Q: ['0'],
  '1': ['I', 'L'],
  I: ['1'],
  L: ['1'],
  '5': ['S'],
  S: ['5'],
  '8': ['B'],
  B: ['8'],
  '2': ['Z'],
  Z: ['2'],
  '6': ['G'],
  G: ['6', 'C'],
  Y: ['V'],
  V: ['Y', 'U'],
  U: ['V'],
  D: ['O'],
  N: ['M'],
  M: ['N'],
  C: ['G'],
  E: ['F'],
  F: ['E'],
};

const TO_DIGIT: Readonly<Record<string, string>> = {
  O: '0',
  Q: '0',
  I: '1',
  L: '1',
  S: '5',
  B: '8',
  Z: '2',
  G: '6',
};

/**
 * Letture alternative plausibili di un codice mal letto dall'OCR, escluso il codice
 * letto "tale e quale". Sono solo IPOTESI da verificare sul catalogo: chi le usa deve
 * trattarle come correzioni e chiedere conferma.
 *
 * 1) ultime 2-4 posizioni forzate a cifre (es. "ENOO1" -> "EN001");
 * 2) un solo carattere sostituito con un suo sosia visivo.
 */
export function ocrCandidates(raw: string): ParsedSetCode[] {
  const base = normalizeSetCodeText(raw);
  const strict = parseSetCode(base)?.printed;
  const seen = new Set<string>();
  const out: ParsedSetCode[] = [];
  const push = (text: string): void => {
    const parsed = parseSetCode(text);
    if (parsed && parsed.printed !== strict && !seen.has(parsed.printed)) {
      seen.add(parsed.printed);
      out.push(parsed);
    }
  };

  const dash = base.indexOf('-');
  if (dash > 0) {
    for (const size of [4, 3, 2]) {
      const tail = base.slice(-size);
      if (tail.length === size && base.length - size > dash && [...tail].every((c) => /\d/.test(c) || c in TO_DIGIT)) {
        push(base.slice(0, -size) + [...tail].map((c) => TO_DIGIT[c] ?? c).join(''));
      }
    }
  }

  for (let index = 0; index < base.length; index++) {
    const alternatives = CONFUSIONS[base.charAt(index)];
    if (!alternatives) continue;
    for (const replacement of alternatives) {
      push(base.slice(0, index) + replacement + base.slice(index + 1));
    }
  }
  return out;
}
