import type { Condition } from './conditions';
import type { Language } from './languages';

export const EDITIONS = ['first', 'unlimited', 'limited', 'unknown'] as const;
export type Edition = (typeof EDITIONS)[number];

export const EDITION_LABELS: Readonly<Record<Edition, string>> = {
  first: '1ª edizione',
  unlimited: 'Unlimited',
  limited: 'Limited',
  unknown: 'Non indicata',
};

/**
 * Una voce di inventario. I dati della carta (nome, set, rarità) sono COPIATI qui dal
 * catalogo: un aggiornamento del catalogo non può quindi alterare l'inventario.
 */
export interface InventoryItem {
  id: string;
  cardId: number;
  cardName: string;
  /** Codice come stampato sulla carta (es. "LOB-IT001"). */
  setCode: string;
  setName: string;
  rarity: string;
  rarityCode: string;
  language: Language;
  edition: Edition;
  condition: Condition;
  quantity: number;
  locationId: string | null;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface LocationNode {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
}

export type InventoryMode = 'individual' | 'aggregated';

export interface Settings {
  inventoryMode: InventoryMode;
  defaultCondition: Condition;
}

export const DEFAULT_SETTINGS: Settings = {
  inventoryMode: 'aggregated',
  defaultCondition: 'NM',
};

export type ChangeStore = 'inventory' | 'locations' | 'pending';

/** Stato di un record prima e dopo un'operazione (null = non esiste). Base dell'Undo. */
export interface RecordChange {
  store: ChangeStore;
  id: string;
  before: unknown | null;
  after: unknown | null;
}

export interface HistoryEntry {
  /** Numero progressivo a 10 cifre: l'ordine alfabetico è l'ordine cronologico. */
  id: string;
  at: number;
  action: string;
  summary: string;
  changes: RecordChange[];
  undone: boolean;
  undoneAt?: number;
}

export interface PendingCandidate {
  cardId: number;
  name: string;
  setCode?: string;
  setName?: string;
  rarity?: string;
}

export type PendingStatus = 'open' | 'resolved' | 'discarded';

/** Una scansione non identificata con certezza: sezione "Da verificare". */
export interface PendingVerification {
  id: string;
  createdAt: number;
  status: PendingStatus;
  reason: string;
  detail: string;
  capture: {
    setCodeText?: string;
    setCodeConfidence?: number;
    nameText?: string;
    /** Miniatura come data URL, così il backup JSON la contiene. */
    thumbnail?: string;
  };
  candidates: PendingCandidate[];
  resolvedAt?: number;
  resolution?: { itemIds: string[] } | { discarded: true; note: string };
}
