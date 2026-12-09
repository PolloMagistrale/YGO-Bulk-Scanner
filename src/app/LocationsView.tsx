import { useState, type ReactElement } from 'react';
import type { LocationNode } from '../domain/model';
import { useApp } from './context';
import { EmptyState, Field, LocationSelect, Sheet } from './ui';

export function LocationsView() {
  const { data, repo, run, toast } = useApp();
  const [newName, setNewName] = useState('');
  const [parent, setParent] = useState<string | null>(null);
  const [editing, setEditing] = useState<LocationNode | null>(null);

  const counts = new Map<string, number>();
  for (const i of data.items) if (i.locationId) counts.set(i.locationId, (counts.get(i.locationId) ?? 0) + i.quantity);

  const renderLevel = (parentId: string | null, depth: number): ReactElement[] =>
    data.locations
      .filter((l) => l.parentId === parentId)
      .sort((a, b) => a.name.localeCompare(b.name, 'it'))
      .flatMap((l) => [
        <li key={l.id} style={{ paddingLeft: `${depth * 18}px` }}>
          <button type="button" className="loc" onClick={() => setEditing(l)}>
            <span>{l.name}</span>
            <small className="muted">{counts.get(l.id) ?? 0} copie</small>
          </button>
        </li>,
        ...renderLevel(l.id, depth + 1),
      ]);

  return (
    <section className="view">
      <form
        className="form"
        onSubmit={async (event) => {
          event.preventDefault();
          const r = await run(() => repo.createLocation(newName, parent));
          if (r.ok) setNewName('');
        }}
      >
        <Field label="Nuova posizione (scatola, raccoglitore, pagina…)"><input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} /></Field>
        <Field label="Dentro a"><LocationSelect value={parent} onChange={setParent} locations={data.locations} emptyLabel="Livello principale" /></Field>
        <button type="submit" className="primary" disabled={newName.trim() === ''}>Crea posizione</button>
      </form>

      {data.locations.length === 0 && <EmptyState title="Nessuna posizione" text="Crea scatole, raccoglitori e pagine per ritrovare ogni carta." />}
      <ul className="tree">{renderLevel(null, 0)}</ul>

      {editing && (
        <LocationSheet
          key={editing.id}
          node={editing}
          onClose={() => setEditing(null)}
          onDeleted={() => toast('Posizione eliminata', { label: 'Annulla', run: async () => void (await repo.undoLast()) })}
        />
      )}
    </section>
  );
}

function LocationSheet({ node, onClose, onDeleted }: { node: LocationNode; onClose: () => void; onDeleted: () => void }) {
  const { data, repo, run } = useApp();
  const [name, setName] = useState(node.name);
  const [parent, setParent] = useState<string | null>(node.parentId);

  // Una posizione non si può spostare dentro se stessa o nei suoi discendenti.
  const blocked = new Set<string>([node.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const l of data.locations) if (l.parentId && blocked.has(l.parentId) && !blocked.has(l.id)) { blocked.add(l.id); grew = true; }
  }

  return (
    <Sheet title={node.name} onClose={onClose}>
      <div className="form">
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
        <Field label="Dentro a"><LocationSelect value={parent} onChange={setParent} locations={data.locations} excludeIds={blocked} emptyLabel="Livello principale" /></Field>
        <div className="row">
          <button
            type="button"
            className="danger"
            onClick={async () => {
              const hasContents =
                data.locations.some((l) => l.parentId === node.id) || data.items.some((i) => i.locationId === node.id);
              if (hasContents && !window.confirm('La posizione contiene carte o sottoposizioni. Eliminarla e spostare tutto nel livello superiore?')) return;
              const r = await run(() => repo.deleteLocation(node.id, hasContents ? 'move_contents_to_parent' : 'refuse_if_not_empty'));
              if (r.ok) {
                onDeleted();
                onClose();
              }
            }}
          >Elimina</button>
          <button
            type="button"
            className="primary"
            onClick={async () => {
              if (name.trim() !== node.name) {
                const r = await run(() => repo.renameLocation(node.id, name));
                if (!r.ok) return;
              }
              if (parent !== node.parentId) {
                const r = await run(() => repo.moveLocation(node.id, parent));
                if (!r.ok) return;
              }
              onClose();
            }}
          >Salva</button>
        </div>
      </div>
    </Sheet>
  );
}
