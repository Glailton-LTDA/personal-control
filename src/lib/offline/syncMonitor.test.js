import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { setOfflineIdentity } from './owner';
import {
  queueModule,
  readQueueSnapshot,
  readSyncStatus,
  recordQueueSync,
  subscribeSyncStatus,
  syncFailure,
  withQueueLock,
} from './syncMonitor';

beforeEach(async () => {
  await db.sync_queue.clear();
  localStorage.clear();
  setOfflineIdentity('A');
});
afterEach(() => {
  vi.restoreAllMocks();
  setOfflineIdentity(null);
});
describe('local sync monitoring', () => {
  it('scopes data to the current owner and strips all record payloads and raw errors', async () => {
    await db.sync_queue.bulkAdd([
      {
        owner_id: 'A',
        table_name: 'mf_accounts',
        action: 'update',
        payload: { name: 'PRIVATE' },
        error: 'PRIVATE',
        attempts: 5,
      },
      {
        owner_id: 'B',
        table_name: 'music_songs',
        action: 'insert',
        payload: { title: 'OTHER' },
      },
      {
        table_name: 'mf_accounts',
        payload: { user_id: 'A' },
        action: 'delete',
      },
      { table_name: 'trips', payload: { title: 'LEGACY' } },
    ]);
    const data = await readQueueSnapshot('A');
    expect(data.items).toHaveLength(2);
    expect(data.items.map((item) => item.attempts)).toEqual([0, 5]);
    expect(data.legacy).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(/PRIVATE|OTHER|LEGACY|payload/);
  });
  it('rejects reads after logout or for a different owner', async () => {
    await expect(readQueueSnapshot('B')).rejects.toThrow(
      'offline_auth_required'
    );
    setOfflineIdentity(null);
    await expect(readQueueSnapshot('A')).rejects.toThrow(
      'offline_auth_required'
    );
    await expect(readQueueSnapshot(null)).rejects.toThrow(
      'offline_auth_required'
    );
  });
  it('rejects a session change during a local read', async () => {
    vi.spyOn(db.sync_queue, 'toArray').mockImplementationOnce(async () => {
      setOfflineIdentity('B');
      return [];
    });
    await expect(readQueueSnapshot('A')).rejects.toThrow(
      'offline_session_changed'
    );
  });
  it('classifies modules and safe failure categories', () => {
    expect(
      [
        'mf_accounts',
        'trip_itinerary',
        'music_songs',
        'unknown',
        undefined,
      ].map(queueModule)
    ).toEqual(['mf', 'trips', 'music', 'other', 'other']);
    expect(syncFailure({ code: '42501' })).toBe('permission');
    expect(syncFailure({ code: '23505' })).toBe('conflict');
    expect(syncFailure({ message: 'offline_action_invalid' })).toBe(
      'unsupported'
    );
    expect(syncFailure(null)).toBe('unknown');
  });
  it('keeps per-owner timestamps without claiming unfinished work succeeded', () => {
    const listener = vi.fn(),
      unsubscribe = subscribeSyncStatus(listener);
    recordQueueSync('A', 0, 0);
    expect(readSyncStatus('A').last_success_at).toBeNull();
    recordQueueSync('A', 2, 0);
    const success = readSyncStatus('A').last_success_at;
    expect(success).toBeTruthy();
    recordQueueSync('A', 1, 1);
    expect(readSyncStatus('A').last_success_at).toBe(success);
    expect(readSyncStatus('B')).toEqual({});
    expect(readSyncStatus(null)).toEqual({});
    window.dispatchEvent(new Event('storage'));
    expect(listener).toHaveBeenCalledTimes(4);
    unsubscribe();
    window.dispatchEvent(new Event('storage'));
    expect(listener).toHaveBeenCalledTimes(4);
  });
  it('tolerates unavailable or corrupt localStorage', () => {
    localStorage.setItem('pc-sync-status:A', '{broken');
    expect(readSyncStatus('A')).toEqual({});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => recordQueueSync('A', 1, 0)).not.toThrow();
  });
  it('serializes same-owner operations while permitting other owners and recovery from rejection', async () => {
    let release;
    const order = [];
    const first = withQueueLock('A', async () => {
      order.push(1);
      await new Promise((r) => {
        release = r;
      });
      throw new Error('first');
    });
    const caught = first.catch(() => {});
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const second = withQueueLock('A', async () => {
      order.push(2);
      return 2;
    });
    expect(await withQueueLock('B', () => 3)).toBe(3);
    expect(order).toEqual([1]);
    release();
    await caught;
    expect(await second).toBe(2);
    expect(order).toEqual([1, 2]);
  });
  it('uses a browser-wide Web Lock when supported', async () => {
    const request = vi.fn(async (_key, task) => task());
    vi.stubGlobal('navigator', { locks: { request } });
    expect(await withQueueLock('A', () => 4)).toBe(4);
    expect(request).toHaveBeenCalledWith('pc-outbox:A', expect.any(Function));
    vi.unstubAllGlobals();
  });
});
