/**
 * Trova la carta dentro un'inquadratura o una foto: niente guida fissa, nessun bisogno di allinearla.
 * Metodo: il colore dello sfondo si stima dai bordi dell'immagine, ciò che se ne distacca è la carta;
 * si prende la macchia più grande e se ne misura posizione, dimensioni e inclinazione (analisi delle
 * componenti principali). Se la forma non ha le proporzioni di una carta restituisce null e chi chiama
 * ripiega sulla guida fissa. Lavora su immagini piccole (≈ 200 px di lato): costo trascurabile.
 *
 * Limiti noti: carta e sfondo dello stesso colore (carta nera su fondo nero) non si distinguono;
 * la prospettiva non è corretta (inclinazioni leggere vanno bene); si assume la carta dritta
 * (±45°) con il titolo in alto — per le foto caricate chi chiama prova anche le altre rotazioni.
 */
export interface RgbaLike {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** Posizione della carta in frazioni dell'immagine (0..1), così vale a qualunque risoluzione. */
export interface CardQuad {
  cx: number;
  cy: number;
  /** Larghezza e altezza della carta, in frazioni della LARGHEZZA dell'immagine (stessa unità: pixel / larghezza). */
  w: number;
  h: number;
  /** Inclinazione in radianti: positivo = la carta è ruotata in senso orario. */
  angle: number;
  /** 0..1: quanto la forma assomiglia a una carta. */
  score: number;
}

export const CARD_RATIO = 59 / 86;

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length === 0 ? 0 : (v[Math.floor(v.length / 2)] as number);
}

function otsu(hist: number[], total: number): number {
  let sumAll = 0;
  for (let i = 0; i < hist.length; i++) sumAll += i * (hist[i] as number);
  let wB = 0;
  let sumB = 0;
  let best = -1;
  let t = 0;
  for (let i = 0; i < hist.length; i++) {
    wB += hist[i] as number;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += i * (hist[i] as number);
    const between = wB * wF * (sumB / wB - (sumAll - sumB) / wF) ** 2;
    if (between > best) {
      best = between;
      t = i;
    }
  }
  return t;
}

/**
 * Prova due modi di separare la carta dallo sfondo e tiene il migliore:
 * - «colore»: distanza di colore dallo sfondo (va bene su fondi uniformi, anche bianchi);
 * - «tinta»: distanza di tinta a luminosità normalizzata (regge riflessi e ombre su fondi come il legno).
 */
export function findCard(img: RgbaLike): CardQuad | null {
  const a = findWith(img, 'tinta');
  const b = findWith(img, 'colore');
  if (a && b) return a.score >= b.score ? a : b;
  return a ?? b;
}

function findWith(img: RgbaLike, mode: 'colore' | 'tinta'): CardQuad | null {
  const { width: W, height: H, data } = img;
  if (W < 16 || H < 16) return null;
  // sfondo: mediana dei pixel di una cornice sottile lungo i bordi
  const band = Math.max(2, Math.round(Math.min(W, H) * 0.05));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const take = (x: number, y: number): void => {
    const o = (y * W + x) * 4;
    rs.push(data[o] as number);
    gs.push(data[o + 1] as number);
    bs.push(data[o + 2] as number);
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x < band || x >= W - band || y < band || y >= H - band) take(x, y);
    }
  }
  // in modalità «tinta» ogni pixel diventa (r, g) / somma: la luminosità sparisce, restano i colori
  const feat = (o: number): [number, number, number] => {
    const r = data[o] as number;
    const g = data[o + 1] as number;
    const b = data[o + 2] as number;
    if (mode === 'colore') return [r, g, b];
    const sum = r + g + b + 30;
    return [(r / sum) * 255, (g / sum) * 255, 0];
  };
  const fr: number[] = [];
  const fg2: number[] = [];
  const fb: number[] = [];
  for (let k = 0; k < rs.length; k++) {
    // le tre liste del bordo sono già in rs/gs/bs: ricalcolo la caratteristica sullo stesso pixel
    const sum = (rs[k] as number) + (gs[k] as number) + (bs[k] as number) + 30;
    if (mode === 'colore') {
      fr.push(rs[k] as number);
      fg2.push(gs[k] as number);
      fb.push(bs[k] as number);
    } else {
      fr.push(((rs[k] as number) / sum) * 255);
      fg2.push(((gs[k] as number) / sum) * 255);
      fb.push(0);
    }
  }
  const bgR = median(fr);
  const bgG = median(fg2);
  const bgB = median(fb);
  const scale = mode === 'colore' ? 0.75 : 3;

  // distanza dallo sfondo
  const dist = new Uint8Array(W * H);
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < W * H; i++) {
    const f = feat(i * 4);
    const d = Math.min(255, Math.round(Math.hypot(f[0] - bgR, f[1] - bgG, f[2] - bgB) * scale));
    dist[i] = d;
    hist[d] = (hist[d] as number) + 1;
  }
  const t = Math.max(18, otsu(hist, W * H));
  const mask = new Uint8Array(W * H);
  let fg = 0;
  for (let i = 0; i < W * H; i++) {
    if ((dist[i] as number) > t) {
      mask[i] = 1;
      fg++;
    }
  }
  if (fg < W * H * 0.06 || fg > W * H * 0.97) return null;

  // apertura 3×3 (toglie rumore e fili), poi macchia più grande
  const opened = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      let all = 1;
      for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if (!mask[(y + dy) * W + x + dx]) { all = 0; break; }
      opened[y * W + x] = all;
    }
  }
  const labels = new Int32Array(W * H);
  let bestLabel = 0;
  let bestSize = 0;
  let next = 0;
  const stack: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (!opened[i] || labels[i]) continue;
    next++;
    let size = 0;
    stack.push(i);
    labels[i] = next;
    while (stack.length > 0) {
      const p = stack.pop() as number;
      size++;
      const x = p % W;
      const y = (p - x) / W;
      if (x > 0 && opened[p - 1] && !labels[p - 1]) { labels[p - 1] = next; stack.push(p - 1); }
      if (x < W - 1 && opened[p + 1] && !labels[p + 1]) { labels[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && opened[p - W] && !labels[p - W]) { labels[p - W] = next; stack.push(p - W); }
      if (y < H - 1 && opened[p + W] && !labels[p + W]) { labels[p + W] = next; stack.push(p + W); }
    }
    if (size > bestSize) {
      bestSize = size;
      bestLabel = next;
    }
  }
  if (bestSize < W * H * 0.05) return null;

  // riempie i buchi (illustrazioni scure, testo): è «carta» tutto ciò che non si raggiunge dal bordo dell'immagine senza toccare la macchia
  const outside = new Uint8Array(W * H);
  const seeds: number[] = [];
  const seed = (p: number): void => {
    if (labels[p] !== bestLabel && !outside[p]) {
      outside[p] = 1;
      seeds.push(p);
    }
  };
  for (let x = 0; x < W; x++) {
    seed(x);
    seed((H - 1) * W + x);
  }
  for (let y = 0; y < H; y++) {
    seed(y * W);
    seed(y * W + W - 1);
  }
  while (seeds.length > 0) {
    const p = seeds.pop() as number;
    const x = p % W;
    const y = (p - x) / W;
    if (x > 0) seed(p - 1);
    if (x < W - 1) seed(p + 1);
    if (y > 0) seed(p - W);
    if (y < H - 1) seed(p + W);
  }
  const inBlob = (i: number): boolean => !outside[i];

  // componenti principali della macchia
  let n = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < W * H; i++) {
    if (!inBlob(i)) continue;
    n++;
    mx += i % W;
    my += Math.floor(i / W);
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < W * H; i++) {
    if (!inBlob(i)) continue;
    const dx = (i % W) - mx;
    const dy = Math.floor(i / W) - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  // asse maggiore della macchia = altezza della carta, orientato verso il basso
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let ux = Math.cos(theta);
  let uy = Math.sin(theta);
  if (uy < 0 || (uy === 0 && ux < 0)) {
    ux = -ux;
    uy = -uy;
  }
  // inclinazione oraria della carta: il vettore «giù» ruotato in senso orario di `angle` è (−sin, cos)
  const angle = Math.atan2(-ux, uy);
  const vx = uy; // asse della larghezza = (cos angle, sin angle)
  const vy = -ux;
  const pu: number[] = [];
  const pv: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (!inBlob(i)) continue;
    const dx = (i % W) - mx;
    const dy = Math.floor(i / W) - my;
    pu.push(dx * ux + dy * uy);
    pv.push(dx * vx + dy * vy);
  }
  pu.sort((a, b) => a - b);
  pv.sort((a, b) => a - b);
  const q = (arr: number[], f: number): number => arr[Math.min(arr.length - 1, Math.max(0, Math.round(f * (arr.length - 1))))] as number;
  const u0 = q(pu, 0.004);
  const u1 = q(pu, 0.996);
  const v0 = q(pv, 0.004);
  const v1 = q(pv, 0.996);
  const hLen = u1 - u0;
  const wLen = v1 - v0;
  if (hLen <= 0 || wLen <= 0) return null;
  const ratio = wLen / hLen;
  const fillRatio = n / (hLen * wLen);
  // forma da carta: proporzioni giuste e rettangolo pieno
  const ratioScore = Math.max(0, 1 - Math.abs(ratio - CARD_RATIO) / 0.2);
  const fillScore = Math.max(0, Math.min(1, (fillRatio - 0.6) / 0.35));
  const score = ratioScore * 0.6 + fillScore * 0.4;
  if (ratioScore <= 0 || fillRatio < 0.6 || score < 0.5) return null;
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  const cx = mx + cu * ux + cv * vx;
  const cy = my + cu * uy + cv * vy;
  return { cx: cx / W, cy: cy / W, w: wLen / W, h: hLen / W, angle, score };
}

/**
 * Disegna la carta raddrizzata e ritagliata in un canvas di `outH` pixel di altezza.
 * `pad` allarga un po' il ritaglio (frazione), utile perché il bordo nero si confonde con lo sfondo.
 */
export function rectifyCard(source: CanvasImageSource, srcW: number, srcH: number, quad: CardQuad, outH: number, pad = 0.012): HTMLCanvasElement {
  const w = quad.w * (1 + pad * 2) * srcW;
  const h = quad.h * (1 + pad * 2) * srcW;
  const outW = Math.max(1, Math.round((outH * w) / h));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = Math.max(1, Math.round(outH));
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.scale(out.width / w, out.height / h);
  ctx.rotate(-quad.angle);
  ctx.translate(-quad.cx * srcW, -quad.cy * srcW);
  ctx.drawImage(source, 0, 0, srcW, srcH);
  return out;
}
