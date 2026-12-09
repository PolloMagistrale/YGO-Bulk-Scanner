import type { CatalogLookup, Identification } from '../domain/identify';
import type { OcrEngine } from './ocr';
import { identifyReading } from './pipeline';
import { guideRect, readCard, sourceSize, type CardRead, type ShotSource } from './reader';

/** Punteggio per scegliere la lettura migliore tra più prove. */
export function readScore(read: CardRead, ident: Identification): number {
  if (ident.status === 'identified') return 100 + (ident.nameMatch ?? 0) * 10 + read.reading.setCodeConfidence;
  return read.reading.setCodeConfidence * 10 + (read.reading.setCodeText ? 1 : 0);
}

export interface PhotoResult {
  read: CardRead;
  ident: Identification;
  /** Quarti di giro applicati per leggere la carta (0 = dritta). */
  quarterTurns: number;
}

/**
 * Legge UNA carta da una foto o da un'immagine caricata: la trova da sola (qualsiasi posizione),
 * e se non si legge prova anche con la carta girata. Si ferma alla prima identificazione.
 * `thorough` = più prove per ogni orientamento (foto ferma, senza fretta).
 */
export async function readPhoto(
  source: ShotSource,
  engine: OcrEngine,
  catalog: CatalogLookup,
  opts: { thorough?: boolean; keepCrops?: boolean } = {},
): Promise<PhotoResult> {
  const { w, h } = sourceSize(source);
  const g = guideRect(w, h);
  let best: PhotoResult | null = null;
  const turns = [0, 1, 3, 2];
  // Le prove si completano a vicenda (il codice letto in una, il nome in un'altra): si mettono insieme per orientamento.
  const mergeInto = (acc: { alts: Map<string, { text: string; confidence: number; count: number }>; name: string }, r: CardRead): void => {
    for (const a of r.reading.codeAlternatives ?? []) {
      const prev = acc.alts.get(a.text);
      acc.alts.set(a.text, { text: a.text, confidence: Math.max(prev?.confidence ?? 0, a.confidence), count: (prev?.count ?? 0) + a.count });
    }
    const letters = (t: string): number => t.replace(/[^\p{L}]/gu, '').length;
    if (letters(r.reading.nameText) > letters(acc.name)) acc.name = r.reading.nameText;
  };
  for (const quarterTurns of turns) {
    const attempts = quarterTurns === 0 ? (opts.thorough ? 3 : 2) : 1;
    const acc = { alts: new Map<string, { text: string; confidence: number; count: number }>(), name: '' };
    for (let attempt = 0; attempt < attempts; attempt++) {
      const read = await readCard(source, g, engine, { attempt, skipNameWhenSure: false, keepCrops: opts.keepCrops === true, quarterTurns });
      let ident = await identifyReading(read.reading, catalog);
      mergeInto(acc, read);
      let used = read;
      if (ident.status !== 'identified' && attempt > 0) {
        const alts = [...acc.alts.values()].sort((a, b) => b.confidence - a.confidence || b.count - a.count).slice(0, 8);
        const merged: CardRead = { ...read, reading: { ...read.reading, setCodeText: alts[0]?.text ?? read.reading.setCodeText, setCodeConfidence: alts[0]?.confidence ?? read.reading.setCodeConfidence, nameText: acc.name, codeAlternatives: alts } };
        const mergedIdent = await identifyReading(merged.reading, catalog);
        if (mergedIdent.status === 'identified' || readScore(merged, mergedIdent) > readScore(read, ident)) {
          ident = mergedIdent;
          used = merged;
        }
      }
      const result: PhotoResult = { read: used, ident, quarterTurns };
      if (!best || readScore(used, ident) > readScore(best.read, best.ident)) best = result;
      if (ident.status === 'identified') return result;
    }
    // Se la carta non è stata nemmeno trovata nell'immagine, girarla non serve.
    if (best && !best.read.debug.found && quarterTurns === 0 && !opts.thorough) break;
  }
  return best as PhotoResult;
}

/** Carica un file immagine rispettando l'orientamento EXIF (le foto del telefono lo usano). */
export async function loadImageFile(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(file);
  }
}
