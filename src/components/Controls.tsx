/**
 * Small, obviously-clickable controls. Labels are plain text; anything you can
 * press sits inside a bordered pill, so the two never look alike.
 */

export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  label,
  render,
  mark,
  title,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
  render?: (v: T) => React.ReactNode;
  /** Options to flag with a small dot (e.g. the easier capo). */
  mark?: (v: T) => boolean;
  title?: (v: T) => string | undefined;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o)} role="radio" aria-checked={o === value} className={o === value ? 'on' : ''} onClick={() => onChange(o)} title={title?.(o)}>
          {render ? render(o) : String(o)}
          {mark?.(o) && <i className="seg-mark" aria-label="suggested" />}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button className={`pill ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on} title={title}>
      <i className="pill-dot" aria-hidden="true" />
      {children}
    </button>
  );
}

/** ‹ value › — for stepping through keys. */
export function Stepper({ value, onDown, onUp, label }: { value: React.ReactNode; onDown: () => void; onUp: () => void; label: string }) {
  return (
    <div className="stepper" aria-label={label}>
      <button onClick={onDown} aria-label={`${label} down`}>
        ‹
      </button>
      <span>{value}</span>
      <button onClick={onUp} aria-label={`${label} up`}>
        ›
      </button>
    </div>
  );
}

/** A label on the left, a control (and an optional hint under it) on the right. */
export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="field-body">
        {children}
        {hint && <p className="field-hint">{hint}</p>}
      </div>
    </div>
  );
}
