import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCardinfo } from '../../src/catalog/parse';
import { computeStats, inventoryToCardmarketWants, inventoryToCsv, makeBackup, validateBackup } from '../../src/export/exporters';
import type { InventoryItem, LocationNode } from '../../src/domain/model';
import type { DataSnapshot } from '../../src/storage/repo';

// Forma ricavata dalla risposta reale di cardinfo.php (verificata su "7 Colored Fish"); dati di esempio inventati.
const EN = {
  data: [
    {
      id: 100, name: 'Sample Fish',
      card_sets: [
        { set_name: 'Metal Raiders', set_code: 'MRD-098', set_rarity: 'Common', set_rarity_code: '(C)', set_price: '1.85' },
        { set_name: 'Gold Series', set_code: 'GLD1-EN001', set_rarity: 'Gold Rare', set_rarity_code: '(GR)', set_price: '0' },
        { set_name: 'Strano', set_code: '???', set_rarity: 'Common' },
        { set_name: 'Senza rarità', set_code: 'ABC-EN001' },
      ],
      card_images: [{ id: 100 }, { id: 101 }],
    },
    { name: 'Senza id' },
    { id: 200, name: 'Altra', card_images: [{ id: 200 }] },
  ],
};
const IT = { data: [{ id: 100, name: 'Pesce di Prova' }, { id: 999, name: 'Orfana' }] };

test('parseCardinfo: carte, stampe, nomi tradotti e scarti dichiarati', () => {
  const r = parseCardinfo(EN, { it: IT });
  assert.equal(r.cards.length, 2);
  const fish = r.cards.find((c) => c.id === 100);
  assert.deepEqual(fish?.names, { en: 'Sample Fish', it: 'Pesce di Prova' });
  assert.equal(fish?.artworkCount, 2);
  assert.equal(r.prints.length, 2);
  assert.deepEqual(r.prints.map((p) => p.key).sort(), ['GLD1-001', 'MRD-098']);
  assert.equal(r.prints.find((p) => p.key === 'MRD-098')?.rarityCode, '(C)');
  assert.equal(r.skipped.length, 3, 'id mancante, codice non interpretabile, rarità mancante');
});

test('parseCardinfo: forma errata -> errore chiaro, non catalogo vuoto', () => {
  assert.throws(() => parseCardinfo({ error: 'x' }), /manca l'array "data"/);
  assert.throws(() => parseCardinfo(null), /cardinfo/);
});

const item = (over: Partial<InventoryItem>): InventoryItem => ({
  id: 'a', cardId: 1, cardName: 'Test Dragon', setCode: 'TST-EN001', setName: 'Test Set', rarity: 'Ultra Rare',
  rarityCode: '(UR)', language: 'it', edition: 'first', condition: 'NM', quantity: 1, locationId: null, notes: '',
  createdAt: 0, updatedAt: 0, ...over,
});
const locs: LocationNode[] = [
  { id: 'l1', name: 'Scatola 1', parentId: null, createdAt: 0, updatedAt: 0 },
  { id: 'l2', name: 'Pagina 3', parentId: 'l1', createdAt: 0, updatedAt: 0 },
];

test('CSV: intestazione, BOM, escape, posizione gerarchica e protezione formule', () => {
  const csv = inventoryToCsv([item({ cardName: 'Dragon, "King"', locationId: 'l2', notes: '=HYPERLINK("x")' })], locs);
  const lines = csv.replace('﻿', '').trim().split('\r\n');
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(lines[0], 'quantita,carta,codice_set,set,rarita,lingua,edizione,condizione,posizione,note');
  assert.ok(lines[1]?.includes('"Dragon, ""King"""'));
  assert.ok(lines[1]?.includes('Scatola 1 / Pagina 3'));
  assert.ok(lines[1]?.includes(`"'=HYPERLINK(""x"")"`), 'la formula è neutralizzata');
});

test('Wants Cardmarket: somma per carta+espansione, formato "Nx Nome (Set)"', () => {
  const text = inventoryToCardmarketWants([
    item({ id: '1', quantity: 2 }),
    item({ id: '2', quantity: 1, condition: 'PL' }),
    item({ id: '3', cardName: 'Alpha', setName: '', quantity: 1 }),
  ]);
  assert.equal(text, '1x Alpha\n3x Test Dragon (Test Set)');
});

test('statistiche', () => {
  const s = computeStats([item({ quantity: 3 }), item({ id: 'b', cardId: 2, condition: 'PL', language: 'en', rarity: 'Common', quantity: 2, locationId: 'l1' })]);
  assert.equal(s.totalCopies, 5);
  assert.equal(s.distinctCards, 2);
  assert.equal(s.byCondition.NM, 3);
  assert.equal(s.byCondition.PL, 2);
  assert.equal(s.byCondition.M, 0);
  assert.equal(s.unplaced, 3);
  assert.equal(s.byRarity[0]?.rarity, 'Ultra Rare');
});

const snapshot = (): DataSnapshot => ({
  settings: { inventoryMode: 'aggregated', defaultCondition: 'NM' },
  inventory: [item({ locationId: 'l2' })], locations: locs, history: [], pending: [],
});

test('backup: andata e ritorno identici', () => {
  const check = validateBackup(makeBackup(snapshot()));
  assert.ok(check.ok);
  assert.deepEqual(check.snapshot, snapshot());
  assert.equal(check.counts.voci, 1);
});

test('backup: rifiuta file non validi senza ambiguità', () => {
  assert.equal(validateBackup('non json').ok, false);
  assert.equal(validateBackup('{"format":"altro"}').ok, false);
  const future = JSON.parse(makeBackup(snapshot()));
  future.version = 99;
  assert.equal(validateBackup(JSON.stringify(future)).ok, false);
});

test('backup: riferimenti rotti, duplicati e dati invalidi vengono tutti segnalati', () => {
  const bad = JSON.parse(makeBackup(snapshot()));
  bad.data.inventory[0].locationId = 'fantasma';
  bad.data.inventory[0].quantity = 0;
  bad.data.inventory[0].condition = 'ZZ';
  bad.data.locations[1].parentId = 'nulla';
  bad.data.locations.push({ ...bad.data.locations[0] });
  const check = validateBackup(JSON.stringify(bad));
  assert.ok(!check.ok);
  const text = check.errors.join('\n');
  for (const needle of ['posizione inesistente', 'quantità non valida', 'condizione non valida', 'padre inesistente', 'id duplicato']) {
    assert.ok(text.includes(needle), `manca l'errore «${needle}»`);
  }
});
