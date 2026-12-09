import type { Language } from '../domain/languages';
import { CATALOG_NAME_LANGUAGES, parseCardinfo, type ParsedCatalog } from './parse';

const BASE = 'https://db.ygoprodeck.com/api/v7/cardinfo.php';

export class CatalogDownloadError extends Error {
  readonly kind: 'network_or_cors' | 'http' | 'invalid';
  constructor(kind: CatalogDownloadError['kind'], message: string) {
    super(message);
    this.name = 'CatalogDownloadError';
    this.kind = kind;
  }
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    // Un TypeError di fetch copre rete assente E blocco CORS: il browser non li distingue.
    throw new CatalogDownloadError(
      'network_or_cors',
      'Download non riuscito (rete assente oppure il sito non consente la richiesta dal browser). Usa "Importa da file".',
    );
  }
  if (!response.ok) throw new CatalogDownloadError('http', `Il server ha risposto ${response.status}.`);
  try {
    return await response.json();
  } catch {
    throw new CatalogDownloadError('invalid', 'La risposta non è un JSON valido.');
  }
}

/**
 * Scarica il catalogo inglese e poi i nomi nelle altre lingue documentate, UNA richiesta per
 * lingua e in sequenza (5 richieste in tutto, ben sotto il limite di 20 al secondo). L'API
 * chiede di conservare i dati in locale invece di richiamarla di continuo: per questo il
 * risultato viene salvato in IndexedDB e non va riscaricato a ogni avvio.
 */
export async function downloadCatalog(
  onProgress?: (done: number, total: number, label: string) => void,
  signal?: AbortSignal,
): Promise<ParsedCatalog> {
  const others = CATALOG_NAME_LANGUAGES.filter((l) => l !== 'en');
  const total = 1 + others.length;
  onProgress?.(0, total, 'Inglese');
  const english = await fetchJson(BASE, signal);
  const translated: Partial<Record<Language, unknown>> = {};
  let done = 1;
  for (const language of others) {
    onProgress?.(done, total, language.toUpperCase());
    translated[language] = await fetchJson(`${BASE}?language=${language}`, signal);
    done++;
  }
  onProgress?.(total, total, 'Fatto');
  return parseCardinfo(english, translated);
}

/** Importa uno o più file cardinfo salvati a mano; il primo deve essere quello inglese. */
export function parseCatalogFiles(english: unknown, extra: Partial<Record<Language, unknown>> = {}): ParsedCatalog {
  return parseCardinfo(english, extra);
}
