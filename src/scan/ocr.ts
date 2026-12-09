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

/**
 * 'code' = fascia del codice set (solo lettere maiuscole, cifre e trattino);
 * 'name' = fascia del titolo (testo normale, a blocco);
 * 'full' = tutta l'immagine, testo sparso.
 */
export type OcrMode = 'code' | 'name' | 'full';

export interface OcrEngine {
  recognize(image: HTMLCanvasElement, mode?: OcrMode): Promise<OcrResult>;
  terminate(): Promise<void>;
}

const MODE_PARAMS: Record<OcrMode, Record<string, string>> = {
  code: { tessedit_pageseg_mode: '11', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-' },
  name: { tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' },
  full: { tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' },
};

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
  let mod: { createWorker?: unknown; default?: { createWorker?: unknown } };
  try {
    // Import statico per Vite: il pacchetto finisce in un file separato caricato solo qui,
    // così l'app parte anche se l'OCR non si carica.
    mod = (await import('tesseract.js')) as unknown as typeof mod;
  } catch (error) {
    throw new Error(`Il modulo OCR (tesseract.js) non si è caricato: ${error instanceof Error ? error.message : String(error)}`);
  }
  const createWorker = (mod.createWorker ?? mod.default?.createWorker) as ((...args: unknown[]) => Promise<unknown>) | undefined;
  if (typeof createWorker !== 'function') throw new Error('Il modulo OCR non espone createWorker.');
  // Percorsi ASSOLUTI: un worker creato da blob non risolve quelli relativi.
  const rel = assetBase.endsWith('/') ? assetBase : `${assetBase}/`;
  const base = new URL(rel, document.baseURI).href;
  const worker = (await createWorker('eng', 1, {
    workerPath: `${base}worker.min.js`,
    corePath: base,
    langPath: base,
    workerBlobURL: false,
  })) as {
    setParameters(p: Record<string, string>): Promise<unknown>;
    recognize(img: unknown, opts?: unknown, out?: unknown): Promise<{ data: unknown & { text?: string } }>;
    terminate(): Promise<unknown>;
  };
  // I parametri si cambiano solo quando cambia la modalità (cambiarli ogni volta costa tempo).
  let current: OcrMode | null = null;
  return {
    async recognize(image, mode = 'full') {
      if (current !== mode) {
        await worker.setParameters(MODE_PARAMS[mode]);
        current = mode;
      }
      const { data } = await worker.recognize(image, {}, { blocks: true, text: true });
      return { words: collectWords(data), text: typeof data.text === 'string' ? data.text : '' };
    },
    async terminate() {
      await worker.terminate();
    },
  };
}
