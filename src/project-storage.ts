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
const projectKey = 'current';

export function openProjectDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('granitecut', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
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
