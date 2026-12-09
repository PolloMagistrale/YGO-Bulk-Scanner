import { detectEdition, extractNameText, extractSetCode, type CodeRead } from './extract';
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

export const NAME_REGION: Region = { x0: 0.02, y0: 0.02, x1: 0.86, y1: 0.15 };
/** Il codice sta subito sotto l'illustrazione; la descrizione della carta (che non serve) comincia più in basso e va esclusa. */
export const CODE_REGION: Region = { x0: 0.04, y0: 0.57, x1: 1, y1: 0.72 };
/** Ripiego, più larga, solo se la fascia del codice non ha dato nulla. */
export const LOWER_REGION: Region = { x0: 0, y0: 0.5, x1: 1, y1: 0.8 };

const MAX_SHOT_HEIGHT = 1400;
const MAX_CROP_SIDE = 2400;

/** Ordine dei tentativi di preparazione del codice, per ogni tentativo successivo sulla stessa carta. */
const CODE_ORDER: ReadonlyArray<readonly PrepKind[]> = [
  ['bin', 'bin_flip', 'gray'],
  ['bin_flip', 'gray', 'bin'],
  ['gray', 'bin', 'bin_flip'],
];

export interface ReadOptions {
  /** 0 = primo tentativo; ai successivi cambia la preparazione dell'immagine. */
  attempt: number;
  /** Salta la lettura del nome se il codice è già molto sicuro. */
  skipNameWhenSure: boolean;
  /** Conserva i ritagli (per «Mostra lettura»). */
  keepCrops: boolean;
}

export interface ReadDebug {
  attempt: number;
  codeRaw: string;
  nameRaw: string;
  passes: string[];
  ms: number;
  codeCrop?: string;
  nameCrop?: string;
}

export interface CardRead {
  reading: Reading;
  debug: ReadDebug;
}

export function drawShot(video: HTMLVideoElement, g: GuideRect): HTMLCanvasElement {
  const scale = Math.min(1, MAX_SHOT_HEIGHT / g.h);
  const shot = document.createElement('canvas');
  shot.width = Math.max(1, Math.round(g.w * scale));
  shot.height = Math.max(1, Math.round(g.h * scale));
  shot.getContext('2d')?.drawImage(video, g.x, g.y, g.w, g.h, 0, 0, shot.width, shot.height);
  return shot;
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

export async function readCard(video: HTMLVideoElement, g: GuideRect, engine: OcrEngine, opts: ReadOptions): Promise<CardRead> {
  const t0 = performance.now();
  const shot = drawShot(video, g);
  const thumbnail = thumbOf(shot);
  const passes: string[] = [];
  let codeRaw = '';
  let nameRaw = '';
  let code: CodeRead | null = null;
  let codeCrop: string | undefined;
  let nameCrop: string | undefined;

  // ---- 1. codice set
  const codeScale = scaleFor(shot.height, 0.023, 32, 1, 4);
  for (const kind of CODE_ORDER[opts.attempt % CODE_ORDER.length] as readonly PrepKind[]) {
    const crop = cropPrepared(shot, CODE_REGION, codeScale, kind);
    if (opts.keepCrops && !codeCrop) codeCrop = crop.toDataURL('image/png');
    const res = await engine.recognize(crop, 'code');
    passes.push(`codice:${kind}`);
    codeRaw += `${res.text}\n`;
    const found = extractSetCode(res.words);
    if (found && (!code || found.confidence > code.confidence)) code = found;
    if (code && code.confidence >= 0.8) break;
  }
  if (!code) {
    // Ripiego: tutta la metà bassa, testo sparso.
    const crop = cropPrepared(shot, LOWER_REGION, scaleFor(shot.height, 0.023, 28, 1, 3), 'gray');
    const res = await engine.recognize(crop, 'full');
    passes.push('codice:metà-bassa');
    codeRaw += `${res.text}\n`;
    code = extractSetCode(res.words);
  }

  // ---- 2. nome (conferma del codice)
  let nameText = '';
  const sure = code !== null && code.confidence >= 0.93;
  if (!(opts.skipNameWhenSure && sure)) {
    const nameKind: PrepKind = opts.attempt % 2 === 0 ? 'bin' : 'gray';
    const crop = cropPrepared(shot, NAME_REGION, scaleFor(shot.height, 0.055, 36, 0.5, 2), nameKind);
    if (opts.keepCrops) nameCrop = crop.toDataURL('image/png');
    const res = await engine.recognize(crop, 'name');
    passes.push(`nome:${nameKind}`);
    nameRaw = res.text;
    nameText = extractNameText(res.words);
  }

  const reading: Reading = {
    setCodeText: code?.text ?? '',
    setCodeConfidence: code?.confidence ?? 0,
    nameText,
    edition: detectEdition(codeRaw),
    source: 'ocr',
    thumbnail,
    rawText: `${codeRaw}\n${nameRaw}`.trim(),
  };
  return { reading, debug: { attempt: opts.attempt, codeRaw: codeRaw.trim(), nameRaw: nameRaw.trim(), passes, ms: Math.round(performance.now() - t0), codeCrop, nameCrop } };
}
