import { CONDITIONS, isCondition } from '../domain/conditions';
import { LANGUAGE_LABELS } from '../domain/languages';
import { EDITION_LABELS, type InventoryItem, type LocationNode } from '../domain/model';
import { locationPath, type DataSnapshot } from '../storage/repo';

// ------------------------------------------------------------------ CSV

/** Protegge da "CSV injection": un campo che inizia con = + - @ verrebbe letto come formula da Excel. */
function csvField(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",;\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const CSV_COLUMNS = [
  'quantita', 'carta', 'codice_set', 'set', 'rarita', 'lingua', 'edizione', 'condizione', 'posizione', 'note',
] as const;

/** CSV generico dell'inventario (UTF-8 con BOM per Excel, separatore virgola). Non è un formato Cardmarket. */
export function inventoryToCsv(items: readonly InventoryItem[], locations: readonly LocationNode[]): string {
  const rows = items.map((i) =>
    [
      i.quantity, i.cardName, i.setCode, i.setName, i.rarity, LANGUAGE_LABELS[i.language], EDITION_LABELS[i.edition],
      i.condition, locationPath(locations, i.locationId).join(' / '), i.notes,
    ].map(csvField).join(','),
  );
  return '﻿' + [CSV_COLUMNS.join(','), ...rows].join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ testo Wants Cardmarket

/**
 * Testo "una carta per riga" nel formato che la pagina di aiuto Cardmarket documenta per
 * importare liste nelle WANTS: `3x Nome carta (Nome espansione)`.
 *
 * LIMITI VERIFICATI: la pagina non documenta codice set, lingua né condizione, e riguarda
 * le Wants, non la messa in vendita. Per questo qui NON si esportano lingua/condizione e
 * l'output non va presentato come caricamento di stock. Le righe con lo stesso
 * carta+espansione vengono sommate.
 */
export function inventoryToCardmarketWants(items: readonly InventoryItem[]): string {
  const totals = new Map<string, { qty: number; name: string; set: string }>();
  for (const i of items) {
    const key = `${i.cardName}\u0000${i.setName}`;
    const entry = totals.get(key) ?? { qty: 0, name: i.cardName, set: i.setName };
    entry.qty += i.quantity;
    totals.set(key, entry);
  }
  return [...totals.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.set.localeCompare(b.set))
    .map((e) => `${e.qty}x ${e.name}${e.set ? ` (${e.set})` : ''}`)
    .join('\n');
}

// ------------------------------------------------------------------ statistiche

export interface Stats {
  distinctEntries: number;
  totalCopies: number;
  distinctCards: number;
  byCondition: Record<string, number>;
  byLanguage: Record<string, number>;
  byRarity: Array<{ rarity: string; copies: number }>;
  unplaced: number;
}

export function computeStats(items: readonly InventoryItem[]): Stats {
  const byCondition: Record<string, number> = Object.fromEntries(CONDITIONS.map((c) => [c, 0]));
  const byLanguage: Record<string, number> = {};
  const byRarity = new Map<string, number>();
  const cards = new Set<number>();
  let totalCopies = 0;
  let unplaced = 0;
  for (const i of items) {
    totalCopies += i.quantity;
    cards.add(i.cardId);
    byCondition[i.condition] = (byCondition[i.condition] ?? 0) + i.quantity;
    byLanguage[i.language] = (byLanguage[i.language] ?? 0) + i.quantity;
    byRarity.set(i.rarity, (byRarity.get(i.rarity) ?? 0) + i.quantity);
    if (i.locationId === null) unplaced += i.quantity;
  }
  return {
    distinctEntries: items.length,
    totalCopies,
    distinctCards: cards.size,
    byCondition,
    byLanguage,
    byRarity: [...byRarity].map(([rarity, copies]) => ({ rarity, copies })).sort((a, b) => b.copies - a.copies),
    unplaced,
  };
}

// ------------------------------------------------------------------ backup

export const BACKUP_FORMAT = 'ygo-web-scanner-backup';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: DataSnapshot;
}

export function makeBackup(data: DataSnapshot, now: Date = new Date()): string {
  const file: BackupFile = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
  return JSON.stringify(file, null, 1);
}

export type BackupCheck = { ok: true; snapshot: DataSnapshot; counts: Record<string, number> } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Valida un backup PRIMA di toccare i dati: forma, versione, campi chiave, riferimenti
 * (posizioni padre, posizione delle voci, id duplicati). Se c'è un solo errore non si ripristina nulla.
 */
export function validateBackup(text: string): BackupCheck {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['Il file non è un JSON valido.'] };
  }
  if (!isObj(json) || json.format !== BACKUP_FORMAT) return { ok: false, errors: ['Non è un backup di YGO Web Scanner.'] };
  if (typeof json.version !== 'number' || json.version > BACKUP_VERSION) {
    return { ok: false, errors: [`Versione di backup non supportata (${String(json.version)}): aggiorna l'app.`] };
  }
  const data = json.data;
  if (!isObj(data)) return { ok: false, errors: ['Il backup non contiene la sezione "data".'] };
  const errors: string[] = [];
  const list = (name: string): Record<string, unknown>[] => {
    const value = data[name];
    if (!Array.isArray(value)) {
      errors.push(`Sezione "${name}" mancante o non valida.`);
      return [];
    }
    return value.filter((v, i): v is Record<string, unknown> => {
      if (!isObj(v) || typeof v.id !== 'string' || v.id === '') {
        errors.push(`${name}[${i}]: record senza id.`);
        return false;
      }
      return true;
    });
  };
  const inventory = list('inventory');
  const locations = list('locations');
  const history = list('history');
  const pending = list('pending');
  for (const [name, rows] of [['inventory', inventory], ['locations', locations], ['history', history], ['pending', pending]] as const) {
    const ids = new Set<string>();
    for (const r of rows) {
      if (ids.has(r.id as string)) errors.push(`${name}: id duplicato ${String(r.id)}.`);
      ids.add(r.id as string);
    }
  }
  const locationIds = new Set(locations.map((l) => l.id as string));
  for (const l of locations) {
    if (l.parentId !== null && !locationIds.has(l.parentId as string)) errors.push(`Posizione ${String(l.id)}: padre inesistente.`);
    if (typeof l.name !== 'string' || l.name === '') errors.push(`Posizione ${String(l.id)}: nome mancante.`);
  }
  for (const i of inventory) {
    if (!Number.isInteger(i.quantity) || (i.quantity as number) < 1) errors.push(`Voce ${String(i.id)}: quantità non valida.`);
    if (!isCondition(i.condition)) errors.push(`Voce ${String(i.id)}: condizione non valida.`);
    if (i.locationId !== null && !locationIds.has(i.locationId as string)) errors.push(`Voce ${String(i.id)}: posizione inesistente.`);
  }
  if (errors.length > 0) return { ok: false, errors: errors.slice(0, 20) };
  return {
    ok: true,
    snapshot: {
      settings: data.settings as DataSnapshot['settings'],
      inventory: inventory as unknown as DataSnapshot['inventory'],
      locations: locations as unknown as DataSnapshot['locations'],
      history: history as unknown as DataSnapshot['history'],
      pending: pending as unknown as DataSnapshot['pending'],
    },
    counts: { voci: inventory.length, posizioni: locations.length, cronologia: history.length, daVerificare: pending.length },
  };
}
