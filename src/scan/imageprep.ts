/**
 * Preparazione delle immagini per l'OCR: scala di grigi, contrasto, binarizzazione con
 * soglia di Otsu e polarità automatica (il testo diventa sempre scuro su sfondo chiaro,
 * qualunque sia il colore della cornice della carta). Solo funzioni pure su array, così si
 * provano senza browser.
 */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export function toGray(img: Rgba): Uint8Array {
  const n = img.width * img.height;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    out[i] = ((img.data[o] as number) * 77 + (img.data[o + 1] as number) * 150 + (img.data[o + 2] as number) * 29) >> 8;
  }
  return out;
}

/** Porta i toni tra il percentile `low` e `high` sull'intero intervallo 0..255. */
export function stretchContrast(gray: Uint8Array, low = 0.02, high = 0.98): Uint8Array {
  const hist = new Uint32Array(256);
  for (const v of gray) hist[v] = (hist[v] as number) + 1;
  const total = gray.length;
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v] as number;
    if (acc > total * low) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v] as number;
    if (acc > total * (1 - high)) {
      hi = v;
      break;
    }
  }
  if (hi - lo < 8) return Uint8Array.from(gray); // immagine piatta: niente da stirare
  const out = new Uint8Array(gray.length);
  const scale = 255 / (hi - lo);
  for (let i = 0; i < gray.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(((gray[i] as number) - lo) * scale)));
  return out;
}

/** Soglia di Otsu: massimizza la varianza tra i due gruppi di toni. */
export function otsuThreshold(gray: Uint8Array): number {
  const hist = new Float64Array(256);
  for (const v of gray) hist[v] = (hist[v] as number) + 1;
  const total = gray.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * (hist[v] as number);
  let wB = 0;
  let sumB = 0;
  let best = -1;
  let threshold = 127;
  for (let v = 0; v < 256; v++) {
    wB += hist[v] as number;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += v * (hist[v] as number);
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = v;
    }
  }
  return threshold;
}

export interface BinarizeResult {
  data: Uint8Array;
  /** Quota di pixel neri nel risultato, 0..1 (utile per capire se l'immagine ha testo). */
  inkRatio: number;
}

/**
 * Binarizza con Otsu. Il gruppo meno numeroso (il testo, di solito) diventa NERO.
 * `flip` inverte la scelta, per riprovare quando la prima lettura non trova nulla.
 */
export function binarize(gray: Uint8Array, flip = false): BinarizeResult {
  const t = otsuThreshold(gray);
  let dark = 0;
  for (const v of gray) if (v <= t) dark++;
  const textIsDark = dark <= gray.length - dark; // il gruppo scuro è la minoranza
  const darkAsInk = flip ? !textIsDark : textIsDark;
  const out = new Uint8Array(gray.length);
  let ink = 0;
  for (let i = 0; i < gray.length; i++) {
    const isDark = (gray[i] as number) <= t;
    const black = darkAsInk ? isDark : !isDark;
    out[i] = black ? 0 : 255;
    if (black) ink++;
  }
  return { data: out, inkRatio: gray.length === 0 ? 0 : ink / gray.length };
}

export function grayToRgba(gray: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i] as number;
    const o = i * 4;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return out;
}

/**
 * Binarizzazione adattiva (Bradley): ogni pixel si confronta con la media della sua zona, non con
 * un'unica soglia per tutta l'immagine. Regge le carte colorate (trappola viola, link blu), i bordi
 * neri e le caselle chiare che falsano Otsu. Il testo diventa NERO su bianco.
 * `lightInk` = testo chiaro su fondo scuro (carte Xyz, bordi neri).
 */
export function adaptiveBinarize(gray: Uint8Array, width: number, height: number, lightInk = false): BinarizeResult {
  const out = new Uint8Array(gray.length).fill(255);
  if (width === 0 || height === 0) return { data: out, inkRatio: 0 };
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x] as number;
      integral[(y + 1) * stride + x + 1] = (integral[y * stride + x + 1] as number) + row;
    }
  }
  const r = Math.max(12, Math.min(70, Math.round(height * 0.3)));
  let ink = 0;
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      const sum = (integral[y1 * stride + x1] as number) - (integral[y0 * stride + x1] as number) - (integral[y1 * stride + x0] as number) + (integral[y0 * stride + x0] as number);
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const margin = Math.max(18, mean * 0.14);
      const v = gray[y * width + x] as number;
      const isInk = lightInk ? v > mean + margin : v < mean - margin;
      if (isInk) {
        out[y * width + x] = 0;
        ink++;
      }
    }
  }
  return { data: out, inkRatio: ink / gray.length };
}

export type PrepKind = 'bin' | 'bin_flip' | 'gray' | 'adapt' | 'adapt_flip';

/** Dall'immagine RGBA alla versione pronta per l'OCR. */
export function prepareForOcr(img: Rgba, kind: PrepKind): Rgba {
  const stretched = stretchContrast(toGray(img));
  const gray =
    kind === 'gray'
      ? stretched
      : kind === 'adapt' || kind === 'adapt_flip'
        ? adaptiveBinarize(stretched, img.width, img.height, kind === 'adapt_flip').data
        : binarize(stretched, kind === 'bin_flip').data;
  return { width: img.width, height: img.height, data: grayToRgba(gray, img.width, img.height) };
}

/** Luminosità media 0..255 di una scala di grigi. */
export function meanLuma(gray: Uint8Array | Uint8ClampedArray): number {
  if (gray.length === 0) return 0;
  let t = 0;
  for (const v of gray) t += v;
  return t / gray.length;
}

/** Scala consigliata per portare un testo alto `fraction` dell'altezza della carta a circa `targetPx`. */
export function scaleFor(cardHeightPx: number, fraction: number, targetPx: number, min: number, max: number): number {
  const current = cardHeightPx * fraction;
  if (current <= 0) return 1;
  return Math.max(min, Math.min(max, targetPx / current));
}
