import type { ReactNode } from 'react';
import { CONDITIONS, CONDITION_LABELS } from '../domain/conditions';
import { LANGUAGES, LANGUAGE_LABELS } from '../domain/languages';
import { EDITIONS, EDITION_LABELS, type LocationNode } from '../domain/model';
import { locationPath } from '../storage/repo';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button type="button" className="ghost" onClick={onClose} aria-label="Chiudi">✕</button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ConditionSelect({ value, onChange }: { value: string; onChange: (v: (typeof CONDITIONS)[number]) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as (typeof CONDITIONS)[number])}>
      {CONDITIONS.map((c) => (
        <option key={c} value={c}>{c} — {CONDITION_LABELS[c]}</option>
      ))}
    </select>
  );
}

export function LanguageSelect({ value, onChange, allowEmpty }: { value: string; onChange: (v: string) => void; allowEmpty?: boolean }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">— scegli —</option>}
      {LANGUAGES.map((l) => (
        <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>
      ))}
    </select>
  );
}

export function EditionSelect({ value, onChange }: { value: string; onChange: (v: (typeof EDITIONS)[number]) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as (typeof EDITIONS)[number])}>
      {EDITIONS.map((x) => (
        <option key={x} value={x}>{EDITION_LABELS[x]}</option>
      ))}
    </select>
  );
}

/** Elenco piatto di posizioni con percorso, ordinato alfabeticamente. */
export function LocationSelect({
  value,
  onChange,
  locations,
  excludeIds,
  emptyLabel = 'Nessuna posizione',
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  locations: readonly LocationNode[];
  excludeIds?: ReadonlySet<string>;
  emptyLabel?: string;
}) {
  const options = locations
    .filter((l) => !excludeIds?.has(l.id))
    .map((l) => ({ id: l.id, label: locationPath(locations, l.id).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it'));
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
      <option value="">{emptyLabel}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.label}</option>
      ))}
    </select>
  );
}

/** Stato vuoto con tre carte inclinate (illustrazione originale). */
export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty-state">
      <svg width="120" height="92" viewBox="0 0 120 92" fill="none" aria-hidden="true" focusable="false">
        <rect x="14" y="14" width="40" height="58" rx="5" transform="rotate(-14 34 43)" fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1.6" />
        <rect x="66" y="14" width="40" height="58" rx="5" transform="rotate(14 86 43)" fill="var(--surface-2)" stroke="var(--line-strong)" strokeWidth="1.6" />
        <rect x="40" y="10" width="40" height="58" rx="5" fill="var(--surface)" stroke="var(--accent)" strokeWidth="1.8" />
        <path d="M60 26 70 38 60 50 50 38z" fill="var(--accent)" opacity=".9" />
        <path d="M48 58h24" stroke="var(--accent-2)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
  );
}

