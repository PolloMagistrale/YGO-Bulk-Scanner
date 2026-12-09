import type { Edition } from '../domain/model';
import { normalizeSetCodeText, parseSetCode } from '../domain/setCode';
import { normalizeText } from '../domain/text';

export interface OcrWord {
  text: string;
  /** 0..100, come restituita da Tesseract. */
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface Extraction {
  setCodeText: string;
  /** 0..1 */
  setCodeConfidence: number;
  nameText: string;
  edition: Edition | null;
  /** Testo grezzo ritrovato, utile per il debug e per "Da verificare". */
  rawText: string;
}

interface Line {
  words: OcrWord[];
  yCenter: number;
  text: string;
}

function groupLines(words: readonly OcrWord[]): Line[] {
  const sorted = words.filter((w) => w.text.trim() !== '').sort((a, b) => (a.bbox.y0 + a.bbox.y1) / 2 - (b.bbox.y0 + b.bbox.y1) / 2);
  const lines: Line[] = [];
  for (const word of sorted) {
    const yc = (word.bbox.y0 + word.bbox.y1) / 2;
    const h = Math.max(1, word.bbox.y1 - word.bbox.y0);
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.yCenter - yc) < h * 0.6) {
      last.words.push(word);
      last.yCenter = (last.yCenter * (last.words.length - 1) + yc) / last.words.length;
    } else {
      lines.push({ words: [word], yCenter: yc, text: '' });
    }
  }
  for (const line of lines) {
    line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    line.text = line.words.map((w) => w.text).join(' ');
  }
  return lines;
}

/** Edizione dal testo stampato (solo diciture inglesi/riconoscibili; altrimenti null: non si indovina). */
export function detectEdition(text: string): Edition | null {
  const t = normalizeText(text);
  if (/\b1st edition\b|\bfirst edition\b|\b1 st edition\b/.test(t)) return 'first';
  if (/\blimited edition\b/.test(t)) return 'limited';
  if (/\bunlimited\b/.test(t)) return 'unlimited';
  return null;
}

/**
 * Dal risultato dell'OCR di UNA carta ritaglia i tre elementi utili:
 *  - codice set: la parola (o coppia di parole) che ha forma di codice, nella metà bassa;
 *  - nome: il testo della fascia alta, dove sta il titolo;
 *  - edizione: se la dicitura è presente.
 * `regionHeight` è l'altezza dell'immagine passata all'OCR.
 */
export function extractFromWords(words: readonly OcrWord[], regionHeight: number): Extraction {
  const usable = words.filter((w) => w.text.trim() !== '');
  const rawText = groupLines(usable).map((l) => l.text).join('\n');

  // ---- codice set
  let best: { text: string; confidence: number; score: number } | null = null;
  const consider = (text: string, confidence: number, yCenter: number): void => {
    const parsed = parseSetCode(normalizeSetCodeText(text));
    if (!parsed) return;
    const lowerHalf = yCenter >= regionHeight * 0.5 ? 1 : 0;
    const score = confidence + lowerHalf * 0.5 + (parsed.languageToken !== '' ? 0.1 : 0);
    if (!best || score > best.score) best = { text: parsed.printed, confidence, score };
  };
  const ordered = [...usable].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  for (const [i, w] of ordered.entries()) {
    const y = (w.bbox.y0 + w.bbox.y1) / 2;
    consider(w.text, w.confidence / 100, y);
    const next = ordered[i + 1];
    if (next && Math.abs((next.bbox.y0 + next.bbox.y1) / 2 - y) < (w.bbox.y1 - w.bbox.y0)) {
      consider(`${w.text}-${next.text}`, ((w.confidence + next.confidence) / 2) / 100, y);
    }
  }

  // ---- nome: righe nel 22% superiore, con parole sufficientemente sicure
  const nameLines = groupLines(usable.filter((w) => w.confidence >= 40)).filter((l) => l.yCenter <= regionHeight * 0.22);
  const nameText = nameLines.map((l) => l.text).join(' ').replace(/[^\p{L}\p{N}\p{M}'’!?.,:&\- ]+/gu, ' ').replace(/\s+/g, ' ').trim();

  const picked = best as { text: string; confidence: number } | null;
  return {
    setCodeText: picked?.text ?? '',
    setCodeConfidence: picked?.confidence ?? 0,
    nameText,
    edition: detectEdition(rawText),
    rawText,
  };
}

// ---------------------------------------------------------------------------
// Lettura per regioni: il codice set e il nome si leggono da due ritagli distinti.
// ---------------------------------------------------------------------------

const DASHLESS = /^([A-Z0-9]{2,5}?)(EN|FR|DE|IT|PT|SP|ES|JP|JA|KR|AE|SC|TC)([A-Z]?\d{3})$/;

/**
 * L'OCR spesso perde il trattino («LOBEN001»). Qui si prova a rimetterlo, ma SOLO nella forma
 * con token di lingua e numero di tre cifre: è un'ipotesi, che il catalogo dovrà confermare.
 */
export function insertMissingDash(normalized: string): string | null {
  if (normalized.includes('-')) return null;
  const m = DASHLESS.exec(normalized);
  return m ? `${m[1]}-${m[2]}${m[3]}` : null;
}

const TAIL_DIGIT: Readonly<Record<string, string>> = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };

/** Rimette cifre nella coda numerica di un codice con token di lingua («LOB-ENOOS» → «LOB-EN005»). */
export function fixDigitTail(normalized: string): string | null {
  const m = /^([A-Z0-9]{2,6})-(EN|FR|DE|IT|PT|SP|ES|JP|JA|KR|AE|SC|TC)([A-Z0-9]{3,4})$/.exec(normalized);
  if (!m) return null;
  const tail = [...(m[3] as string)].map((c) => (/\d/.test(c) ? c : TAIL_DIGIT[c] ?? '?')).join('');
  return tail.includes('?') || tail === m[3] ? null : `${m[1]}-${m[2]}${tail}`;
}

export interface CodeRead {
  text: string;
  /** 0..1 */
  confidence: number;
}

/** Tutti i codici set plausibili tra le parole di una fascia dedicata al codice, dal più sicuro al meno sicuro. */
export function extractSetCodes(words: readonly OcrWord[]): CodeRead[] {
  const usable = words.filter((w) => w.text.trim() !== '');
  const ordered = [...usable].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  const found = new Map<string, number>();
  const consider = (raw: string, confidenceIn: number): void => {
    let confidence = confidenceIn;
    const normalized = normalizeSetCodeText(raw);
    const direct = parseSetCode(normalized);
    const repairedText = direct ? null : insertMissingDash(normalized);
    // «LOB-ENOOS»: dopo il token di lingua devono esserci cifre; si prova a leggere O→0, S→5, I→1…
    const digitFixed = direct ? null : fixDigitTail(normalized);
    const parsed = direct ?? (repairedText ? parseSetCode(repairedText) : null) ?? (digitFixed ? parseSetCode(digitFixed) : null);
    if (!parsed) return;
    if (!direct && !repairedText) confidence = Math.min(confidence, 0.7);
    // Un codice senza trattino ricostruito vale un po' meno di uno letto per intero.
    const c = repairedText ? Math.min(confidence, 0.8) : confidence;
    const score = c + (parsed.languageToken !== '' ? 0.1 : 0);
    found.set(parsed.printed, Math.max(found.get(parsed.printed) ?? -1, score));
  };
  for (const [i, w] of ordered.entries()) {
    consider(w.text, w.confidence / 100);
    // Un segno dell'illustrazione o del bordo attaccato davanti («SLEDE-EN076»): si provano anche le versioni senza le prime lettere.
    const lead = normalizeSetCodeText(w.text);
    if (lead.length >= 8) {
      consider(lead.slice(1), (w.confidence / 100) * 0.9);
      if (lead.length >= 9) consider(lead.slice(2), (w.confidence / 100) * 0.85);
    }
    const next = ordered[i + 1];
    if (next && Math.abs((next.bbox.y0 + next.bbox.y1) / 2 - (w.bbox.y0 + w.bbox.y1) / 2) < Math.max(1, w.bbox.y1 - w.bbox.y0)) {
      consider(`${w.text}-${next.text}`, (w.confidence + next.confidence) / 200);
      consider(`${w.text}${next.text}`, (w.confidence + next.confidence) / 200);
    }
  }
  return [...found.entries()]
    .map(([text, score]) => ({ text, confidence: Math.min(1, Math.max(0, score - (/^[A-Z0-9]{2,6}-[A-Z]{2}[A-Z0-9]{1,4}$/.test(text) ? 0.1 : 0))) }))
    .sort((x, y) => y.confidence - x.confidence);
}

/** Il miglior codice set tra le parole di una fascia dedicata al codice (nessun filtro sulla posizione). */
export function extractSetCode(words: readonly OcrWord[]): CodeRead | null {
  return extractSetCodes(words)[0] ?? null;
}

/** Il testo della fascia del titolo, ripulito e senza parole poco sicure. */
export function extractNameText(words: readonly OcrWord[], minConfidence = 35): string {
  const lines = groupLines(words.filter((w) => w.text.trim() !== '' && w.confidence >= minConfidence));
  return lines
    .map((l) => l.text)
    .join(' ')
    .replace(/[^\p{L}\p{N}\p{M}'’!?.,:&\- ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
