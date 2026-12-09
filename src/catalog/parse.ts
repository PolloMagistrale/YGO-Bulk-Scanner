import type { Language } from '../domain/languages';
import { parseSetCode } from '../domain/setCode';

/** Lingue per cui YGOPRODeck documenta il parametro `language` (l'inglese è il predefinito). */
export const CATALOG_NAME_LANGUAGES: readonly Language[] = ['en', 'fr', 'de', 'it', 'pt'];

export interface CatalogCardRecord {
  id: number;
  names: Partial<Record<Language, string>> & { en: string };
  artworkCount: number;
}

export interface CatalogPrintRecord {
  /** Chiave primaria: cardId|setCode|rarity. */
  pk: string;
  /** PREFISSO-NUMERO senza lingua: indice di ricerca. */
  key: string;
  cardId: number;
  setName: string;
  setCode: string;
  rarity: string;
  rarityCode: string;
}

export interface ParsedCatalog {
  cards: CatalogCardRecord[];
  prints: CatalogPrintRecord[];
  /** Voci scartate e perché: non si perde nulla in silenzio. */
  skipped: Array<{ cardId: number | null; reason: string }>;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lancia un errore chiaro se il JSON non ha la forma di una risposta cardinfo.php. */
export function assertCardinfoShape(json: unknown): asserts json is { data: unknown[] } {
  if (!isObject(json) || !Array.isArray(json.data)) {
    throw new Error('Il file non sembra una risposta di cardinfo.php (manca l\'array "data").');
  }
}

/**
 * Converte la risposta di cardinfo.php (lingua inglese) e, opzionalmente, quelle delle altre
 * lingue (stessa carta, stesso `id`, nome tradotto) in record pronti per IndexedDB.
 */
export function parseCardinfo(english: unknown, others: Partial<Record<Language, unknown>> = {}): ParsedCatalog {
  assertCardinfoShape(english);
  const cards = new Map<number, CatalogCardRecord>();
  const prints = new Map<string, CatalogPrintRecord>();
  const skipped: ParsedCatalog['skipped'] = [];

  for (const raw of english.data) {
    if (!isObject(raw) || typeof raw.id !== 'number' || typeof raw.name !== 'string') {
      skipped.push({ cardId: isObject(raw) && typeof raw.id === 'number' ? raw.id : null, reason: 'carta senza id o nome' });
      continue;
    }
    const images = Array.isArray(raw.card_images) ? raw.card_images.length : 1;
    cards.set(raw.id, { id: raw.id, names: { en: raw.name }, artworkCount: Math.max(1, images) });

    for (const set of Array.isArray(raw.card_sets) ? raw.card_sets : []) {
      if (!isObject(set) || typeof set.set_code !== 'string' || typeof set.set_rarity !== 'string') {
        skipped.push({ cardId: raw.id, reason: 'stampa senza codice o rarità' });
        continue;
      }
      const parsed = parseSetCode(set.set_code);
      if (!parsed) {
        skipped.push({ cardId: raw.id, reason: `codice set non interpretabile: ${set.set_code}` });
        continue;
      }
      const pk = `${raw.id}|${set.set_code}|${set.set_rarity}`;
      prints.set(pk, {
        pk,
        key: parsed.key,
        cardId: raw.id,
        setName: typeof set.set_name === 'string' ? set.set_name : '',
        setCode: set.set_code,
        rarity: set.set_rarity,
        rarityCode: typeof set.set_rarity_code === 'string' ? set.set_rarity_code : '',
      });
    }
  }

  for (const [language, payload] of Object.entries(others) as Array<[Language, unknown]>) {
    assertCardinfoShape(payload);
    for (const raw of payload.data) {
      if (!isObject(raw) || typeof raw.id !== 'number' || typeof raw.name !== 'string') continue;
      const card = cards.get(raw.id);
      if (card) card.names[language] = raw.name;
    }
  }
  return { cards: [...cards.values()], prints: [...prints.values()], skipped };
}
