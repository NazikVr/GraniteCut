import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const output = new URL('../dist/', import.meta.url);
const assets = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
  .map((entry) => relative(fileURLToPath(output), join(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort();
const hash = createHash('sha256');
for (const file of assets) hash.update(await readFile(new URL(file, output)));

await writeFile(new URL('sw.js', output), `
const prefix = 'granitecut:' + self.registration.scope + ':';
const version = prefix + ${JSON.stringify(hash.update('service-worker-v3').digest('hex').slice(0, 16))};
const assets = ${JSON.stringify(assets)};
const urls = new Set(assets.map((file) => new URL(file, self.registration.scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(version).then((cache) => cache.addAll([...urls])));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(prefix) && key !== version)
      .map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  if (event.request.mode === 'navigate') {
    const index = new URL('index.html', self.registration.scope);
    event.respondWith(caches.open(version).then(async (cache) =>
      (await cache.match(index, { ignoreVary: true })) ?? fetch(event.request),
    ));
  } else if (urls.has(url.href)) {
    event.respondWith(caches.open(version).then(async (cache) =>
      (await cache.match(url.href, { ignoreVary: true })) ?? fetch(event.request),
    ));
  }
});
`);
