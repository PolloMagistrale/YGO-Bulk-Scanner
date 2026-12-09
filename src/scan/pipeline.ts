import type { Condition } from '../domain/conditions';
import { identify, type CatalogLookup, type Identification } from '../domain/identify';
import type { Edition, InventoryItem, PendingVerification } from '../domain/model';
import { buildItemInput, canAutoSave, initialChoices, type Identified } from '../domain/toItem';
import type { NewItemInput, Repo } from '../storage/repo';

export interface Reading {
  setCodeText: string;
  setCodeConfidence: number;
  nameText: string;
  edition: Edition | null;
  source: 'ocr' | 'manual';
  /** Miniatura come data URL (solo da fotocamera). */
  thumbnail?: string;
  rawText?: string;
}

export type Outcome =
  | { kind: 'added'; items: InventoryItem[]; label: string; input: NewItemInput; key: string }
  /**
   * Stessa stampa dell'ultima aggiunta: NON è stata aggiunta. Chi chiama chiede all'utente
   * quante copie (+1, +2, +3…) e poi salva con `repo.addItem({ ...input, quantity })`.
   */
  | { kind: 'duplicate'; input: NewItemInput; label: string; key: string }
  /** Identificata, ma lingua o rarità vanno scelte dall'utente: nulla è stato salvato. */
  | { kind: 'confirm'; identified: Identified; edition: Edition | null }
  /** Non identificata con certezza: salvata in "Da verificare". */
  | { kind: 'pending'; pending: PendingVerification };

export interface PipelineDeps {
  repo: Repo;
  catalog: CatalogLookup;
  defaultCondition: Condition;
  locationId: string | null;
  /** Chiave (vedi `printKeyOf`) dell'ultima carta aggiunta in questa sessione, per riconoscere le copie ripetute. */
  lastKey?: string | null;
}

/** Identifica una stessa stampa nella stessa lingua e rarità. */
export function printKeyOf(input: Pick<NewItemInput, 'setCode' | 'rarity' | 'language'>): string {
  return `${input.setCode}|${input.rarity}|${input.language}`;
}

export function identifyReading(reading: Reading, catalog: CatalogLookup): Promise<Identification> {
  return identify(
    { setCodeText: reading.setCodeText, setCodeConfidence: reading.setCodeConfidence, nameText: reading.nameText, source: reading.source },
    catalog,
  );
}

/**
 * Unico punto in cui una lettura diventa inventario o "Da verificare".
 * Garanzia: una lettura non produce MAI una voce di inventario se l'identificazione non è
 * certa e completa; in quel caso finisce in 'confirm' (serve una scelta) o in 'pending'.
 */
export async function commitReading(reading: Reading, result: Identification, deps: PipelineDeps): Promise<Outcome> {
  if (result.status === 'needs_review') {
    const pending = await deps.repo.addPending({
      reason: result.reason,
      detail: result.detail,
      capture: {
        setCodeText: reading.setCodeText || undefined,
        setCodeConfidence: reading.setCodeText ? reading.setCodeConfidence : undefined,
        nameText: reading.nameText || undefined,
        thumbnail: reading.thumbnail,
      },
      candidates: result.candidates.map((c) => ({ cardId: c.cardId, name: c.name })),
    });
    return { kind: 'pending', pending };
  }

  if (!canAutoSave(result)) return { kind: 'confirm', identified: result, edition: reading.edition };

  const built = buildItemInput(result, initialChoices(result, { condition: deps.defaultCondition, locationId: deps.locationId, edition: reading.edition }));
  if (!built.ok) return { kind: 'confirm', identified: result, edition: reading.edition };
  const key = printKeyOf(built.input);
  const label = `${built.input.cardName} (${built.input.setCode})`;
  if (deps.lastKey && deps.lastKey === key) return { kind: 'duplicate', input: built.input, label, key };
  const items = await deps.repo.addItem(built.input);
  return { kind: 'added', items, label, input: built.input, key };
}

export async function handleReading(reading: Reading, deps: PipelineDeps): Promise<Outcome> {
  return commitReading(reading, await identifyReading(reading, deps.catalog), deps);
}
