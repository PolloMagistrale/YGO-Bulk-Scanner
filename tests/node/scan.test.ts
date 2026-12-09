import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCameraSupport, classifyCameraError } from '../../src/scan/camera';
import { detectEdition, extractFromWords, type OcrWord } from '../../src/scan/extract';
import { collectWords } from '../../src/scan/ocr';
import { ScanTracker, type GrayFrame } from '../../src/scan/stability';

const W = 16;
const H = 16;
const flat = (v: number): GrayFrame => ({ width: W, height: H, data: new Uint8Array(W * H).fill(v) });
/** Rumore deterministico piccolo, per simulare il sensore. */
const noisy = (v: number, seed: number): GrayFrame => {
  const f = flat(v);
  for (let i = 0; i < f.data.length; i++) f.data[i] = v + (((i * 7 + seed * 13) % 3) - 1);
  return f;
};

function run(tracker: ScanTracker, frames: GrayFrame[]) {
  return frames.map((f) => tracker.push(f));
}

test('tracker: sfondo vuoto non scatta mai', () => {
  const t = new ScanTracker();
  const out = run(t, Array.from({ length: 40 }, (_, i) => noisy(100, i)));
  assert.ok(out.every((o) => !o.capture && o.state === 'empty'));
});

test('tracker: scatta UNA volta quando la carta si ferma, poi aspetta la rimozione', () => {
  const t = new ScanTracker();
  run(t, Array.from({ length: 5 }, (_, i) => noisy(100, i)));
  // carta in movimento (luminosità che cambia) poi ferma
  const moving = [150, 170, 140, 160].map((v) => flat(v));
  const still = Array.from({ length: 12 }, (_, i) => noisy(160, i));
  const out = run(t, [...moving, ...still]);
  assert.equal(out.filter((o) => o.capture).length, 1, 'una sola acquisizione');
  assert.equal(out.at(-1)?.state, 'await_removal');
  // altri 50 fotogrammi con la carta ancora lì: nessuna seconda acquisizione
  const more = run(t, Array.from({ length: 50 }, (_, i) => noisy(160, i + 99)));
  assert.ok(more.every((o) => !o.capture && o.state === 'await_removal'));
});

test('tracker: dopo la rimozione una nuova carta viene acquisita', () => {
  const t = new ScanTracker();
  run(t, Array.from({ length: 5 }, (_, i) => noisy(100, i)));
  run(t, Array.from({ length: 12 }, (_, i) => noisy(160, i)));
  assert.equal(t.getState(), 'await_removal');
  run(t, Array.from({ length: 10 }, (_, i) => noisy(100, i + 30)));
  assert.equal(t.getState(), 'empty');
  const out = run(t, Array.from({ length: 12 }, (_, i) => noisy(200, i)));
  assert.equal(out.filter((o) => o.capture).length, 1);
});

test('tracker: carta cambiata SENZA passare dal vuoto non fa scattare di nuovo', () => {
  const t = new ScanTracker();
  run(t, Array.from({ length: 5 }, (_, i) => noisy(100, i)));
  run(t, Array.from({ length: 12 }, (_, i) => noisy(160, i)));
  const out = run(t, Array.from({ length: 30 }, (_, i) => noisy(220, i)));
  assert.ok(out.every((o) => !o.capture));
});

test('tracker: oggetto che entra e esce prima di fermarsi non scatta', () => {
  const t = new ScanTracker();
  run(t, Array.from({ length: 5 }, (_, i) => noisy(100, i)));
  const out = run(t, [flat(160), flat(180), flat(150), flat(100), flat(100), flat(100)]);
  assert.ok(out.every((o) => !o.capture));
  assert.equal(t.getState(), 'empty');
});

test('tracker: fotogramma di dimensione diversa ricalibra invece di fallire', () => {
  const t = new ScanTracker();
  run(t, [flat(100), flat(100)]);
  const out = t.push({ width: 8, height: 8, data: new Uint8Array(64).fill(100) });
  assert.equal(out.state, 'empty');
});

const w = (text: string, x0: number, y0: number, confidence = 90): OcrWord => ({
  text, confidence, bbox: { x0, y0, x1: x0 + text.length * 10, y1: y0 + 14 },
});

test('estrazione: codice in basso, nome in alto, edizione', () => {
  const words = [
    w('Blue-Eyes', 20, 10), w('White', 130, 10), w('Dragon', 200, 10),
    w('ATK/3000', 20, 480), w('DEF/2500', 120, 480),
    w('LOB-EN001', 250, 400),
    w('1st', 20, 420), w('Edition', 60, 420),
    w('Questo', 20, 300), w('è', 90, 300), w('testo', 110, 300),
  ];
  const e = extractFromWords(words, 520);
  assert.equal(e.setCodeText, 'LOB-EN001');
  assert.equal(e.nameText, 'Blue-Eyes White Dragon');
  assert.equal(e.edition, 'first');
  assert.ok(e.setCodeConfidence > 0.8);
});

test('estrazione: codice spezzato in due parole e con rumore OCR', () => {
  const e = extractFromWords([w('LOB', 250, 400), w('ENOO1', 290, 402)], 520);
  assert.equal(e.setCodeText, 'LOB-ENOO1'); // la riparazione avviene dopo, contro il catalogo
});

test('estrazione: nessun codice -> stringa vuota e confidenza 0, mai un valore inventato', () => {
  const e = extractFromWords([w('ATK/3000', 20, 480), w('rumore', 100, 300)], 520);
  assert.equal(e.setCodeText, '');
  assert.equal(e.setCodeConfidence, 0);
  const none = extractFromWords([], 520);
  assert.equal(none.setCodeText, '');
  assert.equal(none.nameText, '');
});

test('estrazione: preferisce il codice nella metà bassa e con confidenza maggiore', () => {
  const e = extractFromWords([w('ABC-EN123', 20, 40, 95), w('LOB-EN001', 250, 400, 80)], 520);
  assert.equal(e.setCodeText, 'LOB-EN001');
});

test('estrazione: parole a bassa confidenza non entrano nel nome', () => {
  const e = extractFromWords([w('Drago', 20, 10, 90), w('@#$%', 100, 10, 20)], 520);
  assert.equal(e.nameText, 'Drago');
});

test('edizione: riconosciuta solo se scritta', () => {
  assert.equal(detectEdition('Limited Edition'), 'limited');
  assert.equal(detectEdition('Unlimited'), 'unlimited');
  assert.equal(detectEdition('niente'), null);
});

test('OCR: parole dal formato piatto e dal formato a blocchi', () => {
  const word = { text: 'LOB-EN001', confidence: 91, bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } };
  assert.equal(collectWords({ words: [word, { text: 'x' }] }).length, 1, 'scarta parole malformate');
  assert.equal(collectWords({ blocks: [{ paragraphs: [{ lines: [{ words: [word, word] }] }] }] }).length, 2);
  assert.deepEqual(collectWords({}), []);
});

test('fotocamera: classificazione errori e prerequisiti', () => {
  assert.equal(classifyCameraError({ name: 'NotAllowedError' }).problem, 'permission_denied');
  assert.equal(classifyCameraError({ name: 'NotFoundError' }).problem, 'no_camera');
  assert.equal(classifyCameraError({ name: 'NotReadableError' }).problem, 'in_use');
  assert.equal(classifyCameraError({ name: 'OverconstrainedError' }).problem, 'constraints');
  assert.equal(classifyCameraError(new Error('boh')).problem, 'unknown');
  assert.equal(checkCameraSupport({ isSecureContext: false, mediaDevices: {} })?.problem, 'insecure_context');
  assert.equal(checkCameraSupport({ isSecureContext: true, mediaDevices: undefined })?.problem, 'unsupported');
  assert.equal(checkCameraSupport({ isSecureContext: true, mediaDevices: { getUserMedia() {} } }), null);
});
