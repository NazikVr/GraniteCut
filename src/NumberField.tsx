import { useEffect, useRef } from 'react';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  step?: number;
  nudgeStep?: number;
  dial?: boolean;
  dialStep?: number;
  labelEvery?: number;
  required?: boolean;
}

const tickWidth = 14;

function format(value: number) {
  return String(Math.round(value * 10) / 10);
}

export function NumberField({
  label, value, onChange, min, max,
  step = 1, nudgeStep = step, dial = true, dialStep = 1, labelEvery = 10, required,
}: Props) {
  const track = useRef<HTMLDivElement>(null);
  const debounce = useRef(0);
  const numeric = Number(value);
  const hasValue = value !== '' && Number.isFinite(numeric);
  const count = Math.floor((max - min) / dialStep) + 1;
  const tickIndex = hasValue
    ? Math.round((Math.min(Math.max(numeric, min), max) - min) / dialStep)
    : 0;

  useEffect(() => {
    const element = track.current;
    if (!element || !hasValue) return;
    const target = tickIndex * tickWidth;
    if (Math.abs(element.scrollLeft - target) >= tickWidth / 2) {
      element.scrollTo({ left: target });
    }
  }, [tickIndex, hasValue]);

  useEffect(() => () => window.clearTimeout(debounce.current), []);

  function dialScrolled() {
    window.clearTimeout(debounce.current);
    debounce.current = window.setTimeout(() => {
      const element = track.current;
      if (!element) return;
      const index = Math.min(count - 1, Math.max(0, Math.round(element.scrollLeft / tickWidth)));
      if (hasValue && index === tickIndex) return;
      onChange(format(min + index * dialStep));
    }, 160);
  }

  function nudge(direction: number) {
    const base = hasValue ? numeric : min - direction * nudgeStep;
    const next = Math.min(max, Math.max(min,
      Math.round((base + direction * nudgeStep) / nudgeStep) * nudgeStep));
    onChange(format(next));
  }

  return (
    <div className="number-field">
      <label>{label}
        <div className="nf-row">
          <button type="button" className="nf-step" aria-label={`Зменшити: ${label}`}
            onClick={() => nudge(-1)}>−</button>
          <input type="number" inputMode="decimal" min={min} max={max} step={step}
            required={required} value={value}
            onChange={(event) => onChange(event.target.value)} />
          <button type="button" className="nf-step" aria-label={`Збільшити: ${label}`}
            onClick={() => nudge(1)}>+</button>
        </div>
      </label>
      {dial && (
        <div className="nf-dial" aria-hidden="true">
          <div className="nf-track" ref={track} onScroll={dialScrolled}>
            <div className="nf-spacer" />
            {Array.from({ length: count }, (_, index) => {
              const tick = min + index * dialStep;
              const labeled = tick % labelEvery === 0;
              return (
                <div key={index} className={labeled ? 'nf-tick labeled' : 'nf-tick'}>
                  {labeled && <span>{format(tick)}</span>}
                </div>
              );
            })}
            <div className="nf-spacer" />
          </div>
          <div className="nf-cursor" />
        </div>
      )}
    </div>
  );
}
