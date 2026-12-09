import { findCard, rectifyCard, type CardQuad } from './cardfind';
import { detectEdition, extractNameText, extractSetCodes, type CodeRead } from './extract';
import { prepareForOcr, scaleFor, type PrepKind } from './imageprep';
import type { OcrEngine } from './ocr';
import type { Reading } from './pipeline';

/**
 * Lettura di UNA carta in due fasi mirate, molto più veloci di leggere tutta la carta:
 *   1. il codice set, in una fascia sotto l'illustrazione (con più tentativi di preparazione
 *      dell'immagine: polarità normale, invertita, scala di grigi);
 *   2. il nome, in una fascia in alto, che serve a controllare che il codice sia giusto.
 * Se la fascia non trova nulla, ripiega sulla metà bassa della carta.
 *
 * NON PROVATO SU CARTE VERE da chi l'ha scritto: le posizioni delle fasce sono stimate dal
 * layout delle carte e vanno verificate (vedi «Mostra lettura» nelle opzioni dello scanner).
 */

export interface GuideRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Fasce in frazioni della carta (0..1). */
export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const CARD_ASPECT = 59 / 86; // larghezza / altezza di una carta Yu-Gi-Oh!

/** Rettangolo guida di default, in pixel del video, centrato e con proporzioni di carta. */
export function guideRect(vw: number, vh: number): GuideRect {
  let h = vh * 0.92;
  let w = h * CARD_ASPECT;
  if (w > vw * 0.92) {
    w = vw * 0.92;
    h = w / CARD_ASPECT;
  }
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

export const NAME_REGION: Region = { x0: 0.04, y0: 0.03, x1: 0.82, y1: 0.125 };
/** Il codice sta subito sotto l'illustrazione (≈71-74% dell'altezza), a destra; a sinistra c'è «1st Edition». Sopra c'è l'illustrazione, sotto la riga del tipo e la descrizione (che non serve). */
/**
 * Riga del codice (es. «LEDE-EN076»): sulla carta vera sta subito sotto l'illustrazione, a destra, tra il 68% e il 71% dell'altezza
 * (misurato su una foto reale: è una riga alta il 2%, tra il bordo dell'illustrazione e la cornice della descrizione).
 * Una fascia più larga include quei bordi e la descrizione, e la lettura diventa rumore. Per tollerare piccoli errori di
 * posizione si provano tre fasce strette leggermente sfalsate in altezza.
 */
export const CODE_BANDS: readonly Region[] = [
  { x0: 0.6, y0: 0.689, x1: 0.97, y1: 0.713 },
  { x0: 0.6, y0: 0.683, x1: 0.97, y1: 0.707 },
  { x0: 0.6, y0: 0.695, x1: 0.97, y1: 0.719 },
];
export const CODE_REGION: Region = CODE_BANDS[0] as Region;
/** Fascia più ampia, solo se quella stretta non basta (carta un po' storta o con il codice spostato). */
export const CODE_REGION_WIDE: Region = { x0: 0, y0: 0.655, x1: 1, y1: 0.745 };
/** Ripiego, più larga, solo se la fascia del codice non ha dato nulla. */
export const LOWER_REGION: Region = { x0: 0, y0: 0.5, x1: 1, y1: 0.8 };

const MAX_SHOT_HEIGHT = 1600;
const MAX_CROP_SIDE = 2400;

/** Ordine dei tentativi di preparazione del codice, per ogni tentativo successivo sulla stessa carta. */
const CODE_ORDER: ReadonlyArray<readonly PrepKind[]> = [
  ['gray', 'adapt', 'bin'],
  ['gray', 'adapt_flip', 'bin_flip'],
  ['adapt', 'gray', 'bin'],
];

export interface ReadOptions {
  /** 0 = primo tentativo; ai successivi cambia la preparazione dell'immagine. */
  attempt: number;
  /** Salta la lettura del nome se il codice è già molto sicuro. */
  skipNameWhenSure: boolean;
  /** Conserva i ritagli (per «Mostra lettura»). */
  keepCrops: boolean;
  /** Cerca la carta nell'inquadratura (default sì). */
  findCard?: boolean;
  /** Rotazione a quarti di giro, per foto con la carta girata. */
  quarterTurns?: number;
}

export interface ReadDebug {
  attempt: number;
  codeRaw: string;
  nameRaw: string;
  passes: string[];
  /** La carta è stata trovata e raddrizzata (altrimenti si è usata la guida fissa). */
  found: boolean;
  ms: number;
  codeCrop?: string;
  nameCrop?: string;
}

export interface CardRead {
  reading: Reading;
  debug: ReadDebug;
}

export type ShotSource = HTMLVideoElement | HTMLCanvasElement | HTMLImageElement | ImageBitmap;

export function sourceSize(src: ShotSource): { w: number; h: number } {
  if (src instanceof HTMLVideoElement) return { w: src.videoWidth, h: src.videoHeight };
  if (src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight };
  return { w: (src as { width: number }).width, h: (src as { height: number }).height };
}

/**
 * Riduce un'immagine a `outW` pixel di larghezza a passi dimezzanti, con filtro di qualità alta:
 * una sola riduzione brusca (4K → 240 px) produce aliasing che fa perdere la carta nello sfondo a righe.
 */
export function downscaleTo(src: ShotSource, outW: number): HTMLCanvasElement {
  const { w, h } = sourceSize(src);
  const outH = Math.max(16, Math.round((outW * h) / w));
  let cur: ShotSource = src;
  let cw = w;
  let ch = h;
  while (cw / 2 > outW) {
    cw = Math.max(outW, Math.round(cw / 2));
    ch = Math.max(16, Math.round((cw * h) / w));
    const step = document.createElement('canvas');
    step.width = cw;
    step.height = ch;
    const sctx = step.getContext('2d');
    if (!sctx) break;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(cur, 0, 0, cw, ch);
    cur = step;
  }
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const octx = out.getContext('2d', { willReadFrequently: true });
  if (octx) {
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(cur, 0, 0, outW, outH);
  }
  return out;
}

export interface Shot {
  canvas: HTMLCanvasElement;
  /** La carta è stata trovata e raddrizzata (altrimenti si è ritagliata la guida fissa). */
  found: boolean;
  quad: CardQuad | null;
}

function rotated(canvas: HTMLCanvasElement, quarterTurns: number): HTMLCanvasElement {
  const t = ((quarterTurns % 4) + 4) % 4;
  if (t === 0) return canvas;
  const out = document.createElement('canvas');
  out.width = t % 2 === 1 ? canvas.height : canvas.width;
  out.height = t % 2 === 1 ? canvas.width : canvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return canvas;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((t * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

/**
 * Prende la carta dall'inquadratura: la cerca da sola (qualunque posizione, dimensione e leggera
 * inclinazione) e la raddrizza; se non la trova ritaglia la guida fissa. `quarterTurns` serve alle
 * foto caricate, dove la carta può essere girata.
 */
export function drawShot(src: ShotSource, g: GuideRect, opts: { find?: boolean; quarterTurns?: number } = {}): Shot {
  const { w: sw, h: sh } = sourceSize(src);
  let quad: CardQuad | null = null;
  if (opts.find !== false && sw > 0 && sh > 0) {
    const small = downscaleTo(src, 240);
    const sctx = small.getContext('2d', { willReadFrequently: true });
    if (sctx) {
      const found = findCard(sctx.getImageData(0, 0, small.width, small.height));
      if (found && found.score >= 0.6) quad = found;
    }
  }
  let canvas: HTMLCanvasElement;
  if (quad) {
    canvas = rectifyCard(src, sw, sh, quad, Math.min(MAX_SHOT_HEIGHT, Math.max(600, Math.round(quad.h * sw * 1.0))));
  } else {
    const scale = Math.min(1, MAX_SHOT_HEIGHT / g.h);
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(g.w * scale));
    canvas.height = Math.max(1, Math.round(g.h * scale));
    canvas.getContext('2d')?.drawImage(src, g.x, g.y, g.w, g.h, 0, 0, canvas.width, canvas.height);
  }
  return { canvas: rotated(canvas, opts.quarterTurns ?? 0), found: quad !== null, quad };
}

/** Ritaglia una fascia, la ingrandisce/riduce e la prepara per l'OCR. */
export function cropPrepared(shot: HTMLCanvasElement, region: Region, scale: number, kind: PrepKind): HTMLCanvasElement {
  const sx = Math.round(region.x0 * shot.width);
  const sy = Math.round(region.y0 * shot.height);
  const sw = Math.max(1, Math.round((region.x1 - region.x0) * shot.width));
  const sh = Math.max(1, Math.round((region.y1 - region.y0) * shot.height));
  const k = Math.min(scale, MAX_CROP_SIDE / Math.max(sw, sh));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * k));
  out.height = Math.max(1, Math.round(sh * k));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(shot, sx, sy, sw, sh, 0, 0, out.width, out.height);
  const prepared = prepareForOcr(ctx.getImageData(0, 0, out.width, out.height), kind);
  const image = new ImageData(new Uint8ClampedArray(prepared.data), prepared.width, prepared.height);
  ctx.putImageData(image, 0, 0);
  return out;
}

function thumbOf(shot: HTMLCanvasElement): string {
  const thumb = document.createElement('canvas');
  thumb.width = 160;
  thumb.height = Math.round((160 * shot.height) / shot.width);
  thumb.getContext('2d')?.drawImage(shot, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL('image/jpeg', 0.6);
}

/** Lo stesso codice letto in più prove vale di più (ma resta una lettura, non una certezza). */
function boosted(v: { confidence: number; count: number }): number {
  return Math.min(0.95, v.confidence + 0.08 * (v.count - 1));
}

function bestCode(seen: Map<string, { confidence: number; count: number }>): CodeRead | null {
  let best: CodeRead | null = null;
  for (const [text, v] of seen) {
    const c = boosted(v);
    if (!best || c > best.confidence) best = { text, confidence: c };
  }
  return best;
}

export async function readCard(video: ShotSource, g: GuideRect, engine: OcrEngine, opts: ReadOptions): Promise<CardRead> {
  const t0 = performance.now();
  const taken = drawShot(video, g, { find: opts.findCard !== false, quarterTurns: opts.quarterTurns });
  const shot = taken.canvas;
  const thumbnail = thumbOf(shot);
  const passes: string[] = [];
  let codeRaw = '';
  let nameRaw = '';
  let code: CodeRead | null = null;
  const seen = new Map<string, { confidence: number; count: number }>();
  const addCodes = (words: Parameters<typeof extractSetCodes>[0]): void => {
    for (const c of extractSetCodes(words)) {
      const prev = seen.get(c.text);
      seen.set(c.text, { confidence: Math.max(prev?.confidence ?? 0, c.confidence), count: (prev?.count ?? 0) + 1 });
    }
  };
  let codeCrop: string | undefined;
  let nameCrop: string | undefined;

  // ---- 1. codice set
  const codeScale = scaleFor(shot.height, 0.016, 44, 1, 5);
  const kindsOrder = CODE_ORDER[opts.attempt % CODE_ORDER.length] as readonly PrepKind[];
  for (let bi = 0; bi < CODE_BANDS.length && !(code && code.confidence >= 0.8); bi++) {
    const band = CODE_BANDS[(bi + opts.attempt) % CODE_BANDS.length] as Region;
    // sulla prima fascia tutte le preparazioni, sulle sfalsate solo la più affidabile
    for (const kind of bi === 0 ? kindsOrder : (['gray'] as readonly PrepKind[])) {
      const crop = cropPrepared(shot, band, codeScale, kind);
      if (opts.keepCrops && !codeCrop) codeCrop = crop.toDataURL('image/png');
      const res = await engine.recognize(crop, 'code');
      passes.push(`codice:${kind}@${band.y0}`);
      codeRaw += `${res.text}\n`;
      addCodes(res.words);
      code = bestCode(seen);
      if (code && code.confidence >= 0.8) break;
    }
  }
  if (!code) {
    const crop = cropPrepared(shot, CODE_REGION_WIDE, codeScale, 'gray');
    const res = await engine.recognize(crop, 'code');
    passes.push('codice:fascia-ampia');
    codeRaw += `${res.text}\n`;
    addCodes(res.words);
    code = bestCode(seen);
  }
  if (!code) {
    // Ripiego: tutta la metà bassa, testo sparso.
    const crop = cropPrepared(shot, LOWER_REGION, scaleFor(shot.height, 0.023, 28, 1, 3), 'gray');
    const res = await engine.recognize(crop, 'full');
    passes.push('codice:metà-bassa');
    codeRaw += `${res.text}\n`;
    addCodes(res.words);
    code = bestCode(seen);
  }

  // ---- 2. nome (conferma del codice)
  let nameText = '';
  const sure = code !== null && code.confidence >= 0.93;
  if (!(opts.skipNameWhenSure && sure)) {
    const nameKind: PrepKind = (['gray', 'adapt', 'adapt_flip'] as const)[opts.attempt % 3] as PrepKind;
    const crop = cropPrepared(shot, NAME_REGION, scaleFor(shot.height, 0.055, 36, 0.5, 2), nameKind);
    if (opts.keepCrops) nameCrop = crop.toDataURL('image/png');
    const res = await engine.recognize(crop, 'name');
    passes.push(`nome:${nameKind}`);
    nameRaw = res.text;
    nameText = extractNameText(res.words);
    // Meno di 4 lettere è rumore (stelle, icone, riflessi), non un titolo: meglio nessun nome che uno finto.
    if (nameText.replace(/[^\p{L}]/gu, '').length < 4) nameText = '';
  }

  const reading: Reading = {
    setCodeText: code?.text ?? '',
    setCodeConfidence: code?.confidence ?? 0,
    nameText,
    edition: detectEdition(codeRaw),
    source: 'ocr',
    thumbnail,
    rawText: `${codeRaw}\n${nameRaw}`.trim(),
    codeAlternatives: [...seen.entries()].map(([text, v]) => ({ text, confidence: boosted(v), count: v.count })).sort((a, b) => b.confidence - a.confidence).slice(0, 8),
  };
  return { reading, debug: { attempt: opts.attempt, codeRaw: codeRaw.trim(), nameRaw: nameRaw.trim(), passes, found: taken.found, ms: Math.round(performance.now() - t0), codeCrop, nameCrop } };
}
