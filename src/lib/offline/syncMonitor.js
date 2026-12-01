import Dexie from 'dexie';
import { db } from './db';
import { offlineIdentity, queueOwner } from './owner';

const drains = new Map();
const eventName = 'offline-sync-status';
const key = (owner) => `pc-sync-status:${owner}`;
export const queueModule = (table = '') =>
  table.startsWith('mf_')
    ? 'mf'
    : table.startsWith('trip')
      ? 'trips'
      : table.startsWith('music_')
        ? 'music'
        : 'other';

// Shared by every engine, including background sends and manual retries.
export function withQueueLock(owner, task) {
  const previous = drains.get(owner) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => {
      const locks = globalThis.navigator?.locks;
      return locks ? locks.request(`pc-outbox:${owner}`, task) : task();
    });
  drains.set(owner, next);
  const cleanup = () => {
    if (drains.get(owner) === next) drains.delete(owner);
  };
  next.then(cleanup, cleanup);
  return next;
}

export function readSyncStatus(owner) {
  if (!owner) return {};
  try {
    return JSON.parse(localStorage.getItem(key(owner))) || {};
  } catch {
    return {};
  }
}

export function recordQueueSync(owner, pushed, remaining) {
  const previous = readSyncStatus(owner);
  const timestamp = new Date().toISOString();
  const status = {
    last_attempt_at: timestamp,
    last_success_at:
      pushed > 0 && remaining === 0
        ? timestamp
        : previous.last_success_at || null,
  };
  try {
    localStorage.setItem(key(owner), JSON.stringify(status));
  } catch {
    /* Queue writes remain durable in IndexedDB. */
  }
  window.dispatchEvent(new CustomEvent(eventName, { detail: { owner } }));
}

export function subscribeSyncStatus(callback) {
  window.addEventListener(eventName, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(eventName, callback);
    window.removeEventListener('storage', callback);
  };
}

// Never return payloads, record names, raw errors or another user's operations.
export async function readQueueSnapshot(owner) {
  if (!owner || (await Dexie.waitFor(offlineIdentity())) !== owner)
    throw new Error('offline_auth_required');
  const rows = await db.sync_queue.toArray();
  if ((await offlineIdentity()) !== owner)
    throw new Error('offline_session_changed');
  const items = rows
    .filter((row) => queueOwner(row) === owner)
    .map((row) => ({
      id: row.id,
      module: queueModule(row.table_name),
      action: row.action,
      created_at: row.created_at,
      attempts: row.attempts || 0,
      last_attempt_at: row.last_attempt_at,
      failure: row.failure || 'unknown',
    }))
    .sort((a, b) => b.id - a.id);
  return {
    items,
    legacy: rows.some((row) => !queueOwner(row)),
    ...readSyncStatus(owner),
  };
}

export function syncFailure(error) {
  if (['42501', 'PGRST301', 'PGRST302'].includes(error?.code))
    return 'permission';
  if (['23505', '23503', '40001'].includes(error?.code)) return 'conflict';
  if (error?.message === 'offline_action_invalid') return 'unsupported';
  return 'unknown';
}
