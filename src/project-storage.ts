import type { Part, Placement } from './cutting';

export interface Project {
  width: string;
  height: string;
  kerf: string;
  parts: Part[];
  nextId: number;
  preferLongOffcut?: boolean;
  minimumOffcutCm?: number;
  manualLayout?: Placement[];
}

const storeName = 'projects';
const historyStoreName = 'history';
const projectKey = 'current';
export const historyLimit = 100;

export function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('granitecut', 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) {
        request.result.createObjectStore(storeName);
      }
      if (!request.result.objectStoreNames.contains(historyStoreName)) {
        request.result.createObjectStore(historyStoreName, { autoIncrement: true });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

export function loadProject(database: IDBDatabase): Promise<Project | undefined> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName);
    const request = transaction.objectStore(storeName).get(projectKey);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function saveProject(database: IDBDatabase, project: Project): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(project, projectKey);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export interface SavedProject {
  id: string;
  name: string;
  project: Project;
}

export function listSavedProjects(database: IDBDatabase): Promise<SavedProject[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName);
    const request = transaction.objectStore(storeName).getAll(
      IDBKeyRange.bound('saved:', 'saved;', false, true),
    );
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function saveNamedProject(database: IDBDatabase, entry: SavedProject): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(entry, `saved:${entry.id}`);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export function deleteNamedProject(database: IDBDatabase, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).delete(`saved:${id}`);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export interface HistoryEntry {
  time: number;
  project: Project;
}

export interface StoredHistoryEntry extends HistoryEntry {
  key: number;
}

export function appendHistory(database: IDBDatabase, entry: HistoryEntry): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(historyStoreName, 'readwrite');
    const store = transaction.objectStore(historyStoreName);
    store.add(entry);
    const count = store.count();
    count.onsuccess = () => {
      let excess = count.result - historyLimit;
      if (excess <= 0) return;
      // Ключі зростають, тому курсор із початку проходить найстаріші записи.
      const cursorRequest = store.openKeyCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor || excess <= 0) return;
        store.delete(cursor.primaryKey);
        excess -= 1;
        cursor.continue();
      };
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export function listHistory(database: IDBDatabase): Promise<StoredHistoryEntry[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(historyStoreName);
    const store = transaction.objectStore(historyStoreName);
    const values: IDBRequest<HistoryEntry[]> = store.getAll();
    const keys = store.getAllKeys();
    transaction.oncomplete = () => resolve(values.result
      .map((entry, index) => ({ ...entry, key: Number(keys.result[index]) }))
      .reverse());
    transaction.onabort = () => reject(transaction.error);
  });
}

export function clearHistory(database: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(historyStoreName, 'readwrite');
    transaction.objectStore(historyStoreName).clear();
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}
