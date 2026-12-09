import type { CatalogCardInfo, CatalogLookup, CatalogPrint } from '../domain/identify';
import { normalizeText, similarity } from '../domain/text';
import { req, txDone } from '../storage/idb';
import type { CatalogCardRecord, CatalogPrintRecord, ParsedCatalog } from './parse';

export interface CatalogMeta {
  importedAt: number;
  source: 'online' | 'file';
  cardCount: number;
  printCount: number;
  languages: string[];
}

interface NameIndexEntry {
  card: CatalogCardInfo;
  names: string[];
}

/** Catalogo locale in IndexedDB. Implementa CatalogLookup per l'identificazione. */
export class CatalogStore implements CatalogLookup {
  private readonly db: IDBDatabase;
  private index: NameIndexEntry[] | null = null;

  constructor(db: IDBDatabase) {
    this.db = db;
  }

  async getMeta(): Promise<CatalogMeta | null> {
    const tx = this.db.transaction('catalog_meta', 'readonly');
    const rec = (await req(tx.objectStore('catalog_meta').get('info'))) as { value: CatalogMeta } | undefined;
    return rec?.value ?? null;
  }

  /**
   * Sostituisce il catalogo in una sola transazione: se qualcosa va storto il catalogo
   * precedente resta com'era. I record vengono scritti prima della conferma.
   */
  async replace(parsed: ParsedCatalog, source: CatalogMeta['source']): Promise<CatalogMeta> {
    if (parsed.cards.length === 0 || parsed.prints.length === 0) {
      throw new Error('Il catalogo importato è vuoto: operazione annullata, catalogo precedente intatto.');
    }
    const tx = this.db.transaction(['catalog_cards', 'catalog_prints', 'catalog_meta'], 'readwrite');
    const done = txDone(tx);
    done.catch(() => undefined);
    try {
      const cards = tx.objectStore('catalog_cards');
      const prints = tx.objectStore('catalog_prints');
      cards.clear();
      prints.clear();
      for (const card of parsed.cards) cards.put(card);
      for (const print of parsed.prints) prints.put(print);
      const languages = new Set<string>();
      for (const card of parsed.cards) for (const key of Object.keys(card.names)) languages.add(key);
      const meta: CatalogMeta = {
        importedAt: Date.now(),
        source,
        cardCount: parsed.cards.length,
        printCount: parsed.prints.length,
        languages: [...languages].sort(),
      };
      tx.objectStore('catalog_meta').put({ key: 'info', value: meta });
      await done;
      this.index = null;
      return meta;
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

  async findPrintsByKey(key: string): Promise<CatalogPrint[]> {
    const tx = this.db.transaction('catalog_prints', 'readonly');
    const rows = (await req(tx.objectStore('catalog_prints').index('byKey').getAll(key))) as CatalogPrintRecord[];
    return rows.map((r) => ({ cardId: r.cardId, setName: r.setName, setCode: r.setCode, rarity: r.rarity, rarityCode: r.rarityCode }));
  }

  async getCard(id: number): Promise<CatalogCardInfo | undefined> {
    const tx = this.db.transaction('catalog_cards', 'readonly');
    return (await req(tx.objectStore('catalog_cards').get(id))) as CatalogCardRecord | undefined;
  }

  private async loadIndex(): Promise<NameIndexEntry[]> {
    if (this.index) return this.index;
    const tx = this.db.transaction('catalog_cards', 'readonly');
    const all = (await req(tx.objectStore('catalog_cards').getAll())) as CatalogCardRecord[];
    this.index = all.map((card) => ({
      card,
      names: Object.values(card.names).filter((n): n is string => typeof n === 'string').map(normalizeText),
    }));
    return this.index;
  }

  async searchByName(normalizedName: string, limit: number): Promise<CatalogCardInfo[]> {
    if (normalizedName.length < 3) return [];
    const index = await this.loadIndex();
    const scored: Array<{ card: CatalogCardInfo; score: number }> = [];
    for (const entry of index) {
      let best = 0;
      for (const name of entry.names) {
        if (name === normalizedName) best = Math.max(best, 1);
        else if (name.includes(normalizedName)) best = Math.max(best, 0.9);
        else if (Math.abs(name.length - normalizedName.length) <= 6) best = Math.max(best, similarity(name, normalizedName));
      }
      if (best >= 0.6) scored.push({ card: entry.card, score: best });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.card);
  }
}
