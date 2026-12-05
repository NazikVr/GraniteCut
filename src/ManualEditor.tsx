import { useMemo, useState, type PointerEvent, type Ref } from 'react';
import type { Part, Placement, Rectangle } from './cutting';
import { canPlace, manualCutPlan } from './manual-layout';

interface Props {
  initial: Placement[];
  parts: Part[];
  drawing: Ref<SVGSVGElement>;
  cutsList: Ref<HTMLDetailsElement>;
  width: number;
  height: number;
  kerf: number;
  onChange: (layout: Placement[]) => void;
}

interface Drag {
  original: Placement;
  x: number;
  y: number;
}

function coordinates(event: PointerEvent<SVGSVGElement>) {
  const matrix = event.currentTarget.getScreenCTM();
  return matrix && new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
}

function snapped(value: number, candidates: number[], tolerance: number) {
  return candidates.reduce((best, candidate) =>
    Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best,
  value + tolerance);
}

export function ManualEditor({ initial, parts, drawing, cutsList, width, height, kerf, onChange }: Props) {
  const [history, setHistory] = useState([initial]);
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<Placement | null>(null);
  const [status, setStatus] = useState('');
  const [zoom, setZoom] = useState(100);
  const layout = history[step] ?? initial;
  const plan = useMemo(() => manualCutPlan(layout, width, height, kerf), [layout, width, height, kerf]);
  const largest = plan?.offcuts.reduce((best, offcut) =>
    !best || offcut.width * offcut.height > best.width * best.height ? offcut : best,
  undefined as Rectangle | undefined);

  function apply(part: Placement, swap?: Placement) {
    const others = layout.filter(({ id }) => id !== part.id && id !== swap?.id);
    if (!canPlace(part, others, width, height, kerf)
      || (swap && !canPlace(swap, [...others, part], width, height, kerf))) {
      setStatus('Деталь виходить за межі плити або порушує відстань між деталями.');
      return;
    }
    const next = layout.map((existing) => {
      if (existing.id === part.id) return part;
      if (swap && existing.id === swap.id) return swap;
      return existing;
    });
    if (next.every((item, index) => item.x === layout[index].x && item.y === layout[index].y
      && item.width === layout[index].width && item.height === layout[index].height)) return;
    commit(next);
  }

  function commit(next: Placement[]) {
    setHistory([...history.slice(0, step + 1), next]);
    setStep(step + 1);
    onChange(next);
    setStatus('');
  }

  function startDrag(event: PointerEvent<SVGSVGElement>) {
    if (!(event.target instanceof SVGElement)) return;
    const target = event.target.closest('[data-part]');
    const part = layout.find(({ id }) => id === Number(target?.getAttribute('data-part')));
    const point = coordinates(event);
    if (!part || !point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelected(part.id);
    setDrag({ original: part, x: point.x, y: point.y });
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const point = coordinates(event);
    if (!drag || !point) return;
    const part = drag.original;
    const x = part.x + point.x - drag.x;
    const y = part.y + point.y - drag.y;
    const neighbors = layout.filter(({ id }) => id !== part.id);
    const tolerance = Math.max(width, height) * 0.008 * 100 / zoom;
    const snap = (value: number, candidates: number[]) => {
      const candidate = snapped(value, candidates, tolerance);
      return Math.round((Math.abs(candidate - value) < tolerance ? candidate : value) * 10) / 10;
    };
    setPreview({
      ...part,
      x: snap(x, [0, width - part.width, ...neighbors.flatMap((other) => [
        other.x, other.x + other.width + kerf, other.x - part.width - kerf,
      ])]),
      y: snap(y, [0, height - part.height, ...neighbors.flatMap((other) => [
        other.y, other.y + other.height + kerf, other.y - part.height - kerf,
      ])]),
    });
  }

  function finish(event: PointerEvent<SVGSVGElement>) {
    if (drag && preview) {
      const point = coordinates(event);
      const swap = point && layout.find((part) => part.id !== preview.id
        && point.x > part.x && point.x < part.x + part.width
        && point.y > part.y && point.y < part.y + part.height);
      if (swap && !canPlace(preview, layout, width, height, kerf)) {
        apply({ ...preview, x: swap.x, y: swap.y }, { ...swap, x: drag.original.x, y: drag.original.y });
      } else {
        apply(preview);
      }
    }
    setPreview(null);
    setDrag(null);
  }

  function place(part: Part) {
    const positionsX = [0, ...layout.map((other) => other.x + other.width + kerf)];
    const positionsY = [0, ...layout.map((other) => other.y + other.height + kerf)];
    for (const oriented of [part, { ...part, width: part.height, height: part.width }]) {
      for (const y of positionsY) {
        for (const x of positionsX) {
          const placement = { ...oriented, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
          if (!canPlace(placement, layout, width, height, kerf)) continue;
          commit([...layout, placement]);
          setSelected(part.id);
          return;
        }
      }
    }
    setStatus('Звільніть місце на плиті, щоб додати цю деталь.');
  }

  const unplaced = parts.filter((part) => !layout.some(({ id }) => id === part.id));
  const active = layout.find(({ id }) => id === selected);

  return (
    <>
      <div className="toolbar">
        <button type="button" disabled={!active} onClick={() => {
          if (active) apply({ ...active, width: active.height, height: active.width });
        }}>Повернути на 90°</button>
        <button type="button" disabled={step === 0} onClick={() => { setStep(step - 1); onChange(history[step - 1]); setStatus(''); }}>
          Скасувати дію
        </button>
        <button type="button" disabled={step === history.length - 1} onClick={() => { setStep(step + 1); onChange(history[step + 1]); setStatus(''); }}>
          Повторити дію
        </button>
        <label>Масштаб {zoom}%
          <input type="range" min="100" max="250" step="25" value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))} />
        </label>
      </div>
      {unplaced.length > 0 && (
        <div className="toolbar">
          {unplaced.map((part) => (
            <button type="button" key={part.id} onClick={() => place(part)}>Розмістити D{part.id}</button>
          ))}
        </div>
      )}
      <div className="canvas-scroll">
        <svg ref={drawing} className="manual-canvas" style={{ width: `${zoom}%` }}
          viewBox={`0 0 ${width} ${height}`} aria-label="Ручна схема розкрою"
          onPointerDown={startDrag} onPointerMove={move} onPointerUp={finish}
          onPointerCancel={() => { setDrag(null); setPreview(null); }}>
          <rect className="slab" width={width} height={height} />
          {!drag && plan?.offcuts.map((offcut, index) => (
            <rect key={index} className={offcut === largest ? 'offcut largest' : 'offcut'}
              x={offcut.x} y={offcut.y} width={offcut.width} height={offcut.height} />
          ))}
          {layout.map((original) => {
            const part = preview?.id === original.id ? preview : original;
            return (
              <g key={part.id} data-part={part.id} onFocus={() => setSelected(part.id)} tabIndex={0}>
                <rect className={part.id === selected ? 'part selected' : 'part'}
                  x={part.x} y={part.y} width={part.width} height={part.height} />
                <text x={part.x + part.width / 2} y={part.y + part.height / 2}
                  fontSize={Math.min(part.width, part.height) / 4}
                  textAnchor="middle" dominantBaseline="central">
                  <tspan x={part.x + part.width / 2} dy="-0.4em">D{part.id}</tspan>
                  <tspan x={part.x + part.width / 2} dy="1.2em" fontSize="0.58em">
                    {part.width / 10} × {part.height / 10} см
                  </tspan>
                </text>
                <title>{part.name} {part.width / 10} × {part.height / 10} см</title>
              </g>
            );
          })}
          {!drag && plan?.cuts.map((cut, index) => (
            <line key={index} className="cut" pointerEvents="none"
              x1={cut.x + (cut.axis === 'vertical' ? cut.width / 2 : 0)}
              y1={cut.y + (cut.axis === 'horizontal' ? cut.height / 2 : 0)}
              x2={cut.x + (cut.axis === 'vertical' ? cut.width / 2 : cut.width)}
              y2={cut.y + (cut.axis === 'horizontal' ? cut.height / 2 : cut.height)} />
          ))}
        </svg>
      </div>
      <p role="status">{status || (!plan
        ? 'Цю розкладку не можна порізати наскрізними прямими різами.' : '')}</p>
      {plan && (
        <>
          <p>Різів {plan.cuts.length}. {largest && `Найбільший залишок ${largest.width / 10} × ${largest.height / 10} см.`}</p>
          {plan.cuts.length > 0 && (
            <details ref={cutsList}>
              <summary>Послідовність різів</summary>
              <ol>{plan.cuts.map((cut, index) => (
                <li key={index}>{cut.axis === 'vertical' ? 'Вертикальний' : 'Горизонтальний'} · x {cut.x / 10} см, y {cut.y / 10} см · довжина {(cut.axis === 'vertical' ? cut.height : cut.width) / 10} см</li>
              ))}</ol>
            </details>
          )}
        </>
      )}
    </>
  );
}
