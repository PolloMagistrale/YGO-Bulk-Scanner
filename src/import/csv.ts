import { CONDITIONS, CONDITION_LABELS, type Condition } from '../domain/conditions';
import { identify, type Candidate, type CatalogLookup } from '../domain/identify';
import { LANGUAGES, LANGUAGE_LABELS, type Language } from '../domain/languages';
import { EDITION_LABELS, type Edition, type LocationNode } from '../domain/model';
import { buildItemInput, initialChoices } from '../domain/toItem';
import { normalizeText } from '../domain/text';
import { locationPath, type NewItemInput } from '../storage/repo';

// ---------------------------------------------------------------- lettura del CSV

/** Separatore più probabile (virgola, punto e virgola, tabulazione) guardando la prima riga fuori dalle virgolette. */
export function detectDelimiter(text: string): ',' | ';' | '\t' {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
  }
  const best = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? [',', 0]) as [string, number];
  return best[1] === 0 ? ',' : (best[0] as ',' | ';' | '\t');
}

/** CSV generico: BOM, virgolette doppie, ritorni a capo dentro i campi, righe vuote ignorate. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const delim = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endField = (): void => {
    row.push(field);
    field = '';
  };
  const endRow = (): void => {
    endField();
    if (row.some((f) => f.trim() !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) endField();
    else if (ch === '\n') endRow();
    else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      endRow();
    } else field += ch;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

// ---------------------------------------------------------------- colonne

export type Field = 'quantity' | 'name' | 'setCode' | 'setName' | 'rarity' | 'language' | 'edition' | 'condition' | 'location' | 'notes';

const SYNONYMS: Readonly<Record<Field, readonly string[]>> = {
  quantity: ['quantita', 'qta', 'qty', 'quantity', 'copie', 'count', 'amount', 'q', 'numero copie'],
  name: ['carta', 'nome', 'nome carta', 'name', 'card', 'card name', 'cardname', 'titolo'],
  setCode: ['codice set', 'codice', 'set code', 'setcode', 'code', 'card number', 'cardnumber', 'set number', 'numero', 'codice carta'],
  setName: ['set', 'espansione', 'set name', 'setname', 'expansion', 'edizione set'],
  rarity: ['rarita', 'rarity', 'rarity name'],
  language: ['lingua', 'language', 'lang'],
  edition: ['edizione', 'edition', 'printing'],
  condition: ['condizione', 'condition', 'stato'],
  location: ['posizione', 'location', 'luogo', 'raccoglitore', 'contenitore'],
  notes: ['note', 'notes', 'comment', 'commento', 'commenti'],
};

function headerKey(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface ColumnMap {
  /** indice di colonna per campo riconosciuto */
  index: Partial<Record<Field, number>>;
  /** intestazioni non riconosciute (ignorate) */
  ignored: string[];
}

/** Riconosce le colonne dall'intestazione (italiano o inglese; anche l'export di questa app). */
export function mapColumns(header: readonly string[]): ColumnMap {
  const index: Partial<Record<Field, number>> = {};
  const ignored: string[] = [];
  header.forEach((h, i) => {
    const key = headerKey(h);
    const field = (Object.keys(SYNONYMS) as Field[]).find((f) => SYNONYMS[f].includes(key) || headerKey(f) === key);
    if (field && index[field] === undefined) index[field] = i;
    else if (h.trim() !== '') ignored.push(h.trim());
  });
  return { index, ignored };
}

export interface ImportRow {
  /** Numero di riga nel file (1 = intestazione). */
  line: number;
  raw: Record<Field, string>;
}

const FIELDS: readonly Field[] = ['quantity', 'name', 'setCode', 'setName', 'rarity', 'language', 'edition', 'condition', 'location', 'notes'];

export type CsvTable = { ok: true; rows: ImportRow[]; map: ColumnMap } | { ok: false; error: string };

/** Dal testo del CSV alle righe con campi riconosciuti. Serve almeno la colonna del codice set o quella del nome. */
export function readCsvTable(text: string): CsvTable {
  const table = parseCsv(text);
  if (table.length === 0) return { ok: false, error: 'Il file è vuoto.' };
  const map = mapColumns(table[0] as string[]);
  if (map.index.setCode === undefined && map.index.name === undefined) {
    return { ok: false, error: 'Non riconosco le colonne. Servono almeno «codice_set» (consigliata) o «carta». Intestazioni trovate: ' + (table[0] as string[]).join(', ') };
  }
  const rows: ImportRow[] = table.slice(1).map((cells, i) => {
    const raw = {} as Record<Field, string>;
    for (const f of FIELDS) {
      const idx = map.index[f];
      let v = idx === undefined ? '' : (cells[idx] ?? '').trim();
      if (/^'[=+\-@]/.test(v)) v = v.slice(1); // protezione anti-formule aggiunta dall'export
      raw[f] = v;
    }
    return { line: i + 2, raw };
  });
  return { ok: true, rows, map };
}

// ---------------------------------------------------------------- verifica riga per riga

export interface RowResult {
  line: number;
  raw: Record<Field, string>;
  status: 'ok' | 'review';
  input?: NewItemInput;
  /** Cosa non va (la riga non viene importata da sola). */
  issues: string[];
  /** Osservazioni che non bloccano. */
  warnings: string[];
  candidates: Candidate[];
  label: string;
}

export interface VerifyContext {
  catalog: CatalogLookup;
  defaultCondition: Condition;
  defaultLocationId: string | null;
  locations: readonly LocationNode[];
}

const norm = (s: string): string => normalizeText(s).replace(/ /g, '');

export function parseQuantity(text: string): number | string {
  const t = text.trim().toLowerCase().replace(/^x/, '').replace(/x$/, '');
  if (t === '') return 1;
  if (!/^\d+$/.test(t)) return `quantità «${text}» non valida`;
  const n = Number(t);
  return n >= 1 && n <= 9999 ? n : `quantità ${n} fuori dai limiti (1-9999)`;
}

export function parseCondition(text: string, fallback: Condition): Condition | string {
  const t = text.trim();
  if (t === '') return fallback;
  const up = t.toUpperCase().replace(/\s+/g, '');
  if ((CONDITIONS as readonly string[]).includes(up)) return up as Condition;
  const byLabel = CONDITIONS.find((c) => norm(CONDITION_LABELS[c]) === norm(t));
  return byLabel ?? `condizione «${text}» non riconosciuta (valide: ${CONDITIONS.join(', ')})`;
}

const LANGUAGE_ALIASES: Readonly<Record<string, Language>> = {
  english: 'en', inglese: 'en', french: 'fr', francese: 'fr', german: 'de', tedesco: 'de', italian: 'it', italiano: 'it',
  spanish: 'es', spagnolo: 'es', portuguese: 'pt', portoghese: 'pt', japanese: 'ja', giapponese: 'ja', jp: 'ja',
};

export function parseLanguage(text: string): Language | null | string {
  const t = text.trim().toLowerCase();
  if (t === '') return null;
  if ((LANGUAGES as readonly string[]).includes(t)) return t as Language;
  const byLabel = LANGUAGES.find((l) => norm(LANGUAGE_LABELS[l]) === norm(t));
  return byLabel ?? LANGUAGE_ALIASES[norm(t)] ?? `lingua «${text}» non riconosciuta`;
}

const EDITION_ALIASES: Readonly<Record<string, Edition>> = {
  '1st': 'first', '1stedition': 'first', first: 'first', firstedition: 'first', primaedizione: 'first', '1aedizione': 'first',
  unlimited: 'unlimited', illimitata: 'unlimited', unlimitededition: 'unlimited',
  limited: 'limited', limitata: 'limited', limitededition: 'limited', unknown: 'unknown', sconosciuta: 'unknown',
};

export function parseEdition(text: string): Edition | string {
  const t = text.trim();
  if (t === '') return 'unknown';
  const byLabel = (Object.keys(EDITION_LABELS) as Edition[]).find((e) => norm(EDITION_LABELS[e]) === norm(t));
  return byLabel ?? EDITION_ALIASES[norm(t)] ?? `edizione «${text}» non riconosciuta`;
}

function matchRarity(wanted: string, options: readonly string[], prints: ReadonlyArray<{ rarity: string; rarityCode: string }>): string | null {
  const w = norm(wanted.replace(/[()]/g, ''));
  for (const o of options) if (norm(o) === w) return o;
  for (const p of prints) if (p.rarityCode && norm(p.rarityCode.replace(/[()]/g, '')) === w) return p.rarity;
  return null;
}

/** Verifica UNA riga sul catalogo: nulla viene inventato, ogni dubbio diventa un problema scritto in italiano. */
export async function verifyRow(row: ImportRow, ctx: VerifyContext): Promise<RowResult> {
  const { raw } = row;
  const issues: string[] = [];
  const warnings: string[] = [];
  let candidates: Candidate[] = [];
  const base = { line: row.line, raw, issues, warnings, candidates } as const;
  const label = [raw.name, raw.setCode].filter((x) => x !== '').join(' · ') || `riga ${row.line}`;
  const fail = (): RowResult => ({ ...base, status: 'review', candidates, label });

  const qty = parseQuantity(raw.quantity);
  if (typeof qty === 'string') issues.push(qty);
  const cond = parseCondition(raw.condition, ctx.defaultCondition);
  if (typeof cond === 'string' && !(CONDITIONS as readonly string[]).includes(cond)) issues.push(cond);
  const lang = parseLanguage(raw.language);
  const langOk = lang === null || (LANGUAGES as readonly string[]).includes(lang);
  if (!langOk) issues.push(lang as string);
  const edition = parseEdition(raw.edition);
  if (typeof edition === 'string' && !(edition in EDITION_LABELS)) issues.push(edition);

  let locationId = ctx.defaultLocationId;
  if (raw.location !== '') {
    const want = norm(raw.location);
    const found = ctx.locations.find((l) => norm(locationPath(ctx.locations, l.id).join(' / ')) === want || norm(l.name) === want);
    if (found) locationId = found.id;
    else issues.push(`posizione «${raw.location}» non esiste (creala prima in «Posizioni»)`);
  }

  if (raw.setCode === '') {
    if (raw.name !== '') {
      const found = await ctx.catalog.searchByName(normalizeText(raw.name), 5);
      candidates = found.map((c) => ({ cardId: c.id, name: c.names.en }));
    }
    issues.push('manca il codice set: da solo il nome non dice quale espansione sia');
    return fail();
  }

  const ident = await identify({ setCodeText: raw.setCode, setCodeConfidence: 1, nameText: raw.name, source: 'manual' }, ctx.catalog);
  if (ident.status === 'needs_review') {
    candidates = ident.candidates;
    issues.push(ident.detail);
    return fail();
  }
  if (raw.setName !== '' && !ident.prints.some((p) => normalizeText(p.setName) === normalizeText(raw.setName))) {
    warnings.push(`l'espansione «${raw.setName}» non coincide con «${ident.prints[0]?.setName ?? ''}» del catalogo: vale il codice set`);
  }

  let rarity: string | null = ident.rarity.suggested;
  if (raw.rarity !== '') {
    rarity = matchRarity(raw.rarity, ident.rarity.options, ident.prints);
    if (rarity === null) issues.push(`la rarità «${raw.rarity}» non esiste per ${ident.setCode.printed} (disponibili: ${ident.rarity.options.join(', ')})`);
  } else if (rarity === null) {
    issues.push(`manca la rarità: ${ident.setCode.printed} esiste in ${ident.rarity.options.join(', ')}`);
  }
  const language: Language | null = !langOk ? null : (lang as Language | null) ?? ident.language.value;
  if (language === null && langOk) issues.push('lingua non indicata e non ricavabile dal codice');
  if (issues.length > 0) return { ...base, status: 'review', candidates: [{ cardId: ident.card.id, name: ident.card.names.en }], label: `${ident.card.names.en} · ${ident.setCode.printed}` };

  const built = buildItemInput(ident, {
    ...initialChoices(ident, { condition: cond as Condition, locationId, edition: edition as Edition }),
    language,
    rarity,
    quantity: qty as number,
    notes: raw.notes,
  });
  if (!built.ok) return { ...base, issues: [`mancano: ${built.missing.join(', ')}`], status: 'review', candidates: [], label };
  return { ...base, status: 'ok', input: built.input, label: `${ident.card.names.en} · ${ident.setCode.printed}` };
}

export async function verifyRows(rows: readonly ImportRow[], ctx: VerifyContext): Promise<RowResult[]> {
  const out: RowResult[] = [];
  const seen = new Map<string, number>();
  for (const row of rows) {
    const r = await verifyRow(row, ctx);
    if (r.input) {
      const key = [r.input.setCode, r.input.rarity, r.input.language, r.input.edition, r.input.condition, r.input.locationId].join('|');
      const prev = seen.get(key);
      if (prev !== undefined) r.warnings.push(`stessa stampa della riga ${prev}: le copie si sommano`);
      else seen.set(key, r.line);
    }
    out.push(r);
  }
  return out;
}

/** CSV con le righe da correggere, più una colonna «problema»: si corregge e si reimporta. */
export function reviewRowsToCsv(results: readonly RowResult[]): string {
  const cols: Field[] = ['quantity', 'name', 'setCode', 'setName', 'rarity', 'language', 'edition', 'condition', 'location', 'notes'];
  const head = ['quantita', 'carta', 'codice_set', 'set', 'rarita', 'lingua', 'edizione', 'condizione', 'posizione', 'note', 'riga_originale', 'problema'];
  const esc = (v: string): string => {
    let t = v;
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines = results.filter((r) => r.status === 'review').map((r) => [...cols.map((c) => r.raw[c]), String(r.line), r.issues.join(' | ')].map(esc).join(','));
  return '﻿' + [head.join(','), ...lines].join('\r\n') + '\r\n';
}
