import { useMemo, useRef, useState, type PointerEvent, type Ref, type RefCallback, type MutableRefObject } from 'react';
import { totalCutLength, type Part, type Placement, type Rectangle } from './cutting';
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

type Zone = 'slab' | 'buffer';

interface State {
  layout: Placement[];
  buffer: Placement[];
}

interface Drag {
  original: Placement;
  zone: Zone;
  x: number;
  y: number;
}

interface Preview {
  placement: Placement;
  zone: Zone;
}

function svgPoint(svg: SVGSVGElement, clientX: number, clientY: number) {
  const matrix = svg.getScreenCTM();
  return matrix && new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
}

function snapped(value: number, candidates: number[], tolerance: number) {
  return candidates.reduce((best, candidate) =>
    Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best,
  value + tolerance);
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function samePlacements(a: Placement[], b: Placement[]) {
  return a.length === b.length && a.every((item, index) => item.id === b[index].id
    && item.x === b[index].x && item.y === b[index].y
    && item.width === b[index].width && item.height === b[index].height);
}

export function ManualEditor({ initial, parts, drawing, cutsList, width, height, kerf, onChange }: Props) {
  const [history, setHistory] = useState<State[]>([{ layout: initial, buffer: [] }]);
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState('');
  const [zoom, setZoom] = useState(100);
  const slabSvg = useRef<SVGSVGElement | null>(null);
  const bufferSvg = useRef<SVGSVGElement | null>(null);
  const { layout, buffer } = history[step] ?? { layout: initial, buffer: [] };
  const plan = useMemo(() => manualCutPlan(layout, width, height, kerf), [layout, width, height, kerf]);
  const largest = plan?.offcuts.reduce((best, offcut) =>
    !best || offcut.width * offcut.height > best.width * best.height ? offcut : best,
  undefined as Rectangle | undefined);

  const setSlabSvg: RefCallback<SVGSVGElement> = (node) => {
    slabSvg.current = node;
    if (typeof drawing === 'function') drawing(node);
    else if (drawing) (drawing as MutableRefObject<SVGSVGElement | null>).current = node;
  };

  // Розміри буфера: вистачає, щоб покласти й повернути найбільшу з задіяних деталей.
  const margin = Math.round(Math.max(width, height) * 0.03);
  const concerned = drag && (drag.zone === 'buffer' || preview?.zone === 'buffer')
    ? [...buffer, drag.original] : buffer;
  const needed = concerned.reduce((max, part) => Math.max(max, part.width, part.height), 0);
  const bufferWidth = Math.max(width, needed + margin * 2);
  const bufferHeight = Math.max(Math.round(height * 0.4), needed + margin * 2);

  function commit(next: State) {
    setHistory([...history.slice(0, step + 1), next]);
    setStep(step + 1);
    onChange(next.layout);
    setStatus('');
  }

  function restore(nextStep: number) {
    setStep(nextStep);
    onChange(history[nextStep].layout);
    setStatus('');
  }

  function placeOnSlab(part: Placement, origin: Zone, swap?: Placement) {
    const others = layout.filter(({ id }) => id !== part.id && id !== swap?.id);
    if (!canPlace(part, others, width, height, kerf)
      || (swap && !canPlace(swap, [...others, part], width, height, kerf))) {
      setStatus('Деталь виходить за межі плити або порушує відстань між деталями.');
      return;
    }
    const nextLayout = origin === 'buffer' ? [...layout, part] : layout.map((existing) => {
      if (existing.id === part.id) return part;
      if (swap && existing.id === swap.id) return swap;
      return existing;
    });
    const nextBuffer = origin === 'buffer' ? buffer.filter(({ id }) => id !== part.id) : buffer;
    if (origin === 'slab' && samePlacements(nextLayout, layout)) return;
    commit({ layout: nextLayout, buffer: nextBuffer });
  }

  function moveToBuffer(part: Placement, origin: Zone) {
    const placed = {
      ...part,
      x: round(clamp(part.x, 0, bufferWidth - part.width)),
      y: round(clamp(part.y, 0, bufferHeight - part.height)),
    };
    const nextLayout = origin === 'slab' ? layout.filter(({ id }) => id !== part.id) : layout;
    const nextBuffer = origin === 'buffer'
      ? buffer.map((existing) => existing.id === part.id ? placed : existing)
      : [...buffer, placed];
    if (origin === 'buffer' && samePlacements(nextBuffer, buffer)) return;
    commit({ layout: nextLayout, buffer: nextBuffer });
  }

  function zoneAt(clientY: number): Zone {
    const rect = bufferSvg.current?.getBoundingClientRect();
    return rect && clientY >= rect.top ? 'buffer' : 'slab';
  }

  function startDrag(zone: Zone) {
    return (event: PointerEvent<SVGSVGElement>) => {
      if (!(event.target instanceof SVGElement)) return;
      const target = event.target.closest('[data-part]');
      const source = zone === 'slab' ? layout : buffer;
      const part = source.find(({ id }) => id === Number(target?.getAttribute('data-part')));
      const point = svgPoint(event.currentTarget, event.clientX, event.clientY);
      if (!part || !point) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setSelected(part.id);
      setDrag({ original: part, zone, x: point.x, y: point.y });
    };
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    if (!drag) return;
    const zone = zoneAt(event.clientY);
    const svg = zone === 'buffer' ? bufferSvg.current : slabSvg.current;
    const point = svg && svgPoint(svg, event.clientX, event.clientY);
    if (!point) return;
    const part = drag.original;
    const x = zone === drag.zone ? part.x + point.x - drag.x : point.x - part.width / 2;
    const y = zone === drag.zone ? part.y + point.y - drag.y : point.y - part.height / 2;
    if (zone === 'slab') {
      const neighbors = layout.filter(({ id }) => id !== part.id);
      const tolerance = Math.max(width, height) * 0.008 * 100 / zoom;
      const snap = (value: number, candidates: number[]) => {
        const candidate = snapped(value, candidates, tolerance);
        return round(Math.abs(candidate - value) < tolerance ? candidate : value);
      };
      setPreview({
        zone,
        placement: {
          ...part,
          x: snap(x, [0, width - part.width, ...neighbors.flatMap((other) => [
            other.x, other.x + other.width + kerf, other.x - part.width - kerf,
          ])]),
          y: snap(y, [0, height - part.height, ...neighbors.flatMap((other) => [
            other.y, other.y + other.height + kerf, other.y - part.height - kerf,
          ])]),
        },
      });
    } else {
      setPreview({
        zone,
        placement: {
          ...part,
          x: round(clamp(x, 0, bufferWidth - part.width)),
          y: round(clamp(y, 0, bufferHeight - part.height)),
        },
      });
    }
  }

  function finish(event: PointerEvent<SVGSVGElement>) {
    if (drag && preview) {
      if (preview.zone === 'slab') {
        const point = slabSvg.current && svgPoint(slabSvg.current, event.clientX, event.clientY);
        const swap = drag.zone === 'slab' && point
          ? layout.find((part) => part.id !== preview.placement.id
            && point.x > part.x && point.x < part.x + part.width
            && point.y > part.y && point.y < part.y + part.height)
          : undefined;
        if (swap && !canPlace(preview.placement, layout, width, height, kerf)) {
          placeOnSlab({ ...preview.placement, x: swap.x, y: swap.y }, 'slab',
            { ...swap, x: drag.original.x, y: drag.original.y });
        } else {
          placeOnSlab(preview.placement, drag.zone);
        }
      } else {
        moveToBuffer(preview.placement, drag.zone);
      }
    }
    setPreview(null);
    setDrag(null);
  }

  function cancelDrag() {
    setDrag(null);
    setPreview(null);
  }

  function findSpot(part: Part, source: Placement[]) {
    const positionsX = [0, ...source.map((other) => other.x + other.width + kerf)];
    const positionsY = [0, ...source.map((other) => other.y + other.height + kerf)];
    for (const oriented of [part, { ...part, width: part.height, height: part.width }]) {
      for (const y of positionsY) {
        for (const x of positionsX) {
          const placement = { ...oriented, x: round(x), y: round(y) };
          if (canPlace(placement, source, width, height, kerf)) return placement;
        }
      }
    }
    return null;
  }

  function place(part: Part) {
    const placement = findSpot(part, layout);
    if (!placement) {
      setStatus('Звільніть місце на плиті, щоб додати цю деталь.');
      return;
    }
    commit({ layout: [...layout, placement], buffer });
    setSelected(part.id);
  }

  function returnToSlab(part: Placement) {
    const placement = findSpot(part, layout);
    if (!placement) {
      setStatus('На плиті немає вільного місця для цієї деталі. Звільніть місце або перетягніть її вручну.');
      return;
    }
    commit({
      layout: [...layout, placement],
      buffer: buffer.filter(({ id }) => id !== part.id),
    });
  }

  function sendToBuffer(part: Placement) {
    const nextX = buffer.reduce((max, other) => Math.max(max, other.x + other.width + margin), margin);
    moveToBuffer({ ...part, x: nextX + part.width <= bufferWidth ? nextX : margin, y: margin }, 'slab');
  }

  function rotate(part: Placement, zone: Zone) {
    const rotated = {
      ...part,
      width: part.height,
      height: part.width,
      x: round(Math.max(0, part.x + part.width / 2 - part.height / 2)),
      y: round(Math.max(0, part.y + part.height / 2 - part.width / 2)),
    };
    if (zone === 'slab') {
      placeOnSlab({ ...rotated, x: part.x, y: part.y }, 'slab');
    } else {
      moveToBuffer(rotated, 'buffer');
    }
  }

  const unplaced = parts.filter((part) => !layout.some(({ id }) => id === part.id)
    && !buffer.some(({ id }) => id === part.id));
  const activeSlab = layout.find(({ id }) => id === selected);
  const activeBuffer = buffer.find(({ id }) => id === selected);

  function partNode(part: Placement) {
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
  }

  return (
    <>
      <div className="toolbar">
        <button type="button" disabled={!activeSlab && !activeBuffer} onClick={() => {
          if (activeSlab) rotate(activeSlab, 'slab');
          else if (activeBuffer) rotate(activeBuffer, 'buffer');
        }}>Повернути на 90°</button>
        <button type="button" disabled={!activeSlab} onClick={() => {
          if (activeSlab) sendToBuffer(activeSlab);
        }}>У буфер ↓</button>
        <button type="button" disabled={!activeBuffer} onClick={() => {
          if (activeBuffer) returnToSlab(activeBuffer);
        }}>На плиту ↑</button>
        <button type="button" disabled={step === 0} onClick={() => restore(step - 1)}>
          Скасувати дію
        </button>
        <button type="button" disabled={step === history.length - 1} onClick={() => restore(step + 1)}>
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
        <svg ref={setSlabSvg} className="manual-canvas" style={{ width: `${zoom}%` }}
          viewBox={`0 0 ${width} ${height}`} aria-label="Ручна схема розкрою"
          onPointerDown={startDrag('slab')} onPointerMove={move} onPointerUp={finish}
          onPointerCancel={cancelDrag}>
          <rect className="slab" width={width} height={height} />
          {!drag && plan?.offcuts.map((offcut, index) => (
            <rect key={index} className={offcut === largest ? 'offcut largest' : 'offcut'}
              x={offcut.x} y={offcut.y} width={offcut.width} height={offcut.height} />
          ))}
          {layout.map((original) => {
            if (preview?.zone === 'buffer' && preview.placement.id === original.id) return null;
            const part = preview?.zone === 'slab' && preview.placement.id === original.id
              ? preview.placement : original;
            return partNode(part);
          })}
          {preview?.zone === 'slab' && drag?.zone === 'buffer' && partNode(preview.placement)}
          {!drag && plan?.cuts.map((cut, index) => (
            <line key={index} className="cut" pointerEvents="none"
              x1={cut.x + (cut.axis === 'vertical' ? cut.width / 2 : 0)}
              y1={cut.y + (cut.axis === 'horizontal' ? cut.height / 2 : 0)}
              x2={cut.x + (cut.axis === 'vertical' ? cut.width / 2 : cut.width)}
              y2={cut.y + (cut.axis === 'horizontal' ? cut.height / 2 : cut.height)} />
          ))}
        </svg>
      </div>
      <div className="buffer-zone">
        <h3>Тимчасове полотно</h3>
        <div className="canvas-scroll buffer-scroll">
          <svg ref={bufferSvg} className="manual-canvas buffer-canvas"
            style={{ width: `${zoom * bufferWidth / width}%` }}
            viewBox={`0 0 ${bufferWidth} ${bufferHeight}`} aria-label="Тимчасове полотно"
            onPointerDown={startDrag('buffer')} onPointerMove={move} onPointerUp={finish}
            onPointerCancel={cancelDrag}>
            <rect className="buffer-area" x="1" y="1" width={bufferWidth - 2} height={bufferHeight - 2} />
            {buffer.map((original) => {
              if (preview?.zone === 'slab' && drag?.zone === 'buffer'
                && preview.placement.id === original.id) return null;
              const part = preview?.zone === 'buffer' && preview.placement.id === original.id
                ? preview.placement : original;
              return partNode(part);
            })}
            {preview?.zone === 'buffer' && drag?.zone === 'slab' && partNode(preview.placement)}
          </svg>
        </div>
        <p className="hint">
          Перетягніть деталь сюди, щоб тимчасово прибрати її з плити. Тут її можна вільно рухати
          й повертати без обмежень, а потім перетягнути назад на плиту.
        </p>
      </div>
      <p role="status">{status || (!plan
        ? 'Цю розкладку не можна порізати наскрізними прямими різами.' : '')}</p>
      {plan && (
        <>
          <p>Різів {plan.cuts.length} · {(totalCutLength(plan.cuts) / 1000).toLocaleString('uk-UA', { maximumFractionDigits: 2 })} пог. м. {largest && `Найбільший залишок ${largest.width / 10} × ${largest.height / 10} см.`}</p>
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
