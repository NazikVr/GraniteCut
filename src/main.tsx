import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';
import { preferredOffcut, totalCutLength, unitsPerMillimeter, type CutResult } from './cutting';
import { appendHistory, loadProject, openProjectDatabase, saveProject, type Project } from './project-storage';
import { ProjectTools } from './ProjectTools';
import { HistoryPanel } from './HistoryPanel';
import { exportPng } from './drawing-export';
import { DrawingShare } from './DrawingShare';
import { ManualEditor } from './ManualEditor';
import { NumberField } from './NumberField';
import './style.css';

function toCmString(mm: string) {
  return mm === '' ? '' : String(Number(mm) / 10);
}

function toMmString(cm: string) {
  const value = Number(cm);
  return cm !== '' && Number.isFinite(value) && value > 0 ? String(Math.round(value * 10)) : '';
}

function positiveInteger(value: number) {
  return Number.isInteger(value) && value > 0
    && Number.isSafeInteger(value * unitsPerMillimeter);
}

const defaultProject: Project = {
  width: '3000',
  height: '1800',
  kerf: '5',
  parts: [],
  nextId: 1,
};

function SlabEditor({ initialProject, database }: {
  initialProject: Project;
  database?: IDBDatabase;
}) {
  const [project, setProject] = useState(initialProject);
  const [saveError, setSaveError] = useState(false);
  const { width, height, kerf, parts, nextId, preferLongOffcut = false, minimumOffcutCm = 10 } = project;
  const minimumOffcutWidth = preferLongOffcut ? minimumOffcutCm * 10 : 0;
  const [partWidth, setPartWidth] = useState('');
  const [partHeight, setPartHeight] = useState('');
  const [partName, setPartName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [slabWidth, setSlabWidth] = useState(() => toCmString(initialProject.width));
  const [slabHeight, setSlabHeight] = useState(() => toCmString(initialProject.height));
  const drawing = useRef<SVGSVGElement>(null);
  const cutsList = useRef<HTMLDetailsElement>(null);
  const [exportError, setExportError] = useState(false);
  const [manual, setManual] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [result, setResult] = useState<CutResult | null>(null);
  const [error, setError] = useState(false);
  const widthMm = Number(width);
  const heightMm = Number(height);
  const kerfMm = Number(kerf);
  const valid = positiveInteger(widthMm) && positiveInteger(heightMm);
  const kerfUnits = Math.round(kerfMm * unitsPerMillimeter);
  const validKerf = kerf !== '' && kerfMm >= 0 && Number.isSafeInteger(kerfUnits)
    && kerfUnits / unitsPerMillimeter === kerfMm;

  useEffect(() => {
    if (!database || initialProject === project) return;
    let current = true;
    saveProject(database, project).then(() => {
      if (current) setSaveError(false);
    }).catch(() => {
      if (current) setSaveError(true);
    });
    return () => { current = false; };
  }, [database, initialProject, project]);

  // Автоматична історія: записуємо знімок проєкту, коли зміни «вляглися».
  const historyRecorded = useRef<string | null>(null);
  useEffect(() => {
    if (!database) return;
    const serialized = JSON.stringify(project);
    if (historyRecorded.current === null) {
      // Стан, завантажений під час відкриття, уже записаний раніше.
      historyRecorded.current = serialized;
      return;
    }
    if (historyRecorded.current === serialized) return;
    const timeout = window.setTimeout(() => {
      historyRecorded.current = serialized;
      appendHistory(database, { time: Date.now(), project }).catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timeout);
  }, [database, project]);

  useEffect(() => {
    setResult(null);
    setError(false);
    if (!valid || !validKerf || parts.length === 0) return;

    let worker: Worker | undefined;
    // Невелика пауза, щоб не перераховувати розкрій на кожне натискання клавіші.
    const timeout = window.setTimeout(() => {
      try {
        worker = new Worker(new URL('./cutting.worker.ts', import.meta.url), { type: 'module' });
      } catch {
        setError(true);
        return;
      }
      worker.onmessage = (event: MessageEvent<CutResult>) => setResult(event.data);
      worker.onerror = () => setError(true);
      worker.postMessage({ width: widthMm, height: heightMm, kerf: kerfMm, parts, minimumOffcutWidth });
    }, 250);
    return () => {
      window.clearTimeout(timeout);
      worker?.terminate();
    };
  }, [widthMm, heightMm, kerfMm, valid, validKerf, parts, minimumOffcutWidth]);

  function addPart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const width = Number(partWidth) * 10;
    const height = Number(partHeight) * 10;
    const count = Number(quantity);
    if (!positiveInteger(width) || !positiveInteger(height)
      || !positiveInteger(count) || count > 999) return;

    const fields = { width, height, name: partName.trim() };
    if (editing === null) {
      const added = Array.from({ length: count }, (_, index) => ({ ...fields, id: nextId + index }));
      updateProject({ parts: [...parts, ...added], nextId: nextId + count });
    } else {
      updateProject({ parts: parts.map((part) => part.id === editing ? { ...part, ...fields } : part) });
    }
    clearPartForm();
  }

  function clearPartForm() {
    setEditing(null);
    setPartWidth('');
    setPartHeight('');
    setPartName('');
    setQuantity('1');
  }

  function updateProject(changes: Partial<Project>) {
    setProject((previous) => ({ ...previous, manualLayout: undefined, ...changes }));
  }

  function openProject(next: Project) {
    clearPartForm();
    setManual(false);
    setSlabWidth(toCmString(next.width));
    setSlabHeight(toCmString(next.height));
    setProject(next);
  }

  const largest = result?.offcuts.length ? preferredOffcut(result.offcuts, minimumOffcutWidth) : undefined;
  const usefulLongOffcut = preferLongOffcut && largest
    && Math.min(largest.width, largest.height) >= minimumOffcutWidth;
  const used = result?.placed.reduce((sum, part) => sum + part.width * part.height, 0) ?? 0;
  const cutLoss = result?.cuts.reduce((sum, cut) => sum + cut.width * cut.height, 0) ?? 0;
  const otherOffcuts = result?.offcuts.reduce((sum, offcut) =>
    offcut === largest ? sum : sum + offcut.width * offcut.height, 0) ?? 0;
  const squareMeters = (area: number) => (area / 1_000_000).toLocaleString('uk-UA', { maximumFractionDigits: 4 });
  const linearMeters = (length: number) => (length / 1000).toLocaleString('uk-UA', { maximumFractionDigits: 2 });

  return (
    <main>
      <h1>GraniteCut</h1>
      {(!database || saveError) && (
        <p role="status">Локальне збереження недоступне. Зміни можуть втратитися після закриття сторінки.</p>
      )}
      <ProjectTools database={database} project={project} openProject={openProject} />
      <HistoryPanel database={database} openProject={openProject} />
      <div className="editor">
        <div className="controls">
          <section aria-labelledby="slab-heading">
            <h2 id="slab-heading">Плита</h2>
            <div className="dimensions">
              <NumberField label="Ширина, см" value={slabWidth} min={10} max={400} step={0.1}
                nudgeStep={1} dialStep={5} labelEvery={50} required
                onChange={(next) => {
                  setSlabWidth(next);
                  updateProject({ width: toMmString(next) });
                }} />
              <NumberField label="Висота, см" value={slabHeight} min={10} max={400} step={0.1}
                nudgeStep={1} dialStep={5} labelEvery={50} required
                onChange={(next) => {
                  setSlabHeight(next);
                  updateProject({ height: toMmString(next) });
                }} />
              <NumberField label="Ширина пропилу, мм" value={kerf} min={0} max={20}
                step={1 / unitsPerMillimeter} dial={false} required
                onChange={(next) => updateProject({ kerf: next })} />
            </div>
          </section>
          <section aria-labelledby="parts-heading">
            <h2 id="parts-heading">Деталі</h2>
            <form onSubmit={addPart}>
              <div className="dimensions">
                <NumberField label="Ширина, см" value={partWidth} min={1} max={400} step={0.1}
                  nudgeStep={1} labelEvery={10} required onChange={setPartWidth} />
                <NumberField label="Висота, см" value={partHeight} min={1} max={400} step={0.1}
                  nudgeStep={1} labelEvery={10} required onChange={setPartHeight} />
                {editing === null && (
                  <NumberField label="Кількість" value={quantity} min={1} max={99}
                    labelEvery={5} required onChange={setQuantity} />
                )}
                <label>Назва (необов’язково)
                  <input value={partName} onChange={(event) => setPartName(event.target.value)} />
                </label>
              </div>
              <div className="toolbar form-actions">
                <button type="submit" className="primary">
                  {editing === null ? 'Додати деталі' : 'Зберегти деталь'}
                </button>
                {editing !== null && <button type="button" onClick={clearPartForm}>Скасувати</button>}
              </div>
            </form>
            {parts.length > 0 && (
              <ul className="parts">
                {parts.map((part) => (
                  <li key={part.id} className={editing === part.id ? 'editing' : undefined}>
                    <span className="part-info">
                      <strong>D{part.id}</strong> {part.width / 10} × {part.height / 10} см
                      {part.name ? ` · ${part.name}` : ''}
                    </span>
                    <span className="row-actions">
                    <button type="button" onClick={() => {
                      setEditing(part.id);
                      setPartWidth(String(part.width / 10));
                      setPartHeight(String(part.height / 10));
                      setPartName(part.name ?? '');
                      setQuantity('1');
                    }}>Редагувати</button>
                    <button type="button" aria-label={`Видалити деталь №${part.id}`}
                      onClick={() => {
                        if (editing === part.id) clearPartForm();
                        updateProject({ parts: parts.filter(({ id }) => id !== part.id) });
                      }}>
                      Видалити
                    </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section aria-labelledby="layout-heading">
          <h2 id="layout-heading">Схема розкрою</h2>
          <div className="toolbar offcut-settings">
            <button type="button" aria-pressed={preferLongOffcut} onClick={() => {
              setManual(false);
              setProject((previous) => ({ ...previous, preferLongOffcut: !preferLongOffcut }));
            }}>Довгий залишок</button>
            {preferLongOffcut && (
              <label>Мінімальна ширина залишку, см
                <input key={minimumOffcutCm} type="number" min="1" step="1" defaultValue={minimumOffcutCm}
                  onBlur={(event) => {
                    const input = event.currentTarget;
                    const value = input.valueAsNumber;
                    if (!positiveInteger(value * 10) || !Number.isInteger(value)) {
                      input.value = String(minimumOffcutCm);
                      return;
                    }
                    if (value === minimumOffcutCm) return;
                    setManual(false);
                    setProject((previous) => ({ ...previous, minimumOffcutCm: value }));
                  }}
                  onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
              </label>
            )}
          </div>
          {result && (
            <div className="toolbar export-tools">
              <button type="button" onClick={() => {
                if (drawing.current) void exportPng(drawing.current)
                  .then(() => setExportError(false)).catch(() => setExportError(true));
              }}>Експортувати PNG</button>
              <button type="button" onClick={() => {
                if (cutsList.current) cutsList.current.open = true;
                window.print();
              }}>Друк / зберегти PDF</button>
              <DrawingShare key={JSON.stringify([width, height, kerf, parts, manual, project.manualLayout, minimumOffcutWidth])}
                drawing={drawing} cutsList={cutsList}
                dimensions={`Плита ${widthMm / 10} × ${heightMm / 10} см · пропил ${kerfMm} мм`} />
              {exportError && <p role="status">Не вдалося зберегти PNG.</p>}
            </div>
          )}
          {result && result.placed.length > 0 && (
            <button type="button" className="manual-toggle" onClick={() => setManual(!manual)}>
              {manual ? 'Повернутися до автоматичного розкрою' : 'Редагувати розкладку вручну'}
            </button>
          )}
          {valid && validKerf && manual && result && result.placed.length > 0 ? (
            <ManualEditor initial={project.manualLayout ?? result.placed}
              parts={parts} drawing={drawing} cutsList={cutsList}
              width={widthMm} height={heightMm} kerf={kerfMm}
              onChange={(manualLayout) => updateProject({ manualLayout })} />
          ) : valid ? (
            <figure>
              <svg ref={drawing} viewBox={`0 0 ${widthMm} ${heightMm}`} role="img"
                aria-label={`Плита ${widthMm / 10} на ${heightMm / 10} сантиметрів`}>
                <rect className="slab" width={widthMm} height={heightMm} />
                {validKerf && result?.offcuts.map((offcut, index) => (
                  <rect key={index} className={offcut === largest ? 'offcut largest' : 'offcut'}
                    x={offcut.x} y={offcut.y} width={offcut.width} height={offcut.height} />
                ))}
                {validKerf && result?.placed.map((part) => (
                  <g key={part.id}>
                    <rect className="part" x={part.x} y={part.y}
                      width={part.width} height={part.height} />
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
                ))}
                {validKerf && result?.cuts.map((cut, index) => (
                  <line key={index} className="cut"
                    x1={cut.x + (cut.axis === 'vertical' ? cut.width / 2 : 0)}
                    y1={cut.y + (cut.axis === 'horizontal' ? cut.height / 2 : 0)}
                    x2={cut.x + (cut.axis === 'vertical' ? cut.width / 2 : cut.width)}
                    y2={cut.y + (cut.axis === 'horizontal' ? cut.height / 2 : cut.height)} />
                ))}
              </svg>
              <figcaption>{widthMm / 10} × {heightMm / 10} см</figcaption>
            </figure>
          ) : (
            <p role="status">Введіть додатні розміри плити з кроком 0,1 см.</p>
          )}
          <div aria-live="polite" hidden={manual && Boolean(result?.placed.length)}>
            {!validKerf && <p>Введіть ширину пропилу від 0 мм із кроком 0,1 мм.</p>}
            {error && <p>Не вдалося розрахувати розкрій.</p>}
            {valid && validKerf && !error && parts.length > 0 && (
              result ? (
                <>
                  <p>Розміщено {result.placed.length} з {parts.length}</p>
                  <dl>
                    <dt>Площа плити</dt><dd>{squareMeters(widthMm * heightMm)} м²</dd>
                    <dt>Використання</dt><dd>{(used / (widthMm * heightMm) * 100).toFixed(2)}%</dd>
                    <dt>{usefulLongOffcut ? 'Найдовший корисний залишок' : 'Найбільший залишок'}</dt>
                    <dd>{largest ? `${largest.width / 10} × ${largest.height / 10} см · ${squareMeters(largest.width * largest.height)} м²` : 'Немає'}</dd>
                    <dt>Інші залишки</dt><dd>{squareMeters(otherOffcuts)} м²</dd>
                    <dt>Втрати на пропили</dt><dd>{squareMeters(cutLoss)} м²</dd>
                    <dt>Кількість різів</dt><dd>{result.cuts.length}</dd>
                    <dt>Довжина різів</dt><dd>{linearMeters(totalCutLength(result.cuts))} пог. м</dd>
                  </dl>
                  {preferLongOffcut && !usefulLongOffcut && (
                    <p>У цій розкладці немає залишку шириною від {minimumOffcutCm} см.</p>
                  )}
                  {result.cuts.length > 0 && (
                    <details ref={cutsList}>
                      <summary>Послідовність різів</summary>
                      <ol>{result.cuts.map((cut, index) => (
                        <li key={index}>{cut.axis === 'vertical' ? 'Вертикальний' : 'Горизонтальний'} · x {cut.x / 10} см, y {cut.y / 10} см · довжина {(cut.axis === 'vertical' ? cut.height : cut.width) / 10} см</li>
                      ))}</ol>
                    </details>
                  )}
                  {result.remaining.length > 0 && (
                    <p>Не помістилися {result.remaining.map(({ id }) => `D${id}`).join(', ')}</p>
                  )}
                </>
              ) : <p>Розраховую розкрій…</p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}

const root = createRoot(document.getElementById('root')!);
root.render(<main><h1>GraniteCut</h1><p role="status">Завантажую проєкт…</p></main>);

async function startEditor() {
  let database: IDBDatabase | undefined;
  try {
    database = await openProjectDatabase();
    const project = await loadProject(database);
    root.render(<SlabEditor initialProject={project ?? defaultProject} database={database} />);
  } catch {
    database?.close();
    root.render(<SlabEditor initialProject={defaultProject} />);
  }
}

void startEditor();

if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  const serviceWorker = new URL('./sw.js', document.baseURI);
  navigator.serviceWorker.register(serviceWorker).catch((error: unknown) => {
    console.warn('Не вдалося підготувати GraniteCut до офлайн-запуску.', error);
  });
}
