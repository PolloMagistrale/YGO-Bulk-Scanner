import { useMemo, useState, type CSSProperties } from 'react';
import { CONDITIONS } from '../domain/conditions';
import { LANGUAGES, LANGUAGE_LABELS, isLanguage } from '../domain/languages';
import { EDITION_LABELS, type InventoryItem } from '../domain/model';
import { cardHue, rarityTier } from '../domain/rarity';
import { normalizeText } from '../domain/text';
import { locationPath } from '../storage/repo';
import { useApp } from './context';
import { ConditionSelect, EditionSelect, EmptyState, Field, LanguageSelect, LocationSelect, Sheet } from './ui';

export function InventoryView() {
  const { data, repo, run, toast } = useApp();
  const [query, setQuery] = useState('');
  const [condition, setCondition] = useState('');
  const [language, setLanguage] = useState('');
  const [location, setLocation] = useState<string>('*'); // '*' = tutte, '' = senza posizione
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState<string | null>(null);

  const rows = useMemo(() => {
    const q = normalizeText(query);
    return data.items
      .filter((i) => {
        if (condition && i.condition !== condition) return false;
        if (language && i.language !== language) return false;
        if (location === '' && i.locationId !== null) return false;
        if (location !== '*' && location !== '' && i.locationId !== location) return false;
        if (q && !normalizeText(`${i.cardName} ${i.setCode} ${i.setName} ${i.rarity} ${i.notes}`).includes(q)) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [data.items, query, condition, language, location]);

  const toggle = (id: string): void =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const copies = rows.reduce((n, i) => n + i.quantity, 0);

  return (
    <section className="view">
      <div className="filters">
        <input type="search" placeholder="Cerca nome, codice, set…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Cerca" />
        <div className="row wrap">
          <select value={condition} onChange={(e) => setCondition(e.target.value)} aria-label="Filtra per condizione">
            <option value="">Tutte le condizioni</option>
            {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Filtra per lingua">
            <option value="">Tutte le lingue</option>
            {LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>)}
          </select>
          <select value={location} onChange={(e) => setLocation(e.target.value)} aria-label="Filtra per posizione">
            <option value="*">Tutte le posizioni</option>
            <option value="">Senza posizione</option>
            {data.locations.map((l) => <option key={l.id} value={l.id}>{locationPath(data.locations, l.id).join(' / ')}</option>)}
          </select>
        </div>
        <p className="muted">{rows.length} voci · {copies} copie{rows.length !== data.items.length ? ` (filtrate su ${data.items.length})` : ''}</p>
      </div>

      {selected.size > 0 && (
        <div className="selection-bar">
          <strong>{selected.size} selezionate</strong>
          <button type="button" onClick={() => { setTarget(null); setMoving(true); }}>Sposta</button>
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (!window.confirm(`Eliminare ${selected.size} voci? Potrai annullare dall'elenco Cronologia.`)) return;
              const ids = [...selected];
              void run(() => repo.deleteItems(ids)).then((r) => {
                if (!r.ok) return;
                setSelected(new Set());
                toast(`Eliminate ${ids.length} voci`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
              });
            }}
          >Elimina</button>
          <button type="button" className="ghost" onClick={() => setSelected(new Set())}>Deseleziona</button>
        </div>
      )}

      {data.items.length === 0 && <EmptyState title="La collezione è vuota" text="Scansiona una carta o inseriscila a mano dalla scheda Scansiona: apparirà qui." />}
      {data.items.length > 0 && rows.length === 0 && <EmptyState title="Nessun risultato" text="Nessuna voce corrisponde ai filtri attuali." />}

      <ul className="items">
        {rows.map((i) => (
          <li key={i.id} className={selected.has(i.id) ? 'selected' : ''} data-tier={rarityTier(i.rarity)}>
            <label className="pick">
              <input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Seleziona ${i.cardName}`} />
            </label>
            <button type="button" className="item-main" onClick={() => setEditing(i)}>
              <span className="mini" style={{ '--h': cardHue(i.cardId) } as CSSProperties} aria-hidden="true">
                <span className="mini-art" />
                <span className="mini-code">{i.setCode.split('-')[0]}</span>
                <b className="mini-qty">×{i.quantity}</b>
              </span>
              <span className="meta">
                <strong>{i.cardName}</strong>
                <span className="chips">
                  <em className="chip tier" data-tier={rarityTier(i.rarity)}>{i.rarity}</em>
                  <em className="chip cond" data-cond={i.condition}>{i.condition}</em>
                  <em className="chip">{i.language.toUpperCase()}</em>
                </span>
                <small>{i.setCode} · {EDITION_LABELS[i.edition]}</small>
                <small>{i.locationId ? locationPath(data.locations, i.locationId).join(' / ') : 'senza posizione'}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {editing && <EditSheet key={editing.id} item={editing} onClose={() => setEditing(null)} />}

      {moving && (
        <Sheet title={`Sposta ${selected.size} voci`} onClose={() => setMoving(false)}>
          <div className="form">
            <Field label="Destinazione"><LocationSelect value={target} onChange={setTarget} locations={data.locations} emptyLabel="Senza posizione" /></Field>
            <button
              type="button"
              className="primary"
              onClick={() => {
                const ids = [...selected];
                void run(() => repo.moveItems(ids, target)).then((r) => {
                  if (!r.ok) return;
                  setMoving(false);
                  setSelected(new Set());
                });
              }}
            >Sposta</button>
          </div>
        </Sheet>
      )}
    </section>
  );
}

function EditSheet({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const { data, repo, run, toast } = useApp();
  const [f, setF] = useState({
    quantity: item.quantity, condition: item.condition, language: item.language, edition: item.edition,
    rarity: item.rarity, locationId: item.locationId, notes: item.notes,
  });
  return (
    <Sheet title={item.cardName} onClose={onClose}>
      <form
        className="form"
        onSubmit={async (event) => {
          event.preventDefault();
          const done = await run(() => repo.updateItem(item.id, f));
          if (done.ok) {
            toast('Modifica salvata', { label: 'Annulla', run: async () => void (await repo.undoLast()) });
            onClose();
          }
        }}
      >
        <p className="muted">{item.setCode} · {item.setName}</p>
        <Field label="Quantità"><input type="number" min={1} inputMode="numeric" value={f.quantity} onChange={(e) => setF({ ...f, quantity: Math.floor(Number(e.target.value) || 1) })} /></Field>
        <Field label="Condizione"><ConditionSelect value={f.condition} onChange={(v) => setF({ ...f, condition: v })} /></Field>
        <Field label="Rarità (modificabile)"><input value={f.rarity} onChange={(e) => setF({ ...f, rarity: e.target.value })} /></Field>
        <Field label="Lingua"><LanguageSelect value={f.language} onChange={(v) => isLanguage(v) && setF({ ...f, language: v })} /></Field>
        <Field label="Edizione"><EditionSelect value={f.edition} onChange={(v) => setF({ ...f, edition: v })} /></Field>
        <Field label="Posizione"><LocationSelect value={f.locationId} onChange={(v) => setF({ ...f, locationId: v })} locations={data.locations} /></Field>
        <Field label="Note"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="row">
          <button
            type="button"
            className="danger"
            onClick={async () => {
              if (!window.confirm(`Eliminare ${item.quantity} × ${item.cardName}?`)) return;
              const done = await run(() => repo.deleteItems([item.id]));
              if (done.ok) {
                toast('Voce eliminata', { label: 'Annulla', run: async () => void (await repo.undoLast()) });
                onClose();
              }
            }}
          >Elimina</button>
          <button type="submit" className="primary">Salva</button>
        </div>
      </form>
    </Sheet>
  );
}
