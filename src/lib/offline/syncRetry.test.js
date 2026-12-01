import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { setOfflineIdentity } from './owner';
import { SyncEngine } from './SyncEngine';
import { readSyncStatus } from './syncMonitor';
import { supabase } from '../supabase';

vi.mock('../supabase', () => ({ supabase: { from: vi.fn() } }));
let engines;
beforeEach(async () => {
  engines = [];
  vi.clearAllMocks();
  await db.sync_queue.clear();
  localStorage.clear();
  setOfflineIdentity('A');
});
afterEach(() => {
  engines.forEach((e) => e.destroy());
  setOfflineIdentity(null);
  vi.restoreAllMocks();
});
const engine = () => {
  const e = new SyncEngine('A', { providers: [] });
  e._isOnline = true;
  engines.push(e);
  return e;
};
const enqueue = (extra = {}) =>
  db.sync_queue.add({
    owner_id: 'A',
    table_name: 'mf_accounts',
    record_id: 'record',
    action: 'update',
    payload: { id: 'record', user_id: 'A' },
    attempts: 5,
    ...extra,
  });
describe('manual queue retries', () => {
  it('retries only selected owned entries, preserving primary keys and never pulling tables', async () => {
    const id = await enqueue(),
      other = await enqueue({ record_id: 'other' }),
      foreign = await enqueue({ owner_id: 'B' });
    const upsert = vi.fn().mockResolvedValue({ error: null });
    supabase.from.mockReturnValue({ upsert });
    const e = engine(),
      pull = vi.spyOn(e, 'pullAll');
    expect(
      (await e.sync({ pull: false, retryIds: [id, foreign, 999] })).pushed
    ).toBe(1);
    expect(upsert).toHaveBeenCalledExactlyOnceWith({
      id: 'record',
      user_id: 'A',
    });
    expect(pull).not.toHaveBeenCalled();
    expect(await db.sync_queue.get(other)).toMatchObject({ attempts: 5 });
    expect(await db.sync_queue.get(foreign)).toMatchObject({ attempts: 5 });
  });
  it('serializes two engines so an operation is sent once', async () => {
    const id = await enqueue({ attempts: 0 });
    const send = vi.fn().mockResolvedValue();
    const one = engine(),
      two = engine();
    vi.spyOn(one, '_processQueueEntry').mockImplementation(send);
    vi.spyOn(two, '_processQueueEntry').mockImplementation(send);
    expect(
      await Promise.all([
        one.drainQueue({ retryIds: [id] }),
        two.drainQueue({ retryIds: [id] }),
      ])
    ).toEqual([1, 0]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(readSyncStatus('A').last_success_at).toBeTruthy();
  });
  it('preserves failed operations with safe diagnostics, resetting only the chosen retry budget', async () => {
    const id = await enqueue();
    const e = engine();
    vi.spyOn(e, '_processQueueEntry').mockRejectedValue({
      code: '42501',
      message: 'private medical content',
    });
    expect(await e.drainQueue({ retryIds: [id] })).toBe(0);
    expect(await db.sync_queue.get(id)).toMatchObject({
      attempts: 1,
      failure: 'permission',
      last_attempt_at: expect.any(String),
    });
    expect(JSON.stringify(await db.sync_queue.get(id))).not.toContain(
      'private medical'
    );
    expect(readSyncStatus('A').last_success_at).toBeNull();
  });
  it('does not reset or send while offline, destroyed or logged out', async () => {
    const id = await enqueue();
    const e = engine();
    const send = vi.spyOn(e, '_processQueueEntry');
    e._isOnline = false;
    await e.drainQueue({ retryIds: [id] });
    e._isOnline = true;
    setOfflineIdentity(null);
    await e.drainQueue({ retryIds: [id] });
    setOfflineIdentity('A');
    e.destroy();
    await e.drainQueue({ retryIds: [id] });
    expect(send).not.toHaveBeenCalled();
    expect((await db.sync_queue.get(id)).attempts).toBe(5);
  });
  it('stops resetting selected entries after the session changes', async () => {
    const id = await enqueue(),
      id2 = await enqueue();
    const e = engine();
    vi.spyOn(db.sync_queue, 'get').mockImplementationOnce(async () => {
      setOfflineIdentity('B');
      return undefined;
    });
    expect(await e.drainQueue({ retryIds: [id, id2] })).toBe(0);
    expect((await db.sync_queue.get(id2)).attempts).toBe(5);
  });
  it('quarantines unknown authors, rejects mismatched payloads and retains unsupported actions', async () => {
    await enqueue({ owner_id: null, table_name: 'trips', attempts: 0 });
    await enqueue({ payload: { user_id: 'B' }, attempts: 0 });
    const invalid = await enqueue({ action: 'invalid', record_id: 'invalid' });
    expect(await engine().drainQueue({ retryIds: [invalid] })).toBe(0);
    expect((await db.sync_queue.get(invalid)).failure).toBe('unsupported');
    expect(await db.sync_queue.count()).toBe(3);
    expect(supabase.from).not.toHaveBeenCalled();
  });
  it('does not send a newer change before an earlier pending change to the same record', async () => {
    const first = await enqueue(),
      second = await enqueue();
    const e = engine(),
      send = vi.spyOn(e, '_processQueueEntry').mockResolvedValue();
    expect(await e.drainQueue({ retryIds: [second] })).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect((await db.sync_queue.get(second)).failure).toBe('dependency');
    expect(await e.drainQueue({ retryIds: [first, second] })).toBe(2);
    expect(send.mock.calls.map(([entry]) => entry.id)).toEqual([first, second]);
  });
  it('caps each manual batch at 100 operations', async () => {
    const ids = [];
    for (let i = 0; i < 101; i++)
      ids.push(await enqueue({ record_id: `record-${i}` }));
    const e = engine();
    vi.spyOn(e, '_processQueueEntry').mockResolvedValue();
    expect(await e.drainQueue({ retryIds: ids })).toBe(100);
    expect((await db.sync_queue.get(ids[100])).attempts).toBe(5);
  });
});
