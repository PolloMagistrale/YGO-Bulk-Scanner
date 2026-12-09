import assert from 'node:assert/strict';
import { test } from 'node:test';
import { identify } from '../../src/domain/identify';
import { normalizeText, similarity } from '../../src/domain/text';
import { makeCatalog } from './fixtures';

const catalog = makeCatalog();

test('testo: normalizzazione e somiglianza', () => {
  assert.equal(normalizeText('  Dragón-de   Prueba! '), 'dragon de prueba');
  assert.equal(normalizeText('ブルーアイズ・ホワイト'), 'ブルーアイズ ホワイト');
  assert.equal(similarity('Test Dragon', 'test  dragon'), 1);
  const partial = similarity('Tst Drgn', 'Test Dragon');
  assert.ok(partial > 0.5 && partial < 0.8, `somiglianza parziale attesa, ottenuta ${partial}`);
});

test('codice + nome concordi (italiano): identificata, lingua dal token, rarità da scegliere', async () => {
  const result = await identify({ setCodeText: 'TST-IT001', setCodeConfidence: 0.9, nameText: 'Drago di Prova' }, catalog);
  assert.ok(result.status === 'identified');
  assert.equal(result.card.id, 1);
  assert.equal(result.corrected, false);
  assert.deepEqual(result.language, { value: 'it', source: 'code_token' });
  assert.equal(result.needsLanguageChoice, false);
  assert.deepEqual(result.rarity.options, ['Secret Rare', 'Ultra Rare']);
  assert.equal(result.rarity.suggested, null);
  assert.equal(result.needsRarityChoice, true);
  assert.equal(result.artworkCount, 2);
});

test('rarità unica: suggerita, non imposta', async () => {
  const result = await identify({ setCodeText: 'TST-EN002', setCodeConfidence: 0.95 }, catalog);
  assert.ok(result.status === 'identified');
  assert.equal(result.rarity.suggested, 'Common');
  assert.equal(result.needsRarityChoice, false);
});

test('codice poco affidabile e nessun nome: Da verificare', async () => {
  const result = await identify({ setCodeText: 'TST-EN002', setCodeConfidence: 0.5 }, catalog);
  assert.ok(result.status === 'needs_review');
  assert.equal(result.reason, 'confidenza_bassa');
});

test('codice poco affidabile ma nome concorde: identificata', async () => {
  const result = await identify({ setCodeText: 'TST-EN002', setCodeConfidence: 0.5, nameText: 'Test Mage' }, catalog);
  assert.ok(result.status === 'identified');
  assert.equal(result.nameMatch, 1);
});

test('senza confidenza dichiarata il codice non basta da solo', async () => {
  const result = await identify({ setCodeText: 'TST-EN002' }, catalog);
  assert.ok(result.status === 'needs_review');
});

test('digitato a mano: identificata anche senza nome', async () => {
  const result = await identify({ setCodeText: 'TST-EN002', source: 'manual' }, catalog);
  assert.ok(result.status === 'identified');
});

test('codice sconosciuto: Da verificare con candidati dal nome', async () => {
  const result = await identify({ setCodeText: 'ZZZ-EN999', setCodeConfidence: 0.99, nameText: 'Test Mage' }, catalog);
  assert.ok(result.status === 'needs_review');
  assert.equal(result.reason, 'codice_sconosciuto');
  assert.ok(result.candidates.some((c) => c.cardId === 2));
});

test('stesso codice su due carte: ambiguo, mai scelto a caso', async () => {
  const result = await identify({ setCodeText: 'CLS-EN010', setCodeConfidence: 0.99 }, catalog);
  assert.ok(result.status === 'needs_review');
  assert.equal(result.reason, 'codice_ambiguo');
  assert.deepEqual(result.candidates.map((c) => c.cardId).sort(), [4, 5]);
});

test('nome che contraddice il codice: Da verificare', async () => {
  const result = await identify(
    { setCodeText: 'TST-EN002', setCodeConfidence: 0.99, nameText: 'Completely Different Thing' },
    catalog,
  );
  assert.ok(result.status === 'needs_review');
  assert.equal(result.reason, 'nome_incoerente');
});

test('nome solo in parte compatibile: Da verificare', async () => {
  const result = await identify({ setCodeText: 'TST-EN001', setCodeConfidence: 0.99, nameText: 'Tst Drgn' }, catalog);
  assert.ok(result.status === 'needs_review');
  assert.equal(result.reason, 'nome_dubbio');
});

test('codice corretto dall\'OCR senza nome: Da verificare', async () => {
  const result = await identify({ setCodeText: 'TST-ENOO2', setCodeConfidence: 0.99 }, catalog);
  assert.ok(result.status === 'needs_review');
  assert.equal(result.reason, 'codice_corretto_senza_conferma');
});

test('codice corretto dall\'OCR con nome concorde: identificata e marcata corrected', async () => {
  const result = await identify({ setCodeText: 'TST-ENOO2', setCodeConfidence: 0.6, nameText: 'Test Mage' }, catalog);
  assert.ok(result.status === 'identified');
  assert.equal(result.corrected, true);
  assert.equal(result.setCode.printed, 'TST-EN002');
});

test('codice senza token di lingua: la lingua non viene dedotta', async () => {
  const result = await identify({ setCodeText: 'OLD-005', setCodeConfidence: 0.95 }, catalog);
  assert.ok(result.status === 'identified');
  assert.deepEqual(result.language, { value: null, source: 'no_token' });
  assert.equal(result.needsLanguageChoice, true);
});

test('token di lingua non supportato: identificata ma lingua da scegliere', async () => {
  const result = await identify({ setCodeText: 'TST-KR002', setCodeConfidence: 0.95 }, catalog);
  assert.ok(result.status === 'identified');
  assert.deepEqual(result.language, { value: null, source: 'unsupported_token', token: 'KR' });
  assert.equal(result.needsLanguageChoice, true);
});

test('codice Speed Duel con lettera nel numero', async () => {
  const result = await identify({ setCodeText: 'SBT1-ENC09', setCodeConfidence: 0.95 }, catalog);
  assert.ok(result.status === 'identified');
  assert.equal(result.printKey, 'SBT1-C09');
});

test('codice assente o non valido', async () => {
  const absent = await identify({ setCodeText: '  ', nameText: 'Test Mage' }, catalog);
  assert.ok(absent.status === 'needs_review');
  assert.equal(absent.reason, 'codice_assente');
  assert.ok(absent.candidates.length > 0);

  const invalid = await identify({ setCodeText: 'hello' }, catalog);
  assert.ok(invalid.status === 'needs_review');
  assert.equal(invalid.reason, 'codice_non_valido');
});
