// Catalogo di PROVA, interamente fittizio: nomi e codici non sono dati reali di YGOPRODeck.
import type { CatalogCardInfo, CatalogLookup, CatalogPrint } from '../../src/domain/identify';
import { parseSetCode } from '../../src/domain/setCode';
import { normalizeText, similarity } from '../../src/domain/text';

export const CARDS: CatalogCardInfo[] = [
  { id: 1, names: { en: 'Test Dragon', it: 'Drago di Prova', fr: "Dragon d'Essai" }, artworkCount: 2 },
  { id: 2, names: { en: 'Test Mage' }, artworkCount: 1 },
  { id: 3, names: { en: 'Test Speed Duelist' }, artworkCount: 1 },
  { id: 4, names: { en: 'Twin Alpha' }, artworkCount: 1 },
  { id: 5, names: { en: 'Twin Beta' }, artworkCount: 1 },
];

export const PRINTS: CatalogPrint[] = [
  { cardId: 1, setName: 'Test Set', setCode: 'TST-EN001', rarity: 'Ultra Rare', rarityCode: '(UR)' },
  { cardId: 1, setName: 'Test Set', setCode: 'TST-EN001', rarity: 'Secret Rare', rarityCode: '(ScR)' },
  { cardId: 2, setName: 'Test Set', setCode: 'TST-EN002', rarity: 'Common', rarityCode: '(C)' },
  { cardId: 2, setName: 'Old Set', setCode: 'OLD-005', rarity: 'Common', rarityCode: '(C)' },
  { cardId: 3, setName: 'Speed Test', setCode: 'SBT1-ENC09', rarity: 'Common', rarityCode: '(C)' },
  { cardId: 4, setName: 'Clash Set', setCode: 'CLS-EN010', rarity: 'Rare', rarityCode: '(R)' },
  { cardId: 5, setName: 'Clash Set', setCode: 'CLS-EN010', rarity: 'Rare', rarityCode: '(R)' },
];

export function makeCatalog(cards: CatalogCardInfo[] = CARDS, prints: CatalogPrint[] = PRINTS): CatalogLookup {
  return {
    async findPrintsByKey(key) {
      return prints.filter((print) => parseSetCode(print.setCode)?.key === key);
    },
    async getCard(id) {
      return cards.find((card) => card.id === id);
    },
    async searchByName(normalizedName, limit) {
      return cards
        .filter((card) =>
          Object.values(card.names).some(
            (name) =>
              typeof name === 'string' &&
              (normalizeText(name).includes(normalizedName) || similarity(name, normalizedName) >= 0.5),
          ),
        )
        .slice(0, limit);
    },
  };
}
