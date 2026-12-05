import { download } from './drawing-export';
import { canPlace } from './manual-layout';
import type { Placement } from './cutting';
import { useEffect, useState, type ChangeEvent } from 'react';
import { deleteNamedProject, listSavedProjects, saveNamedProject, type Project, type SavedProject } from './project-storage';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && Number.isSafeInteger(value * 10) && Number.isInteger(value);
}

function isProject(value: unknown): value is Project {
  if (!isRecord(value) || !positiveInteger(value.nextId)
    || !Array.isArray(value.parts) || value.parts.length > 9999) return false;
  const ids = new Set<number>();
  for (const part of value.parts) {
    if (!isRecord(part) || !positiveInteger(part.id) || part.id >= value.nextId || ids.has(part.id)
      || !positiveInteger(part.width) || !positiveInteger(part.height)
      || (part.name !== undefined && typeof part.name !== 'string')) return false;
    ids.add(part.id);
  }
  const validSlab = typeof value.width === 'string' && positiveInteger(Number(value.width))
    && typeof value.height === 'string' && positiveInteger(Number(value.height))
    && typeof value.kerf === 'string' && value.kerf !== '' && Number(value.kerf) >= 0
    && Math.round(Number(value.kerf) * 10) / 10 === Number(value.kerf)
    && Number.isSafeInteger(Math.round(Number(value.kerf) * 10));
  if (!validSlab
    || (value.preferLongOffcut !== undefined && typeof value.preferLongOffcut !== 'boolean')
    || (value.minimumOffcutCm !== undefined && !positiveInteger(value.minimumOffcutCm))) return false;
  if (value.manualLayout === undefined) return true;
  if (!Array.isArray(value.manualLayout) || value.manualLayout.length > value.parts.length) return false;

  const layout: Placement[] = [];
  const dimensions = new Map(value.parts.map((part) => [part.id, part]));
  for (const placement of value.manualLayout) {
    if (!isRecord(placement) || !positiveInteger(placement.id)
      || !positiveInteger(placement.width) || !positiveInteger(placement.height)
      || typeof placement.x !== 'number' || !Number.isSafeInteger(Math.round(placement.x * 10))
      || typeof placement.y !== 'number' || !Number.isSafeInteger(Math.round(placement.y * 10))
      || (placement.name !== undefined && typeof placement.name !== 'string')) return false;
    const part = dimensions.get(placement.id);
    if (!part || !(
      (part.width === placement.width && part.height === placement.height)
      || (part.width === placement.height && part.height === placement.width)
    )) return false;
    dimensions.delete(placement.id);
    layout.push(placement as unknown as Placement);
  }
  return layout.every((part) => canPlace(part, layout, Number(value.width), Number(value.height), Number(value.kerf)));
}

export function ProjectTools({ database, project, openProject }: {
  database?: IDBDatabase;
  project: Project;
  openProject: (project: Project) => void;
}) {
  const [entries, setEntries] = useState<SavedProject[]>([]);
  const [name, setName] = useState('');
  const [active, setActive] = useState('');
  const [status, setStatus] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');

  useEffect(() => {
    if (!database) return;
    listSavedProjects(database).then(setEntries).catch(() => setStatus('Не вдалося відкрити список проєктів.'));
  }, [database]);

  async function backup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const data: unknown = JSON.parse(await file.text());
      if (!isRecord(data) || data.version !== 1 || !isProject(data.project)) {
        throw new Error('Invalid project');
      }
      setActive('');
      setName('');
      openProject(data.project);
      setStatus('Проєкт імпортовано.');
    } catch {
      setStatus('Не вдалося відкрити файл проєкту GraniteCut.');
    }
  }

  return (
    <details className="project-tools">
      <summary>Проєкти та резервні копії</summary>
      {database && (
        <>
          <label>Назва проєкту<input value={name} onChange={(event) => setName(event.target.value)} /></label>
          <div className="toolbar">
            <button type="button" className="primary" disabled={!name.trim() || !isProject(project)} onClick={async () => {
              const entry = { id: active || crypto.randomUUID(), name: name.trim(), project };
              try {
                await saveNamedProject(database, entry);
                setEntries(await listSavedProjects(database));
                setActive(entry.id);
                setStatus('Проєкт збережено.');
              } catch {
                setStatus('Не вдалося зберегти проєкт.');
              }
            }}>Зберегти проєкт</button>
            <button type="button" onClick={() => { setActive(''); setName(''); setStatus(''); }}>
              Зберегти під іншою назвою
            </button>
          </div>
          {entries.length > 0 && (
            <ul className="parts">{entries.map((entry) => (
              <li key={entry.id}>
                <button type="button" className="entry-name" onClick={() => {
                  setActive(entry.id);
                  setName(entry.name);
                  setConfirmDelete('');
                  openProject(entry.project);
                  setStatus('Проєкт відкрито.');
                }}>{entry.name}</button>
                <span className="row-actions">
                  {confirmDelete === entry.id && (
                    <button type="button" onClick={() => setConfirmDelete('')}>Ні</button>
                  )}
                  <button type="button" className={confirmDelete === entry.id ? 'danger' : undefined}
                    onClick={async () => {
                      if (confirmDelete !== entry.id) {
                        setConfirmDelete(entry.id);
                        return;
                      }
                      try {
                        await deleteNamedProject(database, entry.id);
                        setEntries(await listSavedProjects(database));
                        if (active === entry.id) setActive('');
                        setStatus('Проєкт видалено.');
                      } catch {
                        setStatus('Не вдалося видалити проєкт.');
                      }
                      setConfirmDelete('');
                    }}>
                    {confirmDelete === entry.id ? 'Так, видалити' : 'Видалити'}
                  </button>
                </span>
              </li>
            ))}</ul>
          )}
        </>
      )}
      <div className="toolbar">
        <button type="button" disabled={!isProject(project)} onClick={() => download(
          new Blob([JSON.stringify({ version: 1, project }, null, 2)], { type: 'application/json' }),
          'GraniteCut.json',
        )}>Експортувати проєкт</button>
        <label>Імпортувати проєкт<input type="file" accept=".json,application/json" onChange={backup} /></label>
      </div>
      {status && <p role="status">{status}</p>}
    </details>
  );
}
