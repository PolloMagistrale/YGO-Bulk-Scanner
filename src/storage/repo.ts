import { isCondition, type Condition } from '../domain/conditions';
import { isLanguage, type Language } from '../domain/languages';
import {
  DEFAULT_SETTINGS,
  EDITIONS,
  type ChangeStore,
  type Edition,
  type HistoryEntry,
  type InventoryItem,
  type InventoryMode,
  type LocationNode,
  type PendingCandidate,
  type PendingStatus,
  type PendingVerification,
  type RecordChange,
  type Settings,
} from '../domain/model';
import { deepEqual } from './deepEqual';
import { req, txDone, walkBackwards } from './idb';

// ---------------------------------------------------------------- errori

export type RepoErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'NAME_CONFLICT'
  | 'LOCATION_NOT_EMPTY'
  | 'CYCLE'
  | 'NOTHING_TO_UNDO'
  | 'UNDO_CONFLICT';

export class RepoError extends Error {
  readonly code: RepoErrorCode;
  readonly detail: unknown;
  constructor(code: RepoErrorCode, message: string, detail?: unknown) {
    super(message);
    this.name = 'RepoError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code: RepoErrorCode, message: string, detail?: unknown): never {
  throw new RepoError(code, message, detail);
}

// ---------------------------------------------------------------- tipi pubblici

export interface RepoDeps {
  now?: () => number;
  newId?: () => string;
}

export interface NewItemInput {
  cardId: number;
  cardName: string;
  setCode: string;
  setName: string;
  rarity: string;
  rarityCode?: string;
  language: Language;
  edition?: Edition;
  condition?: Condition;
  quantity?: number;
  locationId?: string | null;
  notes?: string;
}

export type ItemPatch = Partial<
  Pick<
    InventoryItem,
    | 'cardId'
    | 'cardName'
    | 'setCode'
    | 'setName'
    | 'rarity'
    | 'rarityCode'
    | 'language'
    | 'edition'
    | 'condition'
    | 'quantity'
    | 'locationId'
    | 'notes'
  >
>;

export interface NewPendingInput {
  reason: string;
  detail: string;
  capture: PendingVerification['capture'];
  candidates?: PendingCandidate[];
}

export type LocationDeleteStrategy = 'refuse_if_not_empty' | 'move_contents_to_parent';

/** Tutto ciò che appartiene all'utente (il catalogo scaricato non c'è: si riscarica). */
export interface DataSnapshot {
  settings: Settings;
  inventory: InventoryItem[];
  locations: LocationNode[];
  history: HistoryEntry[];
  pending: PendingVerification[];
}

// ---------------------------------------------------------------- funzioni pure

const MAX_COPIES = 100_000;
const MAX_INDIVIDUAL_COPIES = 1_000;
const MAX_THUMBNAIL_LENGTH = 300_000;
const PATCHABLE = [
  'cardId',
  'cardName',
  'setCode',
  'setName',
  'rarity',
  'rarityCode',
  'language',
  'edition',
  'condition',
  'quantity',
  'locationId',
  'notes',
] as const;

export function normalizeSettings(value: unknown): Settings {
  const source = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    inventoryMode:
      source.inventoryMode === 'individual' || source.inventoryMode === 'aggregated'
        ? source.inventoryMode
        : DEFAULT_SETTINGS.inventoryMode,
    defaultCondition: isCondition(source.defaultCondition) ? source.defaultCondition : DEFAULT_SETTINGS.defaultCondition,
  };
}

/** Due voci con la stessa chiave sono "la stessa cosa" e in modalità aggregata si fondono. */
export function mergeKey(
  item: Pick<InventoryItem, 'cardId' | 'setCode' | 'rarity' | 'language' | 'edition' | 'condition' | 'locationId'>,
): string {
  return [item.cardId, item.setCode, item.rarity, item.language, item.edition, item.condition, item.locationId ?? ''].join('|');
}

function mergeNotes(a: string, b: string): string {
  if (b === '' || a === b) return a;
  if (a === '') return b;
  return `${a} | ${b}`;
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase('it') === b.trim().toLocaleLowerCase('it');
}

function cleanLocationName(raw: string): string {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (name.length === 0 || name.length > 80) fail('VALIDATION', 'Il nome della posizione deve avere da 1 a 80 caratteri.');
  if (name.includes('/')) fail('VALIDATION', 'Il nome della posizione non può contenere "/".');
  return name;
}

/** Nomi delle posizioni dalla radice a `id`. */
export function locationPath(locations: readonly LocationNode[], id: string | null): string[] {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const path: string[] = [];
  let current = id === null ? undefined : byId.get(id);
  for (let guard = 0; current && guard < 100; guard++) {
    path.unshift(current.name);
    current = current.parentId === null ? undefined : byId.get(current.parentId);
  }
  return path;
}

function descendantIds(locations: readonly LocationNode[], id: string): Set<string> {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const parent = queue.shift() as string;
    for (const location of locations) {
      if (location.parentId === parent && !out.has(location.id)) {
        out.add(location.id);
        queue.push(location.id);
      }
    }
  }
  return out;
}

function assertNameFree(all: readonly LocationNode[], name: string, parentId: string | null, exceptId: string | null): void {
  if (all.some((other) => other.id !== exceptId && other.parentId === parentId && sameName(other.name, name))) {
    fail('NAME_CONFLICT', `Esiste già una posizione chiamata «${name}» in questo livello.`);
  }
}

type ItemFields = Omit<InventoryItem, 'id' | 'createdAt' | 'updatedAt'>;

function validateItemFields(item: ItemFields): void {
  if (!Number.isInteger(item.cardId) || item.cardId <= 0) fail('VALIDATION', 'ID carta non valido.');
  if (typeof item.cardName !== 'string' || item.cardName === '') fail('VALIDATION', 'Nome carta mancante.');
  if (typeof item.setCode !== 'string' || item.setCode === '') fail('VALIDATION', 'Codice set mancante.');
  if (typeof item.setName !== 'string') fail('VALIDATION', 'Nome del set non valido.');
  if (typeof item.rarity !== 'string' || item.rarity === '') fail('VALIDATION', 'Rarità mancante.');
  if (typeof item.rarityCode !== 'string') fail('VALIDATION', 'Codice rarità non valido.');
  if (!isLanguage(item.language)) fail('VALIDATION', 'Lingua non valida.');
  if (!(EDITIONS as readonly string[]).includes(item.edition)) fail('VALIDATION', 'Edizione non valida.');
  if (!isCondition(item.condition)) fail('VALIDATION', 'Condizione non valida.');
  if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_COPIES) {
    fail('VALIDATION', `La quantità deve essere un intero tra 1 e ${MAX_COPIES}.`);
  }
  if (item.locationId !== null && typeof item.locationId !== 'string') fail('VALIDATION', 'Posizione non valida.');
  if (typeof item.notes !== 'string') fail('VALIDATION', 'Note non valide.');
}

function itemFromInput(input: NewItemInput, settings: Settings): ItemFields {
  return {
    cardId: input.cardId,
    cardName: String(input.cardName ?? '').trim(),
    setCode: String(input.setCode ?? '').trim().toUpperCase(),
    setName: String(input.setName ?? '').trim(),
    rarity: String(input.rarity ?? '').trim(),
    rarityCode: String(input.rarityCode ?? '').trim(),
    language: input.language,
    edition: input.edition ?? 'unknown',
    condition: input.condition ?? settings.defaultCondition,
    quantity: input.quantity ?? 1,
    locationId: input.locationId ?? null,
    notes: String(input.notes ?? '').trim(),
  };
}

function cleanPatch(patch: ItemPatch): Partial<InventoryItem> {
  const out: Record<string, unknown> = {};
  for (const key of PATCHABLE) {
    const value = patch[key];
    if (value === undefined) continue;
    if (typeof value === 'string' && key !== 'language' && key !== 'edition' && key !== 'condition') {
      out[key] = key === 'setCode' ? value.trim().toUpperCase() : value.trim();
    } else {
      out[key] = value;
    }
  }
  return out as Partial<InventoryItem>;
}

// ---------------------------------------------------------------- transazione con cronologia

interface Touched {
  store: ChangeStore;
  id: string;
  before: unknown | null;
  after: unknown | null;
}

/**
 * Accesso ai dati dentro UNA transazione. Ogni scrittura registra lo stato prima/dopo,
 * da cui nasce la voce di cronologia che rende possibile l'Undo.
 */
class MutationCtx {
  readonly now: number;
  private readonly tx: IDBTransaction;
  private readonly makeId: () => string;
  private readonly touched = new Map<string, Touched>();
  private cachedSettings: Settings | undefined;

  constructor(tx: IDBTransaction, now: number, makeId: () => string) {
    this.tx = tx;
    this.now = now;
    this.makeId = makeId;
  }

  newId(): string {
    return this.makeId();
  }

  async get<T>(store: ChangeStore, id: string): Promise<T | undefined> {
    return (await req(this.tx.objectStore(store).get(id))) as T | undefined;
  }

  async getAll<T>(store: ChangeStore): Promise<T[]> {
    return (await req(this.tx.objectStore(store).getAll())) as T[];
  }

  async getAllByIndex<T>(store: ChangeStore, index: string, key: IDBValidKey): Promise<T[]> {
    return (await req(this.tx.objectStore(store).index(index).getAll(key))) as T[];
  }

  async settings(): Promise<Settings> {
    if (!this.cachedSettings) {
      const record = (await req(this.tx.objectStore('meta').get('settings'))) as { value?: unknown } | undefined;
      this.cachedSettings = normalizeSettings(record?.value);
    }
    return this.cachedSettings;
  }

  private async touch(store: ChangeStore, id: string): Promise<Touched> {
    const key = `${store}\u0000${id}`;
    let entry = this.touched.get(key);
    if (!entry) {
      const before = (await this.get<unknown>(store, id)) ?? null;
      entry = { store, id, before, after: before };
      this.touched.set(key, entry);
    }
    return entry;
  }

  async put<T extends { id: string }>(store: ChangeStore, value: T): Promise<void> {
    const entry = await this.touch(store, value.id);
    await req(this.tx.objectStore(store).put(value));
    entry.after = structuredClone(value);
  }

  async remove(store: ChangeStore, id: string): Promise<void> {
    const entry = await this.touch(store, id);
    await req(this.tx.objectStore(store).delete(id));
    entry.after = null;
  }

  /** Solo i record davvero cambiati. */
  changes(): RecordChange[] {
    const out: RecordChange[] = [];
    for (const entry of this.touched.values()) {
      if (!deepEqual(entry.before, entry.after)) {
        out.push({ store: entry.store, id: entry.id, before: entry.before, after: entry.after });
      }
    }
    return out;
  }
}

/** Salva `item` oppure, in modalità aggregata, lo fonde con la voce identica già presente. */
async function settleItem(ctx: MutationCtx, item: InventoryItem, mode: InventoryMode): Promise<InventoryItem> {
  if (mode === 'aggregated') {
    const key = mergeKey(item);
    const sameCard = await ctx.getAllByIndex<InventoryItem>('inventory', 'byCard', item.cardId);
    const twin = sameCard.find((other) => other.id !== item.id && mergeKey(other) === key);
    if (twin) {
      const merged: InventoryItem = {
        ...twin,
        quantity: twin.quantity + item.quantity,
        notes: mergeNotes(twin.notes, item.notes),
        updatedAt: ctx.now,
      };
      if (merged.quantity > MAX_COPIES) fail('VALIDATION', `La quantità fusa supererebbe ${MAX_COPIES}.`);
      await ctx.put('inventory', merged);
      if (await ctx.get('inventory', item.id)) await ctx.remove('inventory', item.id);
      return merged;
    }
  }
  await ctx.put('inventory', item);
  return item;
}

async function addItemInCtx(ctx: MutationCtx, input: NewItemInput): Promise<InventoryItem[]> {
  const settings = await ctx.settings();
  const base = itemFromInput(input, settings);
  validateItemFields(base);
  if (base.locationId !== null && !(await ctx.get('locations', base.locationId))) {
    fail('NOT_FOUND', 'La posizione indicata non esiste.');
  }
  if (settings.inventoryMode === 'individual') {
    if (base.quantity > MAX_INDIVIDUAL_COPIES) {
      fail('VALIDATION', `In modalità copie individuali si possono aggiungere al massimo ${MAX_INDIVIDUAL_COPIES} copie per volta.`);
    }
    const created: InventoryItem[] = [];
    for (let copy = 0; copy < base.quantity; copy++) {
      const item: InventoryItem = { ...base, quantity: 1, id: ctx.newId(), createdAt: ctx.now, updatedAt: ctx.now };
      await ctx.put('inventory', item);
      created.push(item);
    }
    return created;
  }
  const item: InventoryItem = { ...base, id: ctx.newId(), createdAt: ctx.now, updatedAt: ctx.now };
  return [await settleItem(ctx, item, 'aggregated')];
}

// ---------------------------------------------------------------- repository

export class Repo {
  private readonly db: IDBDatabase;
  private readonly now: () => number;
  private readonly makeId: () => string;

  constructor(db: IDBDatabase, deps: RepoDeps = {}) {
    this.db = db;
    this.now = deps.now ?? (() => Date.now());
    this.makeId = deps.newId ?? (() => crypto.randomUUID());
  }

  close(): void {
    this.db.close();
  }

  // ---- lettura

  private async readAll<T>(store: ChangeStore | 'history'): Promise<T[]> {
    const tx = this.db.transaction(store, 'readonly');
    return (await req(tx.objectStore(store).getAll())) as T[];
  }

  listItems(): Promise<InventoryItem[]> {
    return this.readAll<InventoryItem>('inventory');
  }

  async getItem(id: string): Promise<InventoryItem | undefined> {
    const tx = this.db.transaction('inventory', 'readonly');
    return (await req(tx.objectStore('inventory').get(id))) as InventoryItem | undefined;
  }

  listLocations(): Promise<LocationNode[]> {
    return this.readAll<LocationNode>('locations');
  }

  async listPending(status?: PendingStatus): Promise<PendingVerification[]> {
    const all = await this.readAll<PendingVerification>('pending');
    return all.filter((entry) => status === undefined || entry.status === status).sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Dal più recente al più vecchio. */
  async listHistory(limit = 50): Promise<HistoryEntry[]> {
    const tx = this.db.transaction('history', 'readonly');
    const out: HistoryEntry[] = [];
    await walkBackwards<HistoryEntry>(tx.objectStore('history'), (entry) => {
      out.push(entry);
      return out.length >= limit;
    });
    return out;
  }

  /** L'operazione che verrebbe annullata da undoLast(), se c'è. */
  async nextUndo(): Promise<HistoryEntry | null> {
    const tx = this.db.transaction('history', 'readonly');
    let found: HistoryEntry | null = null;
    await walkBackwards<HistoryEntry>(tx.objectStore('history'), (entry) => {
      if (entry.undone) return false;
      found = entry;
      return true;
    });
    return found;
  }

  async getSettings(): Promise<Settings> {
    const tx = this.db.transaction('meta', 'readonly');
    const record = (await req(tx.objectStore('meta').get('settings'))) as { value?: unknown } | undefined;
    return normalizeSettings(record?.value);
  }

  async updateSettings(patch: Partial<Settings>): Promise<Settings> {
    if (patch.inventoryMode !== undefined && patch.inventoryMode !== 'individual' && patch.inventoryMode !== 'aggregated') {
      fail('VALIDATION', 'Modalità inventario non valida.');
    }
    if (patch.defaultCondition !== undefined && !isCondition(patch.defaultCondition)) {
      fail('VALIDATION', 'Condizione predefinita non valida.');
    }
    const tx = this.db.transaction('meta', 'readwrite');
    const done = txDone(tx);
    done.catch(() => undefined);
    const record = (await req(tx.objectStore('meta').get('settings'))) as { value?: unknown } | undefined;
    const next = normalizeSettings({ ...normalizeSettings(record?.value), ...patch });
    await req(tx.objectStore('meta').put({ key: 'settings', value: next }));
    await done;
    return next;
  }

  // ---- scrittura: ogni operazione è UNA transazione + UNA voce di cronologia

  private async mutate<T>(
    action: string,
    work: (ctx: MutationCtx) => Promise<{ result: T; summary: string }>,
  ): Promise<T> {
    const tx = this.db.transaction(['inventory', 'locations', 'pending', 'history', 'meta'], 'readwrite');
    const done = txDone(tx);
    done.catch(() => undefined); // evita avvisi di rifiuto non gestito mentre si lavora
    const ctx = new MutationCtx(tx, this.now(), this.makeId);
    try {
      const { result, summary } = await work(ctx);
      const changes = ctx.changes();
      if (changes.length > 0) {
        const history = tx.objectStore('history');
        const last = await req(history.openCursor(null, 'prev'));
        const sequence = last ? Number(last.key) + 1 : 1;
        const entry: HistoryEntry = {
          id: String(sequence).padStart(10, '0'),
          at: ctx.now,
          action,
          summary,
          changes,
          undone: false,
        };
        await req(history.add(entry));
      }
      await done;
      return result;
    } catch (error) {
      try {
        tx.abort(); // annulla TUTTO: nessuna scrittura parziale
      } catch {
        /* transazione già terminata */
      }
      await done.catch(() => undefined);
      throw error;
    }
  }

  addItem(input: NewItemInput): Promise<InventoryItem[]> {
    return this.mutate('item.add', async (ctx) => {
      const items = await addItemInCtx(ctx, input);
      return { result: items, summary: `Aggiunta: ${input.cardName} (${input.setCode}) ×${input.quantity ?? 1}` };
    });
  }

  updateItem(id: string, patch: ItemPatch): Promise<InventoryItem> {
    return this.mutate('item.update', async (ctx) => {
      const current = await ctx.get<InventoryItem>('inventory', id);
      if (!current) fail('NOT_FOUND', 'Voce di inventario non trovata.');
      const settings = await ctx.settings();
      const next: InventoryItem = { ...current, ...cleanPatch(patch), updatedAt: ctx.now };
      validateItemFields(next);
      if (next.locationId !== null && !(await ctx.get('locations', next.locationId))) {
        fail('NOT_FOUND', 'La posizione indicata non esiste.');
      }
      const result = await settleItem(ctx, next, settings.inventoryMode);
      return { result, summary: `Modificata: ${next.cardName} (${next.setCode})` };
    });
  }

  moveItems(ids: readonly string[], locationId: string | null): Promise<void> {
    return this.mutate('item.move', async (ctx) => {
      if (ids.length === 0) fail('VALIDATION', 'Nessuna voce selezionata.');
      if (locationId !== null && !(await ctx.get('locations', locationId))) {
        fail('NOT_FOUND', 'La posizione di destinazione non esiste.');
      }
      const settings = await ctx.settings();
      let moved = 0;
      for (const id of new Set(ids)) {
        const current = await ctx.get<InventoryItem>('inventory', id);
        if (!current) fail('NOT_FOUND', 'Voce di inventario non trovata.', { id });
        if (current.locationId === locationId) continue;
        await settleItem(ctx, { ...current, locationId, updatedAt: ctx.now }, settings.inventoryMode);
        moved++;
      }
      return { result: undefined, summary: `Spostate ${moved} voci` };
    });
  }

  deleteItems(ids: readonly string[]): Promise<void> {
    return this.mutate('item.delete', async (ctx) => {
      if (ids.length === 0) fail('VALIDATION', 'Nessuna voce selezionata.');
      let copies = 0;
      const unique = [...new Set(ids)];
      for (const id of unique) {
        const current = await ctx.get<InventoryItem>('inventory', id);
        if (!current) fail('NOT_FOUND', 'Voce di inventario non trovata.', { id });
        copies += current.quantity;
        await ctx.remove('inventory', id);
      }
      return { result: undefined, summary: `Eliminate ${unique.length} voci (${copies} copie)` };
    });
  }

  // ---- posizioni

  async createLocation(name: string, parentId: string | null = null): Promise<LocationNode> {
    const clean = cleanLocationName(name);
    return this.mutate('location.create', async (ctx) => {
      const all = await ctx.getAll<LocationNode>('locations');
      if (parentId !== null && !all.some((location) => location.id === parentId)) {
        fail('NOT_FOUND', 'La posizione padre non esiste.');
      }
      assertNameFree(all, clean, parentId, null);
      const node: LocationNode = { id: ctx.newId(), name: clean, parentId, createdAt: ctx.now, updatedAt: ctx.now };
      await ctx.put('locations', node);
      return { result: node, summary: `Creata posizione «${clean}»` };
    });
  }

  async renameLocation(id: string, name: string): Promise<LocationNode> {
    const clean = cleanLocationName(name);
    return this.mutate('location.rename', async (ctx) => {
      const all = await ctx.getAll<LocationNode>('locations');
      const node = all.find((location) => location.id === id);
      if (!node) fail('NOT_FOUND', 'Posizione non trovata.');
      assertNameFree(all, clean, node.parentId, id);
      const renamed: LocationNode = { ...node, name: clean, updatedAt: ctx.now };
      await ctx.put('locations', renamed);
      return { result: renamed, summary: `Rinominata «${node.name}» in «${clean}»` };
    });
  }

  moveLocation(id: string, newParentId: string | null): Promise<LocationNode> {
    return this.mutate('location.move', async (ctx) => {
      const all = await ctx.getAll<LocationNode>('locations');
      const node = all.find((location) => location.id === id);
      if (!node) fail('NOT_FOUND', 'Posizione non trovata.');
      if (newParentId !== null) {
        if (!all.some((location) => location.id === newParentId)) fail('NOT_FOUND', 'La nuova posizione padre non esiste.');
        if (newParentId === id || descendantIds(all, id).has(newParentId)) {
          fail('CYCLE', 'Una posizione non può essere spostata dentro se stessa o in una sua sottoposizione.');
        }
      }
      if (node.parentId === newParentId) return { result: node, summary: `Posizione «${node.name}» già al suo posto` };
      assertNameFree(all, node.name, newParentId, id);
      const moved: LocationNode = { ...node, parentId: newParentId, updatedAt: ctx.now };
      await ctx.put('locations', moved);
      return { result: moved, summary: `Spostata posizione «${node.name}»` };
    });
  }

  deleteLocation(id: string, strategy: LocationDeleteStrategy): Promise<void> {
    return this.mutate('location.delete', async (ctx) => {
      const all = await ctx.getAll<LocationNode>('locations');
      const node = all.find((location) => location.id === id);
      if (!node) fail('NOT_FOUND', 'Posizione non trovata.');
      const children = all.filter((location) => location.parentId === id);
      const items = await ctx.getAllByIndex<InventoryItem>('inventory', 'byLocation', id);
      if (strategy === 'refuse_if_not_empty') {
        if (children.length > 0 || items.length > 0) {
          fail('LOCATION_NOT_EMPTY', 'La posizione non è vuota.', { children: children.length, items: items.length });
        }
      } else {
        const siblings = all.filter((location) => location.parentId === node.parentId && location.id !== id);
        for (const child of children) {
          if (siblings.some((sibling) => sameName(sibling.name, child.name))) {
            fail('NAME_CONFLICT', `Esiste già «${child.name}» nel livello superiore: rinominala prima di eliminare.`);
          }
        }
        const settings = await ctx.settings();
        for (const child of children) {
          await ctx.put('locations', { ...child, parentId: node.parentId, updatedAt: ctx.now });
        }
        for (const item of items) {
          await settleItem(ctx, { ...item, locationId: node.parentId, updatedAt: ctx.now }, settings.inventoryMode);
        }
      }
      await ctx.remove('locations', id);
      return { result: undefined, summary: `Eliminata posizione «${node.name}»` };
    });
  }

  // ---- Da verificare

  async addPending(input: NewPendingInput): Promise<PendingVerification> {
    if (typeof input.reason !== 'string' || typeof input.detail !== 'string') {
      fail('VALIDATION', 'Motivo e dettaglio sono obbligatori.');
    }
    const thumbnail = input.capture.thumbnail;
    if (thumbnail !== undefined && (typeof thumbnail !== 'string' || thumbnail.length > MAX_THUMBNAIL_LENGTH)) {
      fail('VALIDATION', 'Miniatura troppo grande o non valida.');
    }
    return this.mutate('pending.add', async (ctx) => {
      const entry: PendingVerification = {
        id: ctx.newId(),
        createdAt: ctx.now,
        status: 'open',
        reason: input.reason,
        detail: input.detail,
        capture: structuredClone(input.capture),
        candidates: structuredClone(input.candidates ?? []),
      };
      await ctx.put('pending', entry);
      return { result: entry, summary: `Da verificare: ${input.reason}` };
    });
  }

  /** Conferma una scansione incerta: crea la voce e chiude la richiesta nella stessa operazione. */
  resolvePendingWithItem(pendingId: string, item: NewItemInput): Promise<InventoryItem[]> {
    return this.mutate('pending.resolve', async (ctx) => {
      const entry = await ctx.get<PendingVerification>('pending', pendingId);
      if (!entry) fail('NOT_FOUND', 'Richiesta da verificare non trovata.');
      if (entry.status !== 'open') fail('VALIDATION', 'La richiesta è già stata chiusa.');
      const items = await addItemInCtx(ctx, item);
      await ctx.put('pending', {
        ...entry,
        status: 'resolved',
        resolvedAt: ctx.now,
        resolution: { itemIds: items.map((created) => created.id) },
      });
      return { result: items, summary: `Verificata: ${item.cardName} (${item.setCode})` };
    });
  }

  /** Scarta una scansione incerta in modo esplicito e annullabile. */
  discardPending(pendingId: string, note = ''): Promise<void> {
    return this.mutate('pending.discard', async (ctx) => {
      const entry = await ctx.get<PendingVerification>('pending', pendingId);
      if (!entry) fail('NOT_FOUND', 'Richiesta da verificare non trovata.');
      if (entry.status !== 'open') fail('VALIDATION', 'La richiesta è già stata chiusa.');
      await ctx.put('pending', {
        ...entry,
        status: 'discarded',
        resolvedAt: ctx.now,
        resolution: { discarded: true, note: note.trim() },
      });
      return { result: undefined, summary: 'Scartata una scansione da verificare' };
    });
  }

  // ---- Undo

  /**
   * Annulla l'ultima operazione non ancora annullata. È "sicuro" perché prima verifica
   * che ogni record toccato sia ancora esattamente come l'operazione l'aveva lasciato;
   * se qualcosa è cambiato nel frattempo rifiuta e non scrive nulla.
   */
  async undoLast(): Promise<HistoryEntry> {
    const tx = this.db.transaction(['inventory', 'locations', 'pending', 'history'], 'readwrite');
    const done = txDone(tx);
    done.catch(() => undefined);
    try {
      const history = tx.objectStore('history');
      let target: HistoryEntry | undefined;
      await walkBackwards<HistoryEntry>(history, (entry) => {
        if (entry.undone) return false;
        target = entry;
        return true;
      });
      if (!target) fail('NOTHING_TO_UNDO', 'Non ci sono operazioni da annullare.');
      const entry: HistoryEntry = target;

      const conflicts: string[] = [];
      for (const change of entry.changes) {
        const current = ((await req(tx.objectStore(change.store).get(change.id))) as unknown) ?? null;
        if (!deepEqual(current, change.after)) conflicts.push(`${change.store}:${change.id}`);
      }
      if (conflicts.length > 0) {
        fail('UNDO_CONFLICT', 'Impossibile annullare: i dati sono stati modificati dopo questa operazione.', {
          entryId: entry.id,
          conflicts,
        });
      }

      for (const change of entry.changes) {
        const store = tx.objectStore(change.store);
        if (change.before === null) await req(store.delete(change.id));
        else await req(store.put(change.before));
      }
      const updated: HistoryEntry = { ...entry, undone: true, undoneAt: this.now() };
      await req(history.put(updated));
      await done;
      return updated;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* già terminata */
      }
      await done.catch(() => undefined);
      throw error;
    }
  }

  // ---- backup / ripristino

  async exportAll(): Promise<DataSnapshot> {
    const tx = this.db.transaction(['inventory', 'locations', 'history', 'pending', 'meta'], 'readonly');
    const [inventory, locations, history, pending, settings] = await Promise.all([
      req(tx.objectStore('inventory').getAll()),
      req(tx.objectStore('locations').getAll()),
      req(tx.objectStore('history').getAll()),
      req(tx.objectStore('pending').getAll()),
      req(tx.objectStore('meta').get('settings')),
    ]);
    return {
      settings: normalizeSettings((settings as { value?: unknown } | undefined)?.value),
      inventory: inventory as InventoryItem[],
      locations: locations as LocationNode[],
      history: history as HistoryEntry[],
      pending: pending as PendingVerification[],
    };
  }

  /**
   * Sostituisce TUTTI i dati con quelli dati, in una sola transazione (o tutto o niente).
   * Restituisce lo stato precedente, letto nella stessa transazione, così chi chiama può
   * offrirlo come backup di sicurezza. Non annullabile: l'interfaccia deve chiedere conferma.
   */
  async replaceAll(next: DataSnapshot): Promise<DataSnapshot> {
    const tx = this.db.transaction(['inventory', 'locations', 'history', 'pending', 'meta'], 'readwrite');
    const done = txDone(tx);
    done.catch(() => undefined);
    try {
      const [inventory, locations, history, pending, settings] = await Promise.all([
        req(tx.objectStore('inventory').getAll()),
        req(tx.objectStore('locations').getAll()),
        req(tx.objectStore('history').getAll()),
        req(tx.objectStore('pending').getAll()),
        req(tx.objectStore('meta').get('settings')),
      ]);
      const previous: DataSnapshot = {
        settings: normalizeSettings((settings as { value?: unknown } | undefined)?.value),
        inventory: inventory as InventoryItem[],
        locations: locations as LocationNode[],
        history: history as HistoryEntry[],
        pending: pending as PendingVerification[],
      };
      const writes: Array<[string, readonly unknown[]]> = [
        ['inventory', next.inventory],
        ['locations', next.locations],
        ['history', next.history],
        ['pending', next.pending],
      ];
      for (const [name, records] of writes) {
        const store = tx.objectStore(name);
        await req(store.clear());
        for (const record of records) await req(store.put(record));
      }
      await req(tx.objectStore('meta').put({ key: 'settings', value: normalizeSettings(next.settings) }));
      await done;
      return previous;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* già terminata */
      }
      await done.catch(() => undefined);
      throw error;
    }
  }
}
