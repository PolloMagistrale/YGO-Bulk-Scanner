export const DB_NAME = 'ygo-web-scanner';
export const DB_VERSION = 2;

/** Aspetta il risultato di una richiesta IndexedDB. */
export function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Richiesta IndexedDB fallita.'));
  });
}

/** Si risolve quando la transazione è confermata, si rifiuta se fallisce o viene annullata. */
export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Transazione IndexedDB fallita.'));
    tx.onabort = () => reject(tx.error ?? new Error('Transazione IndexedDB annullata.'));
  });
}

/** Scorre uno store dal record più recente al più vecchio. `visit` ritorna true per fermarsi. */
export async function walkBackwards<T>(store: IDBObjectStore, visit: (value: T) => boolean): Promise<void> {
  const request = store.openCursor(null, 'prev');
  const step = (): Promise<IDBCursorWithValue | null> =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Lettura IndexedDB fallita.'));
    });
  let cursor = await step();
  while (cursor) {
    if (visit(cursor.value as T)) return;
    const next = step(); // il gestore va impostato prima che l'evento successivo arrivi
    cursor.continue();
    cursor = await next;
  }
}

function migrate(db: IDBDatabase, oldVersion: number): void {
  if (oldVersion < 1) {
    const inventory = db.createObjectStore('inventory', { keyPath: 'id' });
    inventory.createIndex('byLocation', 'locationId');
    inventory.createIndex('byCard', 'cardId');
    db.createObjectStore('locations', { keyPath: 'id' });
    db.createObjectStore('history', { keyPath: 'id' });
    const pending = db.createObjectStore('pending', { keyPath: 'id' });
    pending.createIndex('byStatus', 'status');
    db.createObjectStore('meta', { keyPath: 'key' });
  }
  if (oldVersion < 2) {
    // Catalogo scaricato (si può sempre riscaricare; non fa parte del backup utente).
    db.createObjectStore('catalog_cards', { keyPath: 'id' });
    const prints = db.createObjectStore('catalog_prints', { keyPath: 'pk' });
    prints.createIndex('byKey', 'key');
    db.createObjectStore('catalog_meta', { keyPath: 'key' });
  }
  // Versioni future: aggiungere qui `if (oldVersion < 3) { ... }` senza mai toccare i blocchi precedenti.
}

export function openDatabase(name: string = DB_NAME, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = (event) => migrate(request.result, event.oldVersion);
    request.onsuccess = () => {
      const db = request.result;
      // Se un'altra scheda deve aggiornare lo schema, questa connessione si chiude invece di bloccarla.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Impossibile aprire il database.'));
  });
}

export function deleteDatabase(name: string, factory: IDBFactory = indexedDB): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Impossibile eliminare il database.'));
  });
}
