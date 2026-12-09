import type { Condition } from './conditions';
import type { Identification } from './identify';
import type { Language } from './languages';
import type { Edition } from './model';
import type { NewItemInput } from '../storage/repo';

export type Identified = Extract<Identification, { status: 'identified' }>;

export interface Choices {
  language: Language | null;
  rarity: string | null;
  edition: Edition;
  condition: Condition;
  quantity: number;
  locationId: string | null;
  notes?: string;
}

/**
 * True se per salvare NON serve alcuna scelta dell'utente: lingua nota dal codice e rarità
 * univoca. Solo allora l'aggiunta può essere automatica; negli altri casi serve conferma.
 */
export function canAutoSave(id: Identified): boolean {
  return !id.needsLanguageChoice && !id.needsRarityChoice;
}

/** Predisposizione delle scelte dai dati dell'identificazione (nessun valore incerto viene preimpostato). */
export function initialChoices(
  id: Identified,
  defaults: { condition: Condition; locationId: string | null; edition?: Edition | null },
): Choices {
  return {
    language: id.language.value,
    rarity: id.rarity.suggested,
    edition: defaults.edition ?? 'unknown',
    condition: defaults.condition,
    quantity: 1,
    locationId: defaults.locationId,
  };
}

export type BuildResult = { ok: true; input: NewItemInput } | { ok: false; missing: string[] };

/** Costruisce la voce da salvare, rifiutando se manca una scelta obbligatoria. */
export function buildItemInput(id: Identified, c: Choices): BuildResult {
  const missing: string[] = [];
  if (c.language === null) missing.push('lingua');
  if (c.rarity === null) missing.push('rarità');
  if (missing.length > 0) return { ok: false, missing };
  const print = id.prints.find((p) => p.rarity === c.rarity);
  return {
    ok: true,
    input: {
      cardId: id.card.id,
      cardName: id.card.names.en,
      setCode: id.setCode.printed,
      setName: print?.setName ?? id.prints[0]?.setName ?? '',
      rarity: c.rarity as string,
      rarityCode: print?.rarityCode ?? '',
      language: c.language as Language,
      edition: c.edition,
      condition: c.condition,
      quantity: c.quantity,
      locationId: c.locationId,
      notes: c.notes ?? '',
    },
  };
}
