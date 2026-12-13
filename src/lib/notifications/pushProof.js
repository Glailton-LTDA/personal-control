// A URL is not evidence of a notification-button click. The worker deposits a
// short-lived, one-use proof in this origin's IndexedDB before opening the app.
// No names, medication details, tokens or credentials are persisted here.
export async function consumePushProof(userId, intent) {
  if (!userId || intent.ownerId !== userId) return false;
  return new Promise(resolve => {
    const request = indexedDB.open('pc-notification-actions', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('intents', { keyPath: 'requestId' });
    request.onerror = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('intents', 'readwrite');
      const store = transaction.objectStore('intents');
      const get = store.get(intent.requestId);
      let matched = false;
      get.onsuccess = () => {
        const saved = get.result;
        matched = !!saved && ['requestId', 'ownerId', 'reminderId', 'remindAt', 'createdAt', 'action'].every(key => saved[key] === intent[key]);
        if (matched) store.delete(intent.requestId);
      };
      transaction.oncomplete = () => { db.close(); resolve(matched); };
      transaction.onerror = transaction.onabort = () => { db.close(); resolve(false); };
    };
  });
}
