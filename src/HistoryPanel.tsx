import { useState, type SyntheticEvent } from 'react';
import {
  clearHistory, historyLimit, listHistory,
  type Project, type StoredHistoryEntry,
} from './project-storage';

function describe(project: Project) {
  const slab = `Плита ${Number(project.width) / 10} × ${Number(project.height) / 10} см`;
  const parts = `деталей: ${project.parts.length}`;
  return project.manualLayout ? `${slab} · ${parts} · ручна розкладка` : `${slab} · ${parts}`;
}

function formatTime(time: number) {
  return new Date(time).toLocaleString('uk-UA', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

export function HistoryPanel({ database, openProject }: {
  database?: IDBDatabase;
  openProject: (project: Project) => void;
}) {
  const [entries, setEntries] = useState<StoredHistoryEntry[]>([]);
  const [status, setStatus] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  function refresh() {
    if (!database) return;
    listHistory(database)
      .then((next) => { setEntries(next); setStatus(''); })
      .catch(() => setStatus('Не вдалося відкрити історію.'));
  }

  function toggled(event: SyntheticEvent<HTMLDetailsElement>) {
    if (event.currentTarget.open) {
      setConfirmClear(false);
      refresh();
    }
  }

  if (!database) return null;

  return (
    <details className="project-tools history-panel" onToggle={toggled}>
      <summary>Історія змін</summary>
      <p className="hint">
        Кожна зміна зберігається тут автоматично (останні {historyLimit}),
        навіть якщо ви не зберегли роботу як проєкт. Натисніть «Відновити»,
        щоб повернутися до потрібного стану.
      </p>
      {entries.length === 0 ? (
        <p>Історія поки порожня. Вона наповнюється в міру ваших змін.</p>
      ) : (
        <>
          <ul className="parts">{entries.map((entry) => (
            <li key={entry.key}>
              <span className="part-info">
                <strong>{formatTime(entry.time)}</strong> · {describe(entry.project)}
              </span>
              <span className="row-actions">
                <button type="button" onClick={() => {
                  openProject(entry.project);
                  setStatus(`Відновлено стан за ${formatTime(entry.time)}.`);
                }}>Відновити</button>
              </span>
            </li>
          ))}</ul>
          <div className="toolbar">
            {confirmClear && (
              <button type="button" onClick={() => setConfirmClear(false)}>Ні</button>
            )}
            <button type="button" className={confirmClear ? 'danger' : undefined} onClick={async () => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              setConfirmClear(false);
              try {
                await clearHistory(database);
                setEntries([]);
                setStatus('Історію очищено.');
              } catch {
                setStatus('Не вдалося очистити історію.');
              }
            }}>{confirmClear ? 'Так, очистити' : 'Очистити історію'}</button>
          </div>
        </>
      )}
      {status && <p role="status">{status}</p>}
    </details>
  );
}
