// Suite eseguita DENTRO Chrome contro IndexedDB reale. Vedi scripts/run-browser-tests.mjs.
import { deleteDatabase, openDatabase } from '../../src/storage/idb';
import { Repo, RepoError, locationPath, type NewItemInput, type RepoErrorCode } from '../../src/storage/repo';

type TestFn = (ctx: { repo: Repo; clock: { t: number }; db: string }) => Promise<void>;
const tests: Array<{ name: string; fn: TestFn }> = [];
const test = (name: string, fn: TestFn): void => void tests.push({ name, fn });

function eq(actual: unknown, expected: unknown, label = ''): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label} atteso ${b}, ottenuto ${a}`);
}
function ok(value: unknown, label: string): void {
  if (!value) throw new Error(`Asserzione fallita: ${label}`);
}
async function rejects(promise: Promise<unknown>, code: RepoErrorCode): Promise<void> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RepoError && error.code === code) return;
    throw new Error(`Atteso errore ${code}, ottenuto ${String(error)}`);
  }
  throw new Error(`Atteso errore ${code}, ma l'operazione è riuscita`);
}

const dragon = (over: Partial<NewItemInput> = {}): NewItemInput => ({
  cardId: 1, cardName: 'Test Dragon', setCode: 'tst-en001', setName: 'Test Set',
  rarity: 'Ultra Rare', rarityCode: '(UR)', language: 'en', edition: 'first', condition: 'NM', ...over,
});

test('aggiunta in modalità aggregata fonde le voci identiche', async ({ repo }) => {
  await repo.addItem(dragon({ quantity: 2 }));
  await repo.addItem(dragon({ quantity: 3 }));
  const items = await repo.listItems();
  eq(items.length, 1, 'una sola voce');
  eq(items[0]?.quantity, 5, 'quantità');
  eq(items[0]?.setCode, 'TST-EN001', 'codice normalizzato');
});

test('condizione diversa = voce diversa', async ({ repo }) => {
  await repo.addItem(dragon());
  await repo.addItem(dragon({ condition: 'PL' }));
  eq((await repo.listItems()).length, 2);
});

test('modalità individuale: una voce per copia', async ({ repo }) => {
  await repo.updateSettings({ inventoryMode: 'individual' });
  const created = await repo.addItem(dragon({ quantity: 3 }));
  eq(created.length, 3);
  const items = await repo.listItems();
  eq(items.length, 3);
  ok(items.every((i) => i.quantity === 1), 'quantità 1 ciascuna');
});

test('validazione: nessuna scrittura e nessuna cronologia se rifiutata', async ({ repo }) => {
  await rejects(repo.addItem(dragon({ quantity: 0 })), 'VALIDATION');
  await rejects(repo.addItem(dragon({ quantity: 1.5 })), 'VALIDATION');
  await rejects(repo.addItem(dragon({ language: 'xx' as never })), 'VALIDATION');
  await rejects(repo.addItem(dragon({ condition: 'XX' as never })), 'VALIDATION');
  await rejects(repo.addItem(dragon({ locationId: 'inesistente' })), 'NOT_FOUND');
  eq((await repo.listItems()).length, 0);
  eq((await repo.listHistory()).length, 0);
});

test('Undo di un\'aggiunta e ripristino ordinato', async ({ repo }) => {
  await repo.addItem(dragon());
  const undone = await repo.undoLast();
  eq(undone.undone, true);
  eq((await repo.listItems()).length, 0);
  await rejects(repo.undoLast(), 'NOTHING_TO_UNDO');
});

test('Undo in ordine inverso (LIFO) su più operazioni', async ({ repo }) => {
  const [a] = await repo.addItem(dragon({ quantity: 1 }));
  await repo.updateItem((a as { id: string }).id, { quantity: 4 });
  await repo.updateItem((a as { id: string }).id, { notes: 'nota' });
  await repo.undoLast();
  eq((await repo.listItems())[0]?.notes, '');
  eq((await repo.listItems())[0]?.quantity, 4);
  await repo.undoLast();
  eq((await repo.listItems())[0]?.quantity, 1);
  await repo.undoLast();
  eq((await repo.listItems()).length, 0);
});

test('Undo di una fusione ripristina entrambe le voci', async ({ repo }) => {
  await repo.addItem(dragon({ condition: 'PL', quantity: 2 }));
  const [nm] = await repo.addItem(dragon({ condition: 'NM', quantity: 1 }));
  // porto la NM a PL: si fonde con la PL esistente
  await repo.updateItem((nm as { id: string }).id, { condition: 'PL' });
  let items = await repo.listItems();
  eq(items.length, 1);
  eq(items[0]?.quantity, 3);
  await repo.undoLast();
  items = await repo.listItems();
  eq(items.length, 2);
  eq(items.map((i) => `${i.condition}:${i.quantity}`).sort(), ['NM:1', 'PL:2']);
});

test('Undo rifiutato se i dati sono cambiati dopo (UNDO_CONFLICT) e nulla viene scritto', async ({ repo, db }) => {
  const [a] = await repo.addItem(dragon({ quantity: 1 }));
  const id = (a as { id: string }).id;
  await repo.updateItem(id, { quantity: 2 });
  // modifica "esterna" che aggira la cronologia: simula un'altra scheda/dato alterato
  const raw = await openDatabase(db);
  const tx = raw.transaction('inventory', 'readwrite');
  const store = tx.objectStore('inventory');
  const rec = await new Promise<Record<string, unknown>>((res) => {
    const r = store.get(id);
    r.onsuccess = () => res(r.result as Record<string, unknown>);
  });
  store.put({ ...rec, quantity: 99 });
  await new Promise<void>((res) => (tx.oncomplete = () => res()));
  raw.close();
  await rejects(repo.undoLast(), 'UNDO_CONFLICT');
  eq((await repo.listItems())[0]?.quantity, 99, 'dato intatto');
  eq((await repo.nextUndo())?.summary.startsWith('Modificata'), true, 'voce ancora annullabile');
});

test('posizioni gerarchiche: percorso, nomi duplicati, cicli', async ({ repo }) => {
  const box = await repo.createLocation('Scatola 1');
  const binder = await repo.createLocation('Raccoglitore A', box.id);
  const page = await repo.createLocation('Pagina 3', binder.id);
  eq(locationPath(await repo.listLocations(), page.id), ['Scatola 1', 'Raccoglitore A', 'Pagina 3']);
  await rejects(repo.createLocation('scatola 1'), 'NAME_CONFLICT');
  await rejects(repo.createLocation('a/b'), 'VALIDATION');
  await rejects(repo.moveLocation(box.id, page.id), 'CYCLE');
  await rejects(repo.moveLocation(box.id, box.id), 'CYCLE');
  await repo.moveLocation(page.id, box.id);
  eq(locationPath(await repo.listLocations(), page.id), ['Scatola 1', 'Pagina 3']);
});

test('spostamento voci e Undo', async ({ repo }) => {
  const loc = await repo.createLocation('Scatola 1');
  const [a] = await repo.addItem(dragon());
  await repo.moveItems([(a as { id: string }).id], loc.id);
  eq((await repo.listItems())[0]?.locationId, loc.id);
  await repo.undoLast();
  eq((await repo.listItems())[0]?.locationId, null);
});

test('eliminazione posizione: rifiuta se non vuota', async ({ repo }) => {
  const loc = await repo.createLocation('Scatola 1');
  await repo.addItem(dragon({ locationId: loc.id }));
  await rejects(repo.deleteLocation(loc.id, 'refuse_if_not_empty'), 'LOCATION_NOT_EMPTY');
  eq((await repo.listLocations()).length, 1);
});

test('eliminazione posizione con spostamento e Undo completo (gerarchia, contenuti, timestamp)', async ({ repo, clock }) => {
  clock.t = 1000;
  const root = await repo.createLocation('Root');
  const mid = await repo.createLocation('Mid', root.id);
  const leaf = await repo.createLocation('Leaf', mid.id);
  const [it] = await repo.addItem(dragon({ locationId: mid.id }));
  const beforeLocs = JSON.stringify((await repo.listLocations()).sort((a, b) => a.id.localeCompare(b.id)));
  const beforeItem = JSON.stringify(await repo.getItem((it as { id: string }).id));
  clock.t = 5000;
  await repo.deleteLocation(mid.id, 'move_contents_to_parent');
  const locs = await repo.listLocations();
  eq(locs.length, 2);
  eq(locs.find((l) => l.id === leaf.id)?.parentId, root.id);
  eq((await repo.getItem((it as { id: string }).id))?.locationId, root.id);
  await repo.undoLast();
  eq(JSON.stringify((await repo.listLocations()).sort((a, b) => a.id.localeCompare(b.id))), beforeLocs, 'posizioni identiche');
  eq(JSON.stringify(await repo.getItem((it as { id: string }).id)), beforeItem, 'voce identica, timestamp originale');
});

test('Da verificare: risoluzione crea voce e chiude la richiesta in un\'unica operazione annullabile', async ({ repo }) => {
  const p = await repo.addPending({ reason: 'codice_ambiguo', detail: 'x', capture: { setCodeText: 'CLS-EN010' }, candidates: [{ cardId: 4, name: 'Twin Alpha' }] });
  eq((await repo.listPending('open')).length, 1);
  await repo.resolvePendingWithItem(p.id, dragon({ cardId: 4, cardName: 'Twin Alpha', setCode: 'CLS-EN010' }));
  eq((await repo.listPending('open')).length, 0);
  eq((await repo.listItems()).length, 1);
  await rejects(repo.resolvePendingWithItem(p.id, dragon()), 'VALIDATION');
  await repo.undoLast();
  eq((await repo.listPending('open')).length, 1);
  eq((await repo.listItems()).length, 0);
});

test('Da verificare: scarto esplicito e annullabile, miniatura enorme rifiutata', async ({ repo }) => {
  const p = await repo.addPending({ reason: 'confidenza_bassa', detail: 'x', capture: {} });
  await repo.discardPending(p.id, 'carta non Yu-Gi-Oh');
  eq((await repo.listPending('discarded')).length, 1);
  await repo.undoLast();
  eq((await repo.listPending('open')).length, 1);
  await rejects(repo.addPending({ reason: 'r', detail: 'd', capture: { thumbnail: 'x'.repeat(300_001) } }), 'VALIDATION');
});

test('transazione atomica: un errore a metà non lascia scritture parziali', async ({ repo }) => {
  const [a] = await repo.addItem(dragon());
  const [b] = await repo.addItem(dragon({ cardId: 2, cardName: 'Test Mage', setCode: 'TST-EN002', rarity: 'Common' }));
  const before = JSON.stringify((await repo.listItems()).sort((x, y) => x.id.localeCompare(y.id)));
  const histBefore = (await repo.listHistory()).length;
  await rejects(repo.deleteItems([(a as { id: string }).id, 'inesistente', (b as { id: string }).id]), 'NOT_FOUND');
  eq(JSON.stringify((await repo.listItems()).sort((x, y) => x.id.localeCompare(y.id))), before);
  eq((await repo.listHistory()).length, histBefore);
});

test('eliminazione voci e Undo', async ({ repo }) => {
  const [a] = await repo.addItem(dragon({ quantity: 7 }));
  await repo.deleteItems([(a as { id: string }).id]);
  eq((await repo.listItems()).length, 0);
  await repo.undoLast();
  eq((await repo.listItems())[0]?.quantity, 7);
});

test('backup: esporta, sostituisce tutto e restituisce lo stato precedente', async ({ repo }) => {
  const loc = await repo.createLocation('Scatola 1');
  await repo.addItem(dragon({ locationId: loc.id, quantity: 2 }));
  await repo.updateSettings({ defaultCondition: 'EX' });
  const snapshot = JSON.parse(JSON.stringify(await repo.exportAll()));
  await repo.addItem(dragon({ cardId: 2, cardName: 'Test Mage', setCode: 'TST-EN002', rarity: 'Common' }));
  await repo.createLocation('Altra');
  const previous = await repo.replaceAll(snapshot);
  eq(previous.inventory.length, 2, 'stato precedente restituito');
  eq(previous.locations.length, 2);
  const after = JSON.parse(JSON.stringify(await repo.exportAll()));
  eq(after.inventory.length, 1);
  eq(after.locations.length, 1);
  eq(after.settings.defaultCondition, 'EX');
  eq(JSON.stringify(after.inventory), JSON.stringify(snapshot.inventory));
  // e si può tornare indietro ripristinando lo stato precedente
  await repo.replaceAll(previous);
  eq((await repo.listItems()).length, 2);
});

test('persistenza: i dati sopravvivono alla chiusura e riapertura del database', async ({ repo, db }) => {
  await repo.addItem(dragon({ quantity: 4 }));
  repo.close();
  const reopened = new Repo(await openDatabase(db));
  eq((await reopened.listItems())[0]?.quantity, 4);
  reopened.close();
});

test('Undo dopo riapertura funziona (la cronologia è persistente)', async ({ db }) => {
  const first = new Repo(await openDatabase(db));
  await first.addItem(dragon());
  first.close();
  const second = new Repo(await openDatabase(db));
  await second.undoLast();
  eq((await second.listItems()).length, 0);
  second.close();
});

export async function runAll(): Promise<{ passed: number; failed: Array<{ name: string; error: string }> }> {
  const failed: Array<{ name: string; error: string }> = [];
  let passed = 0;
  for (const { name, fn } of tests) {
    const dbName = `test-${Math.random().toString(36).slice(2)}`;
    const clock = { t: 1_700_000_000_000 };
    let counter = 0;
    const repo = new Repo(await openDatabase(dbName), { now: () => clock.t, newId: () => `id${String(++counter).padStart(4, '0')}` });
    try {
      await fn({ repo, clock, db: dbName });
      passed++;
    } catch (error) {
      failed.push({ name, error: error instanceof Error ? error.message : String(error) });
    } finally {
      try { repo.close(); } catch { /* già chiuso */ }
      await deleteDatabase(dbName);
    }
  }
  return { passed, failed };
}
