import type { Condition } from '../domain/conditions';
import { identify, type CatalogLookup } from '../domain/identify';
import type { Edition, InventoryItem, PendingVerification } from '../domain/model';
import { buildItemInput, canAutoSave, initialChoices, type Identified } from '../domain/toItem';
import type { Repo } from '../storage/repo';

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
  | { kind: 'added'; items: InventoryItem[]; label: string }
  /** Identificata, ma lingua o rarità vanno scelte dall'utente: nulla è stato salvato. */
  | { kind: 'confirm'; identified: Identified; edition: Edition | null }
  /** Non identificata con certezza: salvata in "Da verificare". */
  | { kind: 'pending'; pending: PendingVerification };

export interface PipelineDeps {
  repo: Repo;
  catalog: CatalogLookup;
  defaultCondition: Condition;
  locationId: string | null;
}

/**
 * Unico punto in cui una lettura diventa inventario o "Da verificare".
 * Garanzia: una lettura non produce MAI una voce di inventario se l'identificazione non è
 * certa e completa; in quel caso finisce in 'confirm' (serve una scelta) o in 'pending'.
 */
export async function handleReading(reading: Reading, deps: PipelineDeps): Promise<Outcome> {
  const result = await identify(
    { setCodeText: reading.setCodeText, setCodeConfidence: reading.setCodeConfidence, nameText: reading.nameText, source: reading.source },
    deps.catalog,
  );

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
  const items = await deps.repo.addItem(built.input);
  return { kind: 'added', items, label: `${built.input.cardName} (${built.input.setCode})` };
}
