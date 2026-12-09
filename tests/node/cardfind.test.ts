import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_RATIO, findCard, type RgbaLike } from '../../src/scan/cardfind';

/** Immagine di prova: sfondo scuro rumoroso con un rettangolo chiaro (la «carta») inclinato di `deg` gradi. */
function scene(W: number, H: number, cx: number, cy: number, ch: number, deg: number, opts: { ratio?: number; card?: [number, number, number]; bg?: [number, number, number] } = {}): RgbaLike {
  const data = new Uint8ClampedArray(W * H * 4);
  const cw = ch * (opts.ratio ?? CARD_RATIO);
  const a = (deg * Math.PI) / 180;
  const card = opts.card ?? [220, 180, 90];
  const bg = opts.bg ?? [60, 55, 50];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const u = dx * Math.sin(a) + dy * Math.cos(a); // lungo l'altezza della carta
      const v = dx * Math.cos(a) - dy * Math.sin(a);
      const inside = Math.abs(u) <= ch / 2 && Math.abs(v) <= cw / 2;
      const noise = ((x * 7 + y * 13) % 9) - 4;
      const c = inside ? card : bg;
      const o = (y * W + x) * 4;
      data[o] = c[0] + noise;
      data[o + 1] = c[1] + noise;
      data[o + 2] = c[2] + noise;
      data[o + 3] = 255;
    }
  }
  return { data, width: W, height: H };
}

test('cardfind: trova una carta dritta al centro', () => {
  const q = findCard(scene(240, 135, 120, 68, 110, 0));
  assert.ok(q);
  assert.ok(Math.abs(q.cx - 0.5) < 0.02 && Math.abs(q.cy - 68 / 240) < 0.02);
  assert.ok(Math.abs(q.h - 110 / 240) < 0.03, `altezza ${q.h}`);
  assert.ok(Math.abs(q.w / q.h - CARD_RATIO) < 0.05);
  assert.ok(Math.abs(q.angle) < 0.05);
});

test('cardfind: trova la carta fuori centro e inclinata, con il verso dell\'angolo giusto (positivo = oraria; la scena di prova ruota in senso antiorario)', () => {
  for (const deg of [-8, -3, 4, 10]) {
    const q = findCard(scene(240, 135, 80, 60, 100, deg));
    assert.ok(q, `inclinazione ${deg}°`);
    assert.ok(Math.abs(q.cx - 80 / 240) < 0.03, `x per ${deg}°`);
    assert.ok(Math.abs(q.angle + (deg * Math.PI) / 180) < 0.06, `angolo per ${deg}°: ${q.angle}`);
    assert.ok(Math.abs(q.h - 100 / 240) < 0.04, `altezza per ${deg}°: ${q.h}`);
  }
});

test('cardfind: una macchia quadrata non è una carta (una orizzontale sì: è una carta girata di lato)', () => {
  assert.equal(findCard(scene(240, 135, 120, 68, 100, 0, { ratio: 1.0 })), null);
});

test('cardfind: inquadratura vuota o uniforme → null', () => {
  assert.equal(findCard(scene(240, 135, 120, 68, 1, 0)), null);
  const flat = { data: new Uint8ClampedArray(240 * 135 * 4).fill(90), width: 240, height: 135 };
  assert.equal(findCard(flat), null);
});

test('cardfind: carta molto piccola o troppo grande per l\'inquadratura', () => {
  assert.equal(findCard(scene(240, 135, 120, 68, 14, 0)), null, 'minuscola');
  const q = findCard(scene(240, 135, 120, 68, 130, 0));
  assert.ok(q === null || q.h > 0.4, 'quasi a tutto schermo: o non trovata o grande');
});

test('cardfind: regge un fondo di legno con riflesso e ombra e una carta con illustrazione scura (caso reale)', () => {
  const W = 240;
  const H = 320;
  const data = new Uint8ClampedArray(W * H * 4);
  const ch = 190;
  const cw = ch * CARD_RATIO;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const inside = Math.abs(x - 120) <= cw / 2 && Math.abs(y - 150) <= ch / 2;
      let c: [number, number, number];
      if (inside) {
        const u = (x - (120 - cw / 2)) / cw;
        const v = (y - (150 - ch / 2)) / ch;
        const art = u > 0.12 && u < 0.88 && v > 0.2 && v < 0.65;
        c = art ? [30, 40, 70] : [190, 60, 150];
      } else {
        // stessa tinta, luminosità molto diversa: riflesso in alto, ombra in basso
        const light = y < 70 ? 1.45 : y > 270 ? 0.35 : 1;
        c = [Math.min(255, 150 * light), Math.min(255, 106 * light), Math.min(255, 75 * light)];
      }
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
    }
  }
  const q = findCard({ data, width: W, height: H });
  assert.ok(q, 'carta non trovata');
  assert.ok(Math.abs(q.cx - 0.5) < 0.03 && Math.abs(q.h - ch / W) < 0.05, `cx ${q.cx} h ${q.h}`);
});
