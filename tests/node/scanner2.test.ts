import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Repo } from '../../src/storage/repo';
import { binarize, meanLuma, otsuThreshold, scaleFor, stretchContrast, toGray } from '../../src/scan/imageprep';
import { extractNameText, extractSetCode, extractSetCodes, insertMissingDash, type OcrWord } from '../../src/scan/extract';
import { commitReading, identifyReading, printKeyOf } from '../../src/scan/pipeline';
import { DEFAULT_SCAN_PREFS, SCAN_PREFS_KEY, attemptsFor, loadScanPrefs, normalizePrefs, saveScanPrefs } from '../../src/scan/prefs';
import { ScanTracker, meanAbsDiffNormalized, type GrayFrame } from '../../src/scan/stability';
import { makeCatalog } from './fixtures';

const W = 16;
const H = 16;
/** Immagine con struttura spaziale (come una carta vera): seed diversi → disegni diversi. */
const textured = (seed: number, offset = 0): GrayFrame => {
  const data = new Uint8Array(W * H);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, Math.max(0, ((i * (seed * 7 + 3)) % 180) + 30 + offset + (((i * 5 + seed) % 3) - 1)));
  return { width: W, height: H, data };
};
const table = (i: number): GrayFrame => {
  const data = new Uint8Array(W * H).fill(60);
  for (let k = 0; k < data.length; k++) data[k] = 60 + (((k * 7 + i * 13) % 3) - 1);
  return { width: W, height: H, data };
};
const run = (t: ScanTracker, frames: GrayFrame[]) => frames.map((f) => t.push(f));
const stack = () => new ScanTracker({ mode: 'stack', stableFrames: 4, emptyFrames: 6 });

test('pila: la carta letta può restare, una seconda messa sopra viene letta', () => {
  const t = stack();
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  const first = run(t, [...[1, 2, 3].map((s) => textured(10 + s)), ...Array.from({ length: 12 }, () => textured(1))]);
  assert.equal(first.filter((o) => o.capture).length, 1, 'una lettura');
  assert.equal(t.getState(), 'held');
  const idle = run(t, Array.from({ length: 60 }, () => textured(1)));
  assert.ok(idle.every((o) => !o.capture), 'la stessa carta ferma non si rilegge mai');
  const second = run(t, [textured(5), textured(6), ...Array.from({ length: 12 }, () => textured(2))]);
  assert.equal(second.filter((o) => o.capture).length, 1, 'altra carta sopra: nuova lettura');
  assert.equal(t.getState(), 'held');
});

test('pila: una mano che passa sopra la carta non fa rileggere', () => {
  const t = stack();
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  run(t, [textured(11), ...Array.from({ length: 12 }, () => textured(1))]);
  const hand = run(t, [textured(7), textured(8), textured(9), ...Array.from({ length: 12 }, () => textured(1))]);
  assert.ok(hand.every((o) => !o.capture));
  assert.equal(t.getState(), 'held');
});

test('pila: tolta e rimessa la stessa carta, viene letta di nuovo', () => {
  const t = stack();
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  run(t, [textured(11), ...Array.from({ length: 12 }, () => textured(1))]);
  run(t, Array.from({ length: 10 }, (_, i) => table(i + 20)));
  assert.equal(t.getState(), 'empty');
  const again = run(t, [textured(12), ...Array.from({ length: 12 }, () => textured(1))]);
  assert.equal(again.filter((o) => o.capture).length, 1);
});

test('pila: cambio di luce (torcia) non è una carta nuova', () => {
  const t = stack();
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  run(t, [textured(11), ...Array.from({ length: 12 }, () => textured(1))]);
  t.rebaseline();
  const bright = run(t, Array.from({ length: 30 }, () => textured(1, 40)));
  assert.ok(bright.every((o) => !o.capture), 'nessuna rilettura per la sola luce');
  assert.equal(t.getState(), 'held');
  assert.ok(meanAbsDiffNormalized(textured(1), textured(1, 40)) < 2, 'la differenza normalizzata ignora la luce');
  assert.ok(meanAbsDiffNormalized(textured(1), textured(2)) > 9, 'ma vede un disegno diverso');
});

test('modalità singola invariata: serve togliere la carta', () => {
  const t = new ScanTracker();
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  run(t, [textured(11), ...Array.from({ length: 12 }, () => textured(1))]);
  assert.equal(t.getState(), 'await_removal');
});

test('immagini: contrasto, soglia e polarità automatica del testo', () => {
  const w = 20;
  const h = 10;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = 100 + (i % 7); // poco contrasto
    rgba.set([v, v, v, 255], i * 4);
  }
  const gray = toGray({ width: w, height: h, data: rgba });
  assert.equal(gray.length, w * h);
  const st = stretchContrast(Uint8Array.from([100, 110, 120, 130, 140, 150, 160, 170, 180, 190]), 0, 1);
  assert.equal(Math.min(...st), 0);
  assert.equal(Math.max(...st), 255);

  // testo scuro (10%) su fondo chiaro
  const darkOnLight = Uint8Array.from({ length: 100 }, (_, i) => (i < 10 ? 20 : 230));
  const a = binarize(darkOnLight);
  assert.equal(a.inkRatio, 0.1);
  assert.equal(a.data[0], 0);
  assert.equal(a.data[99], 255);
  // testo chiaro (10%) su fondo scuro: dopo la binarizzazione il testo è comunque NERO
  const lightOnDark = Uint8Array.from({ length: 100 }, (_, i) => (i < 10 ? 230 : 20));
  const b = binarize(lightOnDark);
  assert.equal(b.inkRatio, 0.1);
  assert.equal(b.data[0], 0);
  // flip: scelta opposta
  assert.equal(binarize(darkOnLight, true).inkRatio, 0.9);
  const t = otsuThreshold(darkOnLight);
  assert.ok(t >= 20 && t < 230);
  assert.equal(meanLuma(Uint8Array.from([0, 100, 200])), 100);
  assert.equal(scaleFor(1000, 0.02, 30, 1, 4), 1.5);
  assert.equal(scaleFor(100, 0.02, 30, 1, 4), 4);
  assert.equal(scaleFor(0, 0.02, 30, 1, 4), 1);
});

const word = (text: string, confidence = 95, x = 0, y = 0): OcrWord => ({ text, confidence, bbox: { x0: x, y0: y, x1: x + 40, y1: y + 20 } });

test('codice: trattino perso e fasce senza codice', () => {
  assert.equal(insertMissingDash('LOBEN001'), 'LOB-EN001');
  assert.equal(insertMissingDash('RA01EN001'), 'RA01-EN001');
  assert.equal(insertMissingDash('LOB-EN001'), null);
  assert.equal(insertMissingDash('HELLO'), null);

  assert.deepEqual(extractSetCode([word('LOB-EN001', 93)]), { text: 'LOB-EN001', confidence: 0.93 });
  const joined = extractSetCode([word('LOB', 90, 0), word('EN001', 94, 50)]);
  assert.equal(joined?.text, 'LOB-EN001');
  const dashless = extractSetCode([word('LOBEN001', 99)]);
  assert.equal(dashless?.text, 'LOB-EN001');
  assert.ok((dashless?.confidence ?? 1) <= 0.8, 'un trattino ricostruito non vale come lettura piena');
  assert.equal(extractSetCode([word('1ST', 90, 0), word('EDITION', 90, 50)]), null);
  assert.equal(extractSetCode([]), null);
});

test('nome: ripulito e senza parole incerte', () => {
  assert.equal(extractNameText([word('Dark', 90, 0), word('Magician', 88, 50), word('@#', 90, 100), word('xq', 10, 150)]), 'Dark Magician');
});

test('copie ripetute: la stessa stampa dell\'ultima aggiunta non viene aggiunta ma richiesta', async () => {
  const catalog = makeCatalog();
  const added: unknown[] = [];
  const repo = { addItem: async (input: unknown) => { added.push(input); return []; } } as unknown as Repo;
  const reading = { setCodeText: 'TST-EN002', setCodeConfidence: 0.97, nameText: 'Test Mage', edition: null, source: 'ocr' as const };
  const ident = await identifyReading(reading, catalog);
  const base = { repo, catalog, defaultCondition: 'NM' as const, locationId: null };

  const first = await commitReading(reading, ident, { ...base, lastKey: null });
  assert.equal(first.kind, 'added');
  assert.equal(added.length, 1);
  const key = first.kind === 'added' ? first.key : '';
  assert.equal(key, printKeyOf({ setCode: 'TST-EN002', rarity: 'Common', language: 'en' }));

  const again = await commitReading(reading, ident, { ...base, lastKey: key });
  assert.equal(again.kind, 'duplicate');
  assert.equal(added.length, 1, 'nulla è stato salvato in attesa della risposta');
  if (again.kind === 'duplicate') assert.equal(again.input.cardName, 'Test Mage');

  const other = await commitReading(reading, ident, { ...base, lastKey: 'altra-chiave' });
  assert.equal(other.kind, 'added');
});

test('rarità incerta: serve una scelta, nulla viene salvato', async () => {
  const catalog = makeCatalog();
  const added: unknown[] = [];
  const repo = { addItem: async (input: unknown) => { added.push(input); return []; } } as unknown as Repo;
  const reading = { setCodeText: 'TST-EN001', setCodeConfidence: 0.97, nameText: 'Test Dragon', edition: null, source: 'ocr' as const };
  const out = await commitReading(reading, await identifyReading(reading, catalog), { repo, catalog, defaultCondition: 'NM', locationId: null, lastKey: null });
  assert.equal(out.kind, 'confirm');
  assert.equal(added.length, 0);
  if (out.kind === 'confirm') {
    assert.equal(out.identified.needsLanguageChoice, false);
    assert.deepEqual(out.identified.rarity.options, ['Secret Rare', 'Ultra Rare']);
  }
});

test('impostazioni scanner: valori sporchi, archivio rotto, precisione', () => {
  assert.deepEqual(normalizePrefs(null), DEFAULT_SCAN_PREFS);
  assert.deepEqual(normalizePrefs({ autoTorch: 'sì', mode: 'turbo', showReading: 1 }), DEFAULT_SCAN_PREFS);
  assert.deepEqual(normalizePrefs({ autoTorch: false, mode: 'max', showReading: true }), { autoTorch: false, mode: 'max', showReading: true });
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(saveScanPrefs({ autoTorch: false, mode: 'fast', showReading: true }, store), true);
  assert.equal(loadScanPrefs(store).mode, 'fast');
  mem.set(SCAN_PREFS_KEY, '{non json');
  assert.deepEqual(loadScanPrefs(store), DEFAULT_SCAN_PREFS);
  const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
  assert.deepEqual(loadScanPrefs(broken), DEFAULT_SCAN_PREFS);
  assert.equal(saveScanPrefs(DEFAULT_SCAN_PREFS, broken), false);
  assert.deepEqual(attemptsFor('max'), { max: 3, needAgreement: true, skipNameWhenSure: false });
  assert.equal(attemptsFor('fast').max, 1);
  assert.equal(attemptsFor('balanced').needAgreement, false);
});

test('pila: una copia fatta scivolare (immagine quasi uguale) conta come nuova carta', () => {
  const t = new ScanTracker({ mode: 'stack', stableFrames: 4, emptyFrames: 6, captureOnSlide: true });
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  const first = run(t, [textured(11), textured(12), ...Array.from({ length: 12 }, () => textured(1))]);
  assert.equal(first.filter((o) => o.capture).length, 1);
  const idle = run(t, Array.from({ length: 40 }, () => textured(1)));
  assert.ok(idle.every((o) => !o.capture), 'ferma: nessuna rilettura');
  const slide = run(t, [textured(7), textured(8), textured(9), ...Array.from({ length: 12 }, () => textured(1))]);
  assert.equal(slide.filter((o) => o.capture).length, 1, 'scivolamento + stessa immagine = una nuova acquisizione');
});

test('pila: piccola deriva di luce o fuoco non genera letture', () => {
  const t = new ScanTracker({ mode: 'stack', stableFrames: 4, emptyFrames: 6, captureOnSlide: true });
  run(t, Array.from({ length: 5 }, (_, i) => table(i)));
  run(t, [textured(11), textured(12), ...Array.from({ length: 12 }, () => textured(1))]);
  const drift = run(t, Array.from({ length: 80 }, (_, i) => textured(1, Math.round(i / 6))));
  assert.ok(drift.every((o) => !o.capture));
});

test('extract: un segno attaccato davanti («SLEDE-ENO76») non nasconde il codice vero', () => {
  const word = (text: string) => ({ text, confidence: 80, bbox: { x0: 0, y0: 0, x1: 100, y1: 20 } });
  const codes = extractSetCodes([word('-SLEDE-ENO76')]).map((c) => c.text);
  assert.ok(codes.some((c) => c === 'LEDE-ENO76' || c === 'LEDE-EN076'), codes.join(','));
});
