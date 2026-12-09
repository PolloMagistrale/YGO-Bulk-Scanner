import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeSetCodeText, ocrCandidates, parseSetCode } from '../../src/domain/setCode';

function summary(raw: string) {
  const parsed = parseSetCode(raw);
  return parsed && {
    prefix: parsed.prefix,
    token: parsed.languageToken,
    language: parsed.language,
    number: parsed.number,
    key: parsed.key,
  };
}

test('forme reali del catalogo', () => {
  assert.deepEqual(summary('LOB-EN001'), { prefix: 'LOB', token: 'EN', language: 'en', number: '001', key: 'LOB-001' });
  assert.deepEqual(summary('GLD1-EN001'), { prefix: 'GLD1', token: 'EN', language: 'en', number: '001', key: 'GLD1-001' });
  assert.deepEqual(summary('MRD-098'), { prefix: 'MRD', token: '', language: null, number: '098', key: 'MRD-098' });
  assert.deepEqual(summary('SBC1-ENC09'), { prefix: 'SBC1', token: 'EN', language: 'en', number: 'C09', key: 'SBC1-C09' });
});

test('stessa stampa in lingue diverse = stessa chiave', () => {
  const keys = ['LOB-EN001', 'LOB-IT001', 'LOB-FR001', 'LOB-DE001', 'LOB-SP001', 'LOB-PT001', 'LOB-JP001'].map(
    (code) => parseSetCode(code)?.key,
  );
  assert.deepEqual(new Set(keys), new Set(['LOB-001']));
  assert.deepEqual(
    ['LOB-EN001', 'LOB-IT001', 'LOB-FR001', 'LOB-DE001', 'LOB-SP001', 'LOB-PT001', 'LOB-JP001'].map(
      (code) => parseSetCode(code)?.language,
    ),
    ['en', 'it', 'fr', 'de', 'es', 'pt', 'ja'],
  );
});

test('token a una lettera dei vecchi codici europei', () => {
  assert.equal(parseSetCode('SDK-E001')?.language, 'en');
  assert.equal(parseSetCode('SDK-I001')?.language, 'it');
  assert.equal(parseSetCode('SDK-G001')?.language, 'de');
  assert.equal(parseSetCode('SDK-F001')?.language, 'fr');
});

test('token non supportato: riconosciuto ma senza lingua', () => {
  const parsed = parseSetCode('TST-KR001');
  assert.equal(parsed?.languageToken, 'KR');
  assert.equal(parsed?.language, null);
  assert.equal(parsed?.key, 'TST-001');
});

test('normalizzazione dei separatori', () => {
  assert.equal(normalizeSetCodeText('lob en001'), 'LOB-EN001');
  assert.equal(normalizeSetCodeText('LOB–EN001'), 'LOB-EN001'); // trattino lungo
  assert.equal(normalizeSetCodeText(' LOB - EN001 '), 'LOB-EN001');
  assert.equal(normalizeSetCodeText('LOB-EN 001.'), 'LOB-EN001');
});

test('input che non sono codici set', () => {
  for (const raw of ['', '   ', 'ABC', 'LOB-', '-EN001', 'LOB-EN', 'TOOLONGPREFIX-EN001', 'A-EN001', 'LOB-EN00001']) {
    assert.equal(parseSetCode(raw), null, `«${raw}» doveva essere rifiutato`);
  }
});

test('candidati OCR: cifre scambiate con lettere', () => {
  assert.ok(ocrCandidates('LOB-ENOO1').some((c) => c.printed === 'LOB-EN001'), 'OO1 -> 001');
  assert.ok(ocrCandidates('LOB-EN0O1').some((c) => c.printed === 'LOB-EN001'), 'una O al posto di 0');
  assert.ok(ocrCandidates('LOB-1T001').some((c) => c.printed === 'LOB-IT001'), '1T -> IT');
  assert.ok(ocrCandidates('LOB-ENl01').some((c) => c.printed === 'LOB-EN101'), 'l -> 1');
});

test('candidati OCR: mai il codice letto tale e quale, mai duplicati', () => {
  const candidates = ocrCandidates('LOB-EN001');
  assert.ok(!candidates.some((c) => c.printed === 'LOB-EN001'));
  assert.equal(new Set(candidates.map((c) => c.printed)).size, candidates.length);
});
