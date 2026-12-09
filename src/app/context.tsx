import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CatalogStore, type CatalogMeta } from '../catalog/store';
import { DEFAULT_SETTINGS, type HistoryEntry, type InventoryItem, type LocationNode, type PendingVerification, type Settings } from '../domain/model';
import { openDatabase } from '../storage/idb';
import { Repo, RepoError } from '../storage/repo';

export interface Data {
  items: InventoryItem[];
  locations: LocationNode[];
  pending: PendingVerification[];
  history: HistoryEntry[];
  settings: Settings;
  nextUndo: HistoryEntry | null;
  catalogMeta: CatalogMeta | null;
}

export type RunResult<T> = { ok: true; value: T } | { ok: false };

export interface ToastAction {
  label: string;
  run: () => Promise<void>;
}

export interface AppCtx {
  repo: Repo;
  catalog: CatalogStore;
  data: Data;
  refresh: () => Promise<void>;
  toast: (message: string, action?: ToastAction, kind?: 'ok' | 'error') => void;
  /** Esegue un'azione mostrando gli errori; `ok` distingue sempre successo e fallimento. */
  run: <T>(work: () => Promise<T>) => Promise<RunResult<T>>;
  /** Posizione in cui finiscono le carte scansionate. */
  scanLocationId: string | null;
  setScanLocationId: (id: string | null) => void;
  persisted: boolean | null;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const value = useContext(Ctx);
  if (!value) throw new Error('useApp fuori da AppProvider');
  return value;
}

const EMPTY: Data = { items: [], locations: [], pending: [], history: [], settings: DEFAULT_SETTINGS, nextUndo: null, catalogMeta: null };

export function errorText(error: unknown): string {
  if (error instanceof RepoError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Errore sconosciuto.';
}

interface ToastState {
  id: number;
  message: string;
  action?: ToastAction;
  kind: 'ok' | 'error';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<{ repo: Repo; catalog: CatalogStore } | { error: string } | null>(null);
  const [data, setData] = useState<Data>(EMPTY);
  const [toastState, setToastState] = useState<ToastState | null>(null);
  const [scanLocationId, setScanLocationId] = useState<string | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const toastId = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof indexedDB === 'undefined') throw new Error('Questo browser non supporta IndexedDB: i dati non possono essere salvati.');
        const db = await openDatabase();
        if (cancelled) return;
        setBoot({ repo: new Repo(db), catalog: new CatalogStore(db) });
        try {
          setPersisted((await navigator.storage?.persist?.()) ?? null);
        } catch {
          setPersisted(null);
        }
      } catch (error) {
        if (!cancelled) setBoot({ error: errorText(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const ready = boot && !('error' in boot) ? boot : null;

  const refresh = useCallback(async () => {
    if (!ready) return;
    const [items, locations, pending, history, settings, nextUndo, catalogMeta] = await Promise.all([
      ready.repo.listItems(),
      ready.repo.listLocations(),
      ready.repo.listPending('open'),
      ready.repo.listHistory(50),
      ready.repo.getSettings(),
      ready.repo.nextUndo(),
      ready.catalog.getMeta(),
    ]);
    setData({ items, locations, pending, history, settings, nextUndo, catalogMeta });
  }, [ready]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toast = useCallback((message: string, action?: ToastAction, kind: 'ok' | 'error' = 'ok') => {
    window.clearTimeout(timer.current);
    toastId.current += 1;
    setToastState({ id: toastId.current, message, action, kind });
    timer.current = window.setTimeout(() => setToastState(null), kind === 'error' ? 9000 : 6000);
  }, []);

  const run = useCallback(
    async <T,>(work: () => Promise<T>): Promise<RunResult<T>> => {
      try {
        const value = await work();
        await refresh();
        return { ok: true, value };
      } catch (error) {
        toast(errorText(error), undefined, 'error');
        await refresh().catch(() => undefined);
        return { ok: false };
      }
    },
    [refresh, toast],
  );

  const value = useMemo<AppCtx | null>(
    () => (ready ? { repo: ready.repo, catalog: ready.catalog, data, refresh, toast, run, scanLocationId, setScanLocationId, persisted } : null),
    [ready, data, refresh, toast, run, scanLocationId, persisted],
  );

  if (boot && 'error' in boot) {
    return (
      <main className="fatal">
        <h1>Impossibile avviare l'archivio</h1>
        <p>{boot.error}</p>
        <p>Se stai usando la navigazione privata o hai bloccato i dati del sito, riapri l'app in una finestra normale.</p>
      </main>
    );
  }
  if (!value) return <main className="fatal"><p>Apertura archivio…</p></main>;

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastState && (
        <div className={`toast ${toastState.kind}`} role="status" aria-live="polite">
          <span>{toastState.message}</span>
          {toastState.action && (
            <button
              type="button"
              onClick={() => {
                const action = toastState.action as ToastAction;
                setToastState(null);
                void run(action.run);
              }}
            >
              {toastState.action.label}
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  );
}
