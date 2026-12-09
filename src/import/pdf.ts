import { linesFromPieces, type TextPiece } from './textRows';

/**
 * Lettura dei PDF con pdf.js (copia locale in public/vendor/pdfjs, caricata solo quando serve:
 * nessuna rete a runtime). Per ogni pagina dice se contiene scritte e/o immagini.
 */
interface PdfJs {
  getDocument(src: unknown): { promise: Promise<PdfDocument> };
  GlobalWorkerOptions: { workerSrc: string };
  OPS: Record<string, number>;
}
interface PdfPageProxy {
  getTextContent(): Promise<{ items: Array<{ str?: string; transform?: number[]; height?: number }> }>;
  getOperatorList(): Promise<{ fnArray: number[] }>;
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas?: HTMLCanvasElement }): { promise: Promise<void> };
  cleanup(): void;
}
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPageProxy>;
  destroy(): Promise<void>;
}

let loading: Promise<PdfJs> | null = null;

export function loadPdfJs(assetBase: string): Promise<PdfJs> {
  if (!loading) {
    const rel = assetBase.endsWith('/') ? assetBase : `${assetBase}/`;
    const base = new URL(`${rel}vendor/pdfjs/`, document.baseURI).href;
    loading = (import(/* @vite-ignore */ `${base}pdf.min.mjs`) as Promise<PdfJs>).then((m) => {
      m.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
      return m;
    });
    loading.catch(() => {
      loading = null; // si può riprovare
    });
  }
  return loading;
}

export interface PdfPageInfo {
  number: number;
  /** Righe di testo del livello testuale del PDF (vuoto se la pagina è un'immagine scansionata). */
  lines: string[];
  hasText: boolean;
  imageCount: number;
}

export interface OpenedPdf {
  pages: PdfPageInfo[];
  /** Disegna una pagina su un canvas (lato lungo al massimo `maxSide` pixel). */
  render(pageNumber: number, maxSide: number): Promise<HTMLCanvasElement>;
  close(): Promise<void>;
}

const IMAGE_OPS = ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintJpegXObject'];

export async function openPdf(data: ArrayBuffer, assetBase: string, maxPages = 60): Promise<OpenedPdf> {
  const pdfjs = await loadPdfJs(assetBase);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
  const pages: PdfPageInfo[] = [];
  const imageOps = new Set(IMAGE_OPS.map((n) => pdfjs.OPS[n]).filter((n): n is number => typeof n === 'number'));
  for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const pieces: TextPiece[] = content.items
      .filter((i) => typeof i.str === 'string' && Array.isArray(i.transform))
      .map((i) => ({ text: i.str as string, x: (i.transform as number[])[4] as number, y: (i.transform as number[])[5] as number, h: Math.abs(i.height ?? (i.transform as number[])[3] ?? 10) }));
    const ops = await page.getOperatorList();
    const imageCount = ops.fnArray.filter((f) => imageOps.has(f)).length;
    const lines = linesFromPieces(pieces);
    pages.push({ number: n, lines, hasText: lines.join('').replace(/\s/g, '').length >= 8, imageCount });
    page.cleanup();
  }
  return {
    pages,
    async render(pageNumber, maxSide) {
      const page = await doc.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(4, maxSide / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas non disponibile.');
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      page.cleanup();
      return canvas;
    },
    close: () => doc.destroy(),
  };
}
