import { useState } from 'react';
import { identify } from '../domain/identify';
import type { PendingVerification } from '../domain/model';
import type { Identified } from '../domain/toItem';
import { ConfirmForm } from './ConfirmForm';
import { errorText, useApp } from './context';
import { EmptyState, Field, Sheet } from './ui';

const REASONS: Record<string, string> = {
  codice_assente: 'Codice set non letto',
  codice_non_valido: 'Codice non valido',
  codice_sconosciuto: 'Codice non presente nel catalogo',
  codice_ambiguo: 'Codice associato a più carte',
  codice_corretto_senza_conferma: 'Codice corretto dall\'OCR, senza conferma del nome',
  confidenza_bassa: 'Lettura poco affidabile',
  nome_incoerente: 'Il nome non corrisponde al codice',
  nome_dubbio: 'Nome solo in parte compatibile',
};

export function PendingView() {
  const { data } = useApp();
  return (
    <section className="view">
      <p className="muted">Qui finiscono le carte che l'app non ha potuto identificare con certezza. Nulla viene aggiunto all'inventario finché non lo confermi.</p>
      {data.pending.length === 0 && <EmptyState title="Tutto in ordine" text="Nessuna carta da verificare. Le letture incerte compariranno qui con la loro foto." />}
      <ul className="pending-list">
        {data.pending.map((p) => <PendingCard key={p.id} entry={p} />)}
      </ul>
    </section>
  );
}

function PendingCard({ entry }: { entry: PendingVerification }) {
  const { repo, catalog, run, toast } = useApp();
  const [code, setCode] = useState(entry.capture.setCodeText ?? '');
  const [name, setName] = useState(entry.capture.nameText ?? '');
  const [found, setFound] = useState<Identified | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const search = async (): Promise<void> => {
    setMessage(null);
    try {
      const result = await identify({ setCodeText: code, nameText: name, source: 'manual' }, catalog);
      if (result.status === 'identified') setFound(result);
      else setMessage(`${result.detail}${result.candidates.length ? ` Candidati: ${result.candidates.map((c) => c.name).join(', ')}.` : ''}`);
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  return (
    <li className="pending">
      {entry.capture.thumbnail && <img src={entry.capture.thumbnail} alt="Foto della carta scansionata" width={80} />}
      <div className="pending-body">
        <strong>{REASONS[entry.reason] ?? entry.reason}</strong>
        <small className="muted">{entry.detail}</small>
        {entry.capture.setCodeText && <small>Codice letto: {entry.capture.setCodeText}</small>}
        {entry.capture.nameText && <small>Nome letto: {entry.capture.nameText}</small>}
        {entry.candidates.length > 0 && <small>Possibili carte: {entry.candidates.map((c) => c.name).join(', ')}</small>}
        <Field label="Codice set corretto"><input value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" spellCheck={false} /></Field>
        <Field label="Nome (facoltativo)"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {message && <p className="warn">{message}</p>}
        <div className="row">
          <button
            type="button"
            className="danger"
            onClick={async () => {
              if (!window.confirm('Scartare questa scansione? Potrai annullare dalla Cronologia.')) return;
              const r = await run(() => repo.discardPending(entry.id, 'scartata dall\'utente'));
              if (r.ok) toast('Scansione scartata', { label: 'Annulla', run: async () => void (await repo.undoLast()) });
            }}
          >Scarta</button>
          <button type="button" className="primary" disabled={code.trim() === ''} onClick={() => void search()}>Identifica</button>
        </div>
      </div>
      {found && (
        <Sheet title="Conferma carta" onClose={() => setFound(null)}>
          <ConfirmForm
            identified={found}
            submitLabel="Conferma e aggiungi"
            onCancel={() => setFound(null)}
            onSubmit={async (input) => {
              const r = await run(() => repo.resolvePendingWithItem(entry.id, input));
              if (r.ok) {
                toast(`Aggiunta: ${input.cardName}`, { label: 'Annulla', run: async () => void (await repo.undoLast()) });
                setFound(null);
              }
            }}
          />
        </Sheet>
      )}
    </li>
  );
}
