import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectDelimiter, mapColumns, parseCsv, readCsvTable, reviewRowsToCsv, verifyRows, parseQuantity, parseCondition } from '../../src/import/csv';
import type { LocationNode } from '../../src/domain/model';
import { makeCatalog } from './fixtures';

const catalog = makeCatalog();
const locations = [{ id: 'L1', name: 'Raccoglitore 1', parentId: null }] as unknown as LocationNode[];
const ctx = { catalog, defaultCondition: 'NM' as const, defaultLocationId: null, locations };
const verify = async (csv: string) => {
  const t = readCsvTable(csv);
  assert.ok(t.ok, t.ok ? '' : t.error);
  return verifyRows(t.ok ? t.rows : [], ctx);
};

test('csv: separatore, virgolette, BOM e righe vuote', () => {
  assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(detectDelimiter('a\tb\tc'), '\t');
  assert.equal(detectDelimiter('"a;b",c'), ',');
  const rows = parseCsv('﻿carta,note\r\n"Test ""Dragon""","riga1\nriga2"\r\n\r\nx,y');
  assert.deepEqual(rows, [['carta', 'note'], ['Test "Dragon"', 'riga1\nriga2'], ['x', 'y']]);
});

test('csv: riconosce intestazioni italiane e inglesi e ignora le altre', () => {
  const m = mapColumns(['Quantità', 'Card Name', 'Set Code', 'Rarity', 'Prezzo', 'Condizione']);
  assert.deepEqual(m.index, { quantity: 0, name: 1, setCode: 2, rarity: 3, condition: 5 });
  assert.deepEqual(m.ignored, ['Prezzo']);
  const bad = readCsvTable('prezzo,colore\n1,2');
  assert.equal(bad.ok, false);
});

test('csv: riga corretta diventa una voce, con valori letti dal catalogo', async () => {
  const [r] = await verify('quantita;carta;codice_set\n2;Test Mage;TST-EN002');
  assert.equal(r?.status, 'ok');
  assert.equal(r?.input?.quantity, 2);
  assert.equal(r?.input?.language, 'en');
  assert.equal(r?.input?.cardName, 'Test Mage');
  assert.equal(r?.input?.condition, 'NM');
});

test('csv: la rarità mancante o sbagliata NON viene indovinata', async () => {
  const res = await verify('carta,codice_set,rarita\nTest Dragon,TST-EN001,\nTest Dragon,TST-EN001,Common\nTest Dragon,TST-EN001,UR\nTest Dragon,TST-EN001,secret rare');
  assert.equal(res[0]?.status, 'review');
  assert.match(res[0]?.issues.join(' ') ?? '', /manca la rarità.*Secret Rare.*Ultra Rare|manca la rarità/);
  assert.equal(res[1]?.status, 'review');
  assert.match(res[1]?.issues.join(' ') ?? '', /Common.*non esiste/);
  assert.equal(res[2]?.input?.rarity, 'Ultra Rare', 'anche con la sigla del catalogo');
  assert.equal(res[3]?.input?.rarity, 'Secret Rare', 'maiuscole indifferenti');
});

test('csv: codice sconosciuto, nome incoerente, codice mancante, posizione e condizione sbagliate', async () => {
  const res = await verify([
    'carta,codice_set,condizione,posizione',
    'Test Mage,ZZZ-EN999,,',
    'Twin Alpha,TST-EN002,,',
    'Test Mage,,,',
    'Test Mage,TST-EN002,XX,',
    'Test Mage,TST-EN002,,Scatola che non c\'è',
    'Test Mage,TST-EN002,Near Mint,Raccoglitore 1',
  ].join('\n'));
  assert.deepEqual(res.map((r) => r.status), ['review', 'review', 'review', 'review', 'review', 'ok']);
  assert.match(res[0]?.issues[0] ?? '', /non è nel catalogo/);
  assert.match(res[1]?.issues[0] ?? '', /non corrisponde/);
  assert.match(res[2]?.issues[0] ?? '', /manca il codice set/);
  assert.match(res[3]?.issues[0] ?? '', /condizione/);
  assert.match(res[4]?.issues[0] ?? '', /posizione/);
  assert.equal(res[5]?.input?.locationId, 'L1');
});

test('csv: codice senza lingua richiede la lingua, che si accetta in italiano o come sigla', async () => {
  const res = await verify('carta,codice_set,lingua\nTest Mage,OLD-005,\nTest Mage,OLD-005,Italiano\nTest Mage,OLD-005,klingon');
  assert.equal(res[0]?.status, 'review');
  assert.equal(res[1]?.input?.language, 'it');
  assert.equal(res[2]?.status, 'review');
});

test('csv: quantità e condizioni', () => {
  assert.equal(parseQuantity(''), 1);
  assert.equal(parseQuantity('3x'), 3);
  assert.equal(parseQuantity('x3'), 3);
  assert.equal(typeof parseQuantity('-1'), 'string');
  assert.equal(typeof parseQuantity('0'), 'string');
  assert.equal(parseCondition('near mint', 'M'), 'NM');
  assert.equal(parseCondition('lp', 'M'), 'LP');
  assert.equal(parseCondition('', 'EX'), 'EX');
});

test('csv: stampa ripetuta segnalata; CSV dei problemi con colonna «problema» e protezione formule', async () => {
  const res = await verify('carta,codice_set\nTest Mage,TST-EN002\nTest Mage,TST-EN002\n=cmd,ZZZ-EN1');
  assert.match(res[1]?.warnings.join(' ') ?? '', /riga 2/);
  const csv = reviewRowsToCsv(res);
  assert.match(csv, /problema/);
  assert.match(csv, /'=cmd/);
  assert.equal(csv.split('\r\n').length, 3, 'intestazione + 1 riga da correggere + riga finale vuota');
});

test('csv: round-trip con l\'export dell\'app', async () => {
  const res = await verify('quantita,carta,codice_set,set,rarita,lingua,edizione,condizione,posizione,note\n3,Test Dragon,TST-EN001,Test Set,Ultra Rare,Inglese,1st Edition,NM,,"nota, con virgola"');
  assert.equal(res[0]?.status, 'ok', res[0]?.issues.join(';'));
  assert.equal(res[0]?.input?.edition, 'first');
  assert.equal(res[0]?.input?.notes, 'nota, con virgola');
  assert.equal(res[0]?.input?.quantity, 3);
});
