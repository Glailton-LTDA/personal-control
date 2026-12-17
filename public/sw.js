/* Service worker do Personal Control (PWA — Fase 9).
 * - Shell (navegação): rede com fallback para o cache offline.
 * * Assets: cache-first com revalidação em segundo plano.
 * - APIs (Supabase): sempre rede — dados ficam no Dexie/React Query.
 * - Push global: abre registros e encaminha ações para o app autenticado. */

// Notifications carry identifiers only. Writes run in the app after login;
// the worker never reads session storage or sends authenticated API requests.
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function localUrl(value) {
  try {
    const url = new URL(value || '/', self.location.origin);
    url.hash = '';
    return url.origin === self.location.origin ? url.href : new URL('/', self.location.origin).href;
  } catch { return new URL('/', self.location.origin).href; }
}
function savePushProof(intent) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pc-notification-actions', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('intents', { keyPath: 'requestId' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('intents', 'readwrite');
      const store = transaction.objectStore('intents');
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (row) {
          if (Date.now() - Date.parse(row.value.createdAt) > 15 * 60000) row.delete();
          row.continue();
        }
      };
      store.put(intent);
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { /* malformed */ }
  if (!payload || typeof payload !== 'object') return;
  if (payload.type && !['mf-reminder', 'health-reminder', 'app-reminder'].includes(payload.type)) return;
  const health = payload.type === 'health-reminder' ? payload.notificationAction : null;
  const valid = health && uuid(health.ownerId) && uuid(health.reminderId) && Number.isFinite(Date.parse(health.remindAt));
  const actions = valid && Array.isArray(payload.actions) ? payload.actions.filter(item =>
    item && ['take', 'snooze'].includes(item.action) && typeof item.title === 'string').slice(0, 2).map(item => ({ action: item.action, title: item.title.slice(0, 120) })) : [];
  event.waitUntil(self.registration.showNotification(payload.title || 'Personal Control', {
    body: payload.body || '', tag: payload.tag || 'mf-reminder',
    renotify: payload.type !== 'health-reminder', actions,
    data: { url: localUrl(payload.url), health: valid ? health : null },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = new URL(localUrl(data.url));
  let intent = null;
  if (['take', 'snooze'].includes(event.action) && data.health &&
    (event.notification.actions || []).some(item => item.action === event.action)) {
    intent = { ownerId: data.health.ownerId, reminderId: data.health.reminderId, remindAt: data.health.remindAt, action: event.action, createdAt: new Date().toISOString(), requestId: crypto.randomUUID() };
    // Fragment is never sent to the server and is removed after login.
    url.hash = 'pc-notification=' + encodeURIComponent(JSON.stringify(intent));
  }
  event.waitUntil((async () => {
    if (intent) {
      try { await savePushProof(intent); } catch { url.hash = ''; }
    }
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const win of windows) {
      if (!win.url || new URL(win.url).origin !== self.location.origin) continue;
      try { await win.navigate(url.href); return await win.focus(); } catch { /* try another window */ }
    }
    return self.clients.openWindow(url.href);
  })());
});

const CACHE = 'personalcontrol-shell-v2';
const SHELL = [
  '/',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith('personalcontrol-shell-') && key !== CACHE).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // APIs externas (Supabase) e cross-origin: sempre rede.
  if (url.origin !== self.location.origin) return;

  // Navegação SPA: rede primeiro, shell do cache quando offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/'))
    );
    return;
  }

  // Assets: cache-first com atualização em segundo plano.
  event.respondWith(
    caches.match(request).then((cached) => {
      const refresh = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
          }
          return response;
        })
        .catch(() => cached);
      return cached || refresh;
    })
  );
});
