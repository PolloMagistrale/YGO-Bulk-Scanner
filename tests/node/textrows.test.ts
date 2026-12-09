import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesFromPieces, rowsFromLines } from '../../src/import/textRows';

test('testo: pezzi sulla stessa quota formano una riga, dall\'alto in basso', () => {
  const lines = linesFromPieces([
    { text: 'LOB-EN001', x: 120, y: 700, h: 10 }, { text: '3x', x: 40, y: 701, h: 10 }, { text: 'Blue-Eyes White Dragon', x: 220, y: 700, h: 10 },
    { text: 'Elenco', x: 40, y: 760, h: 14 }, { text: '1', x: 40, y: 680, h: 10 }, { text: 'SDY-EN034', x: 90, y: 680, h: 10 },
  ]);
  assert.deepEqual(lines, ['Elenco', '3x LOB-EN001 Blue-Eyes White Dragon', '1 SDY-EN034']);
});

test('testo: quantità, codice, nome e rarità si separano; senza codice non è una carta', () => {
  const rows = rowsFromLines([
    'Quantità Carta Codice Rarità',
    '3x LOB-EN001 Blue-Eyes White Dragon Ultra Rare',
    '2 SDY-EN034 Mystical Space Typhoon',
    'MACR-EN036 Ash Blossom & Joyous Spring x4 Secret Rare',
    'Totale 9 carte',
    'MRD-098 Mirror Force',
  ]);
  assert.equal(rows.length, 4);
  assert.deepEqual([rows[0]?.raw.quantity, rows[0]?.raw.setCode, rows[0]?.raw.name, rows[0]?.raw.rarity], ['3', 'LOB-EN001', 'Blue-Eyes White Dragon', 'Ultra Rare']);
  assert.deepEqual([rows[1]?.raw.quantity, rows[1]?.raw.name, rows[1]?.raw.rarity], ['2', 'Mystical Space Typhoon', '']);
  assert.deepEqual([rows[2]?.raw.quantity, rows[2]?.raw.name, rows[2]?.raw.rarity], ['4', 'Ash Blossom & Joyous Spring', 'Secret Rare']);
  assert.equal(rows[3]?.raw.setCode, 'MRD-098');
  assert.equal(rows[3]?.line, 7);
});

test('testo: un nome che è solo un\'etichetta non viene preso per un nome', () => {
  const [r] = rowsFromLines(['Codice LOB-EN001']);
  assert.equal(r?.raw.name, '');
});
