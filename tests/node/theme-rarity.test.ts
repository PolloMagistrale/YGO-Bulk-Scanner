import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardHue, rarityTier } from '../../src/domain/rarity';
import { THEMES, THEME_STORAGE_KEY, isThemePref, loadPref, resolveTheme, savePref } from '../../src/app/theme';

test('rarità: famiglie grafiche (l\'ordine dei controlli conta)', () => {
  const cases: Array<[string, string]> = [
    ['Common', 'common'], ['Rare', 'rare'], ['Short Print', 'rare'], ['Super Rare', 'super'], ['Ultra Rare', 'ultra'],
    ['Secret Rare', 'secret'], ['Ultimate Rare', 'secret'], ['Starlight Rare', 'secret'], ['Quarter Century Secret Rare', 'secret'],
    ['Gold Rare', 'gold'], ['Premium Gold Rare', 'gold'], ['Ghost Rare', 'ghost'], ['Ghost/Gold Rare', 'ghost'],
    ['Platinum Rare', 'gold'], ['Starfoil Rare', 'super'], ['Qualcosa di nuovo', 'special'], ['', 'special'],
  ];
  for (const [input, expected] of cases) assert.equal(rarityTier(input), expected, input);
});

test('tonalità della mini-carta: stabile e nel range', () => {
  assert.equal(cardHue(12345), cardHue(12345));
  for (const id of [0, 1, 7, 4_000_000_000, -5]) {
    const h = cardHue(id);
    assert.ok(Number.isInteger(h) && h >= 0 && h < 360, `${id} -> ${h}`);
  }
  assert.notEqual(cardHue(1), cardHue(2));
});

test('temi: risoluzione e riconoscimento', () => {
  assert.equal(resolveTheme('auto', false), 'notte');
  assert.equal(resolveTheme('auto', true), 'sabbia');
  assert.equal(resolveTheme('neon', true), 'neon');
  assert.equal(resolveTheme('rubino', false), 'rubino');
  assert.ok(isThemePref('rubino'));
  assert.equal(THEMES.length, 6, 'automatico + 5 temi');
  assert.ok(isThemePref('tenebre') && isThemePref('auto'));
  assert.ok(!isThemePref('rosa') && !isThemePref(undefined));
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length, 'id unici');
});

test('temi: salvataggio e lettura, con archivio rotto o valore sporco', () => {
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(loadPref(store), 'auto');
  assert.equal(savePref('neon', store), true);
  assert.equal(loadPref(store), 'neon');
  mem.set(THEME_STORAGE_KEY, 'valore-strano');
  assert.equal(loadPref(store), 'auto');
  const broken = { getItem: () => { throw new Error('bloccato'); }, setItem: () => { throw new Error('bloccato'); } };
  assert.equal(loadPref(broken), 'auto');
  assert.equal(savePref('neon', broken), false);
});
