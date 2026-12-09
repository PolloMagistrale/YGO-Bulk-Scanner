import type { OcrWord } from './extract';

/**
 * OCR locale con tesseract.js. Worker, core WebAssembly e dati di lingua sono serviti
 * dall'app stessa (cartella public/ocr, copiata da scripts/copy-ocr-assets.mjs): nessuna
 * richiesta a CDN esterne a runtime.
 *
 * NON VERIFICATO IN QUESTA SANDBOX: il pacchetto tesseract.js non era installabile
 * (rete per npm disattivata), quindi questo file è stato scritto sull'API documentata
 * ma mai eseguito. Se manca o fallisce, l'app lo dichiara e resta l'inserimento manuale.
 */
export interface OcrResult {
  words: OcrWord[];
  text: string;
}

export interface OcrEngine {
  recognize(image: HTMLCanvasElement): Promise<OcrResult>;
  terminate(): Promise<void>;
}

interface RawWord {
  text?: unknown;
  confidence?: unknown;
  bbox?: { x0?: unknown; y0?: unknown; x1?: unknown; y1?: unknown };
}

function toWord(raw: RawWord): OcrWord | null {
  const b = raw.bbox;
  if (typeof raw.text !== 'string' || typeof raw.confidence !== 'number' || !b) return null;
  if (![b.x0, b.y0, b.x1, b.y1].every((n) => typeof n === 'number')) return null;
  return { text: raw.text, confidence: raw.confidence, bbox: { x0: b.x0 as number, y0: b.y0 as number, x1: b.x1 as number, y1: b.y1 as number } };
}

/** Raccoglie le parole sia dal formato piatto (data.words) sia da quello a blocchi (data.blocks). */
export function collectWords(data: unknown): OcrWord[] {
  const d = data as { words?: RawWord[]; blocks?: Array<{ paragraphs?: Array<{ lines?: Array<{ words?: RawWord[] }> }> }> };
  const raw: RawWord[] = [];
  if (Array.isArray(d.words)) raw.push(...d.words);
  else for (const b of d.blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) raw.push(...(l.words ?? []));
  return raw.map(toWord).filter((w): w is OcrWord => w !== null);
}

export async function createOcrEngine(assetBase: string): Promise<OcrEngine> {
  let tesseract: { createWorker: (...args: unknown[]) => Promise<unknown> };
  try {
    // Import dinamico: l'app parte anche se l'OCR non è disponibile.
    const moduleName = 'tesseract.js';
    tesseract = (await import(/* @vite-ignore */ moduleName)) as typeof tesseract;
  } catch {
    throw new Error('Il modulo OCR (tesseract.js) non è disponibile in questa installazione.');
  }
  const base = assetBase.endsWith('/') ? assetBase : `${assetBase}/`;
  const worker = (await tesseract.createWorker('eng', 1, {
    workerPath: `${base}worker.min.js`,
    corePath: base,
    langPath: base,
  })) as {
    setParameters(p: Record<string, string>): Promise<unknown>;
    recognize(img: unknown, opts?: unknown, out?: unknown): Promise<{ data: unknown & { text?: string } }>;
    terminate(): Promise<unknown>;
  };
  // PSM 11 = testo sparso: la carta ha testi sparsi (titolo, codice, effetto), non un blocco unico.
  await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
  return {
    async recognize(image) {
      const { data } = await worker.recognize(image, {}, { blocks: true, text: true });
      return { words: collectWords(data), text: typeof data.text === 'string' ? data.text : '' };
    },
    async terminate() {
      await worker.terminate();
    },
  };
}
