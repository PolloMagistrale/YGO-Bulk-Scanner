import { useState } from 'react';
import { buildItemInput, initialChoices, type Choices, type Identified } from '../domain/toItem';
import type { Edition } from '../domain/model';
import type { Language } from '../domain/languages';
import { isLanguage } from '../domain/languages';
import type { NewItemInput } from '../storage/repo';
import { useApp } from './context';
import { ConditionSelect, EditionSelect, Field, LanguageSelect, LocationSelect } from './ui';

/**
 * Conferma di una carta identificata. Rarità e lingua incerte NON sono preimpostate:
 * il pulsante resta spento finché l'utente non le sceglie.
 */
export function ConfirmForm({
  identified,
  edition,
  submitLabel = 'Aggiungi',
  onSubmit,
  onCancel,
}: {
  identified: Identified;
  edition?: Edition | null;
  submitLabel?: string;
  onSubmit: (input: NewItemInput) => Promise<void>;
  onCancel: () => void;
}) {
  const { data, scanLocationId } = useApp();
  const [choices, setChoices] = useState<Choices>(() =>
    initialChoices(identified, { condition: data.settings.defaultCondition, locationId: scanLocationId, edition }),
  );
  const [busy, setBusy] = useState(false);
  const built = buildItemInput(identified, choices);
  const set = <K extends keyof Choices>(key: K, value: Choices[K]): void => setChoices((c) => ({ ...c, [key]: value }));

  return (
    <form
      className="form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!built.ok || busy) return;
        setBusy(true);
        try {
          await onSubmit(built.input);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="card-title">
        <strong>{identified.card.names.en}</strong>
        <span className="muted"> · {identified.setCode.printed}{identified.corrected ? ' (codice corretto dall\'OCR)' : ''}</span>
      </p>
      {identified.corrected && <p className="warn">Il codice letto è stato corretto per trovarlo nel catalogo e il nome lo conferma: controlla sulla carta.</p>}
      {identified.artworkCount > 1 && (
        <p className="muted">Questa carta ha {identified.artworkCount} illustrazioni: il catalogo non dice quale appartiene a questa stampa, quindi l'illustrazione non viene registrata.</p>
      )}
      <Field label="Rarità">
        <select value={choices.rarity ?? ''} onChange={(e) => set('rarity', e.target.value === '' ? null : e.target.value)}>
          {identified.rarity.suggested === null && <option value="">— scegli —</option>}
          {identified.rarity.options.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </Field>
      <Field label="Lingua">
        <LanguageSelect value={choices.language ?? ''} allowEmpty={identified.needsLanguageChoice} onChange={(v) => set('language', isLanguage(v) ? (v as Language) : null)} />
      </Field>
      <Field label="Edizione"><EditionSelect value={choices.edition} onChange={(v) => set('edition', v)} /></Field>
      <Field label="Condizione"><ConditionSelect value={choices.condition} onChange={(v) => set('condition', v)} /></Field>
      <Field label="Quantità">
        <input type="number" min={1} max={1000} inputMode="numeric" value={choices.quantity} onChange={(e) => set('quantity', Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
      </Field>
      <Field label="Posizione"><LocationSelect value={choices.locationId} onChange={(v) => set('locationId', v)} locations={data.locations} /></Field>
      {!built.ok && <p className="warn">Scegli: {built.missing.join(' e ')}.</p>}
      <div className="row">
        <button type="button" className="ghost" onClick={onCancel}>Annulla</button>
        <button type="submit" className="primary" disabled={!built.ok || busy}>{submitLabel}</button>
      </div>
    </form>
  );
}
