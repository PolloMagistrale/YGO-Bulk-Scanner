import type { Language } from './languages';
import { ocrCandidates, parseSetCode, type ParsedSetCode } from './setCode';
import { normalizeText, similarity } from './text';

/** Una stampa del catalogo (una riga di card_sets di YGOPRODeck). */
export interface CatalogPrint {
  cardId: number;
  setName: string;
  /** Codice come nel catalogo (es. "LOB-EN001" o "MRD-098"). */
  setCode: string;
  rarity: string;
  rarityCode: string;
}

export interface CatalogCardInfo {
  id: number;
  /** Nomi per lingua. Il catalogo ha EN/FR/DE/IT/PT; ES e JA non sono disponibili. */
  names: Partial<Record<Language, string>> & { en: string };
  /** Quante illustrazioni ha la carta. Il catalogo non le collega alla singola stampa. */
  artworkCount: number;
}

/** Accesso al catalogo, asincrono perché in produzione sta in IndexedDB. */
export interface CatalogLookup {
  /** Stampe con quella chiave PREFISSO-NUMERO (senza lingua). */
  findPrintsByKey(key: string): Promise<CatalogPrint[]>;
  getCard(id: number): Promise<CatalogCardInfo | undefined>;
  /** Cerca per nome già normalizzato con normalizeText. */
  searchByName(normalizedName: string, limit: number): Promise<CatalogCardInfo[]>;
}

export interface IdentifyInput {
  setCodeText?: string;
  /** Confidenza dell'OCR sul codice, 0..1. Se assente vale 0. */
  setCodeConfidence?: number;
  nameText?: string;
  /** 'manual' = digitato dall'utente: il codice è considerato certo come lettura. */
  source?: 'ocr' | 'manual';
}

export interface IdentifyOptions {
  /** Confidenza minima sul codice per accettarlo senza conferma del nome. */
  minCodeConfidence?: number;
  /** Somiglianza minima del nome per considerarlo una conferma. */
  nameAccept?: number;
  /** Sotto questa somiglianza il nome contraddice il codice. */
  nameReject?: number;
}

export type ReviewReason =
  | 'codice_assente'
  | 'codice_non_valido'
  | 'codice_sconosciuto'
  | 'codice_ambiguo'
  | 'codice_corretto_senza_conferma'
  | 'confidenza_bassa'
  | 'nome_incoerente'
  | 'nome_dubbio';

export interface Candidate {
  cardId: number;
  name: string;
}

export type LanguageGuess =
  | { value: Language; source: 'code_token' }
  | { value: null; source: 'no_token' }
  | { value: null; source: 'unsupported_token'; token: string };

export type Identification =
  | {
      status: 'identified';
      card: CatalogCardInfo;
      /** Chiave PREFISSO-NUMERO usata per l'abbinamento. */
      printKey: string;
      setCode: ParsedSetCode;
      /** true se il codice è stato "riparato" rispetto alla lettura OCR. */
      corrected: boolean;
      /** Somiglianza del nome con la carta (null se nessun nome letto). */
      nameMatch: number | null;
      language: LanguageGuess;
      needsLanguageChoice: boolean;
      prints: CatalogPrint[];
      rarity: { options: string[]; suggested: string | null };
      needsRarityChoice: boolean;
      artworkCount: number;
    }
  | { status: 'needs_review'; reason: ReviewReason; detail: string; candidates: Candidate[] };

function review(reason: ReviewReason, detail: string, candidates: Candidate[] = []): Identification {
  return { status: 'needs_review', reason, detail, candidates };
}

function toCandidate(card: CatalogCardInfo): Candidate {
  return { cardId: card.id, name: card.names.en };
}

async function cardsToCandidates(catalog: CatalogLookup, ids: number[]): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const id of ids.slice(0, 5)) {
    const card = await catalog.getCard(id);
    if (card) out.push(toCandidate(card));
  }
  return out;
}

/** Parole (almeno 3 lettere) di un testo normalizzato. */
function tokens(text: string): string[] {
  return normalizeText(text).split(' ').filter((t) => t.replace(/[^a-z]/g, '').length >= 3);
}

/**
 * Quanto il testo letto corrisponde a un nome di carta. Oltre alla somiglianza dell'intera stringa
 * considera i casi tipici di una lettura imperfetta, sempre con il codice già a favore di QUESTA carta:
 *  - titolo tagliato o con un errore: la parte letta coincide con l'inizio del nome;
 *  - rumore ai lati: almeno due parole lette coincidono con parole del nome (o una sola, lunga e intera).
 */
function nameScore(nameText: string, name: string): number {
  let best = similarity(nameText, name);
  const read = normalizeText(nameText);
  const full = normalizeText(name);
  if (read.length >= 8) {
    if (full.includes(read)) best = Math.max(best, 0.85);
    if (similarity(read, full.slice(0, read.length)) >= 0.85) best = Math.max(best, 0.82);
  }
  const rt = tokens(nameText);
  const ft = tokens(name);
  if (rt.length > 0 && ft.length > 0) {
    const matched = rt.filter((t) => ft.some((f) => similarity(t, f) >= 0.8));
    const enough = matched.length >= 2 || (rt.length === 1 && matched.length === 1 && (rt[0] as string).length >= 6);
    if (enough && matched.length / rt.length >= 0.6) best = Math.max(best, 0.82);
  }
  return best;
}

function bestNameSimilarity(nameText: string, card: CatalogCardInfo): number {
  let best = 0;
  for (const name of Object.values(card.names)) {
    if (typeof name === 'string') best = Math.max(best, nameScore(nameText, name));
  }
  return best;
}

function guessLanguage(parsed: ParsedSetCode): LanguageGuess {
  if (parsed.languageToken === '') return { value: null, source: 'no_token' };
  if (parsed.language) return { value: parsed.language, source: 'code_token' };
  return { value: null, source: 'unsupported_token', token: parsed.languageToken };
}

/**
 * Abbina una lettura (codice set + nome opzionale) a una stampa del catalogo.
 *
 * Regola di fondo: non inventa. Restituisce 'identified' solo quando il codice esiste
 * nel catalogo, punta a UNA sola carta e non è contraddetto dal nome; in ogni altro
 * caso restituisce 'needs_review' con il motivo, destinato alla sezione "Da verificare".
 * Rarità, lingua ed edizione restano scelte esplicite quando non sono univoche.
 */
export async function identify(
  input: IdentifyInput,
  catalog: CatalogLookup,
  options: IdentifyOptions = {},
): Promise<Identification> {
  const minCodeConfidence = options.minCodeConfidence ?? 0.85;
  const nameAccept = options.nameAccept ?? 0.8;
  const nameReject = options.nameReject ?? 0.5;

  const codeText = (input.setCodeText ?? '').trim();
  const nameText = (input.nameText ?? '').trim();
  const hasName = normalizeText(nameText) !== '';
  const codeConfidence = input.source === 'manual' ? 1 : (input.setCodeConfidence ?? 0);

  const byName = async (): Promise<Candidate[]> => {
    if (!hasName) return [];
    const cards = await catalog.searchByName(normalizeText(nameText), 5);
    return cards.map(toCandidate);
  };

  if (codeText === '') return review('codice_assente', 'Codice set non letto.', await byName());

  const parsed = parseSetCode(codeText);
  if (!parsed) {
    return review('codice_non_valido', `«${codeText}» non ha la forma di un codice set.`, await byName());
  }

  let used = parsed;
  let corrected = false;
  let prints = await catalog.findPrintsByKey(parsed.key);

  if (prints.length === 0) {
    const hits = new Map<string, { parsed: ParsedSetCode; prints: CatalogPrint[] }>();
    for (const candidate of ocrCandidates(codeText)) {
      if (candidate.key === parsed.key || hits.has(candidate.key)) continue;
      const found = await catalog.findPrintsByKey(candidate.key);
      if (found.length > 0) hits.set(candidate.key, { parsed: candidate, prints: found });
    }
    if (hits.size === 0) {
      return review('codice_sconosciuto', `Il codice ${parsed.printed} non è nel catalogo.`, await byName());
    }
    if (hits.size > 1) {
      const ids = [...new Set([...hits.values()].flatMap((hit) => hit.prints.map((print) => print.cardId)))];
      return review(
        'codice_ambiguo',
        'La lettura del codice ha più corrispondenze plausibili nel catalogo.',
        await cardsToCandidates(catalog, ids),
      );
    }
    const only = [...hits.values()][0] as { parsed: ParsedSetCode; prints: CatalogPrint[] };
    used = only.parsed;
    prints = only.prints;
    corrected = true;
  }

  const cardIds = [...new Set(prints.map((print) => print.cardId))];
  if (cardIds.length > 1) {
    return review(
      'codice_ambiguo',
      `Il codice ${used.key} è associato a più carte nel catalogo.`,
      await cardsToCandidates(catalog, cardIds),
    );
  }
  const card = await catalog.getCard(cardIds[0] as number);
  if (!card) return review('codice_sconosciuto', 'Catalogo incoerente: carta del codice non trovata.');

  let nameMatch: number | null = null;
  if (hasName) {
    nameMatch = bestNameSimilarity(nameText, card);
    if (nameMatch < nameReject) {
      return review(
        'nome_incoerente',
        `Il nome letto non corrisponde alla carta del codice (${card.names.en}).`,
        [toCandidate(card)],
      );
    }
    if (nameMatch < nameAccept) {
      return review('nome_dubbio', 'Il nome letto è compatibile con il codice solo in parte.', [toCandidate(card)]);
    }
  }

  const nameConfirms = nameMatch !== null;
  if (corrected && !nameConfirms) {
    return review(
      'codice_corretto_senza_conferma',
      `Il codice letto è stato corretto in ${used.printed} ma nessun nome lo conferma.`,
      [toCandidate(card)],
    );
  }
  if (!nameConfirms && codeConfidence < minCodeConfidence) {
    return review('confidenza_bassa', 'Lettura del codice poco affidabile e nessun nome a conferma.', [
      toCandidate(card),
    ]);
  }

  const options_ = [...new Set(prints.map((print) => print.rarity))].sort((a, b) => a.localeCompare(b));
  const language = guessLanguage(used);
  return {
    status: 'identified',
    card,
    printKey: used.key,
    setCode: used,
    corrected,
    nameMatch,
    language,
    needsLanguageChoice: language.value === null,
    prints,
    rarity: { options: options_, suggested: options_.length === 1 ? (options_[0] as string) : null },
    needsRarityChoice: options_.length !== 1,
    artworkCount: card.artworkCount,
  };
}
