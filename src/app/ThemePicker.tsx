import { THEMES, type ThemePref } from './theme';

export function ThemePicker({ value, onChange }: { value: ThemePref; onChange: (v: ThemePref) => void }) {
  return (
    <div className="theme-grid" role="radiogroup" aria-label="Tema dell'interfaccia">
      {THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          role="radio"
          aria-checked={value === t.id}
          className={`theme-card ${value === t.id ? 'on' : ''}`}
          onClick={() => onChange(t.id)}
        >
          <span className="swatch" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${t.swatch[0]} 0 50%, ${t.swatch[1]} 50% 100%)` }}>
            <i style={{ background: t.swatch[2] }} />
            <i style={{ background: t.swatch[3] }} />
          </span>
          <span className="theme-text">
            <strong>{t.name}</strong>
            <small>{t.tagline}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
