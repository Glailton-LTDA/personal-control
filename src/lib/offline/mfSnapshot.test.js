import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { db, MF_SYNC_TABLES } from './db';
import { setOfflineIdentity } from './owner';
import {
  withMfSnapshot,
  expireMfSnapshot,
  MF_SNAPSHOT_TTL,
  MF_SNAPSHOT_COLUMNS,
} from './mfSnapshot';
import { clearMfCache } from './mfOffline';

beforeEach(async () => {
  await db.cache_meta.clear();
  await db.sync_queue.clear();
  setOfflineIdentity('A');
});
afterEach(() => {
  vi.restoreAllMocks();
  setOfflineIdentity(null);
});
const success = () => ({ complete: true, rows: { mf_accounts: [] } });

it('shares a successful snapshot for ten minutes across provider instances', async () => {
  const pull = vi.fn().mockResolvedValue(success());
  expect(await withMfSnapshot('A', pull)).toEqual({ mf_accounts: [] });
  expect(await withMfSnapshot('A', pull)).toEqual({});
  expect(pull).toHaveBeenCalledTimes(1);
  const stored = await db.cache_meta.get('mf-snapshot:A');
  vi.spyOn(Date, 'now').mockReturnValue(stored.completed_at + MF_SNAPSHOT_TTL);
  await withMfSnapshot('A', pull);
  expect(pull).toHaveBeenCalledTimes(2);
});
it('does not inherit freshness from another owner or run without authentication', async () => {
  const pull = vi.fn().mockResolvedValue(success());
  await withMfSnapshot('A', pull);
  setOfflineIdentity('B');
  await withMfSnapshot('B', pull);
  setOfflineIdentity(null);
  expect(await withMfSnapshot('B', pull)).toEqual({});
  expect(await withMfSnapshot(null, pull)).toEqual({});
  expect(pull).toHaveBeenCalledTimes(2);
});
it('never marks failed or partial downloads as complete and tolerates future timestamps', async () => {
  const pull = vi.fn().mockResolvedValue({ complete: false, rows: {} });
  await withMfSnapshot('A', pull);
  await withMfSnapshot('A', pull);
  expect(await db.cache_meta.count()).toBe(0);
  pull.mockRejectedValueOnce(new Error('network'));
  await expect(withMfSnapshot('A', pull)).rejects.toThrow('network');
  expect(await db.cache_meta.count()).toBe(0);
  await db.cache_meta.put({
    key: 'mf-snapshot:A',
    version: 1,
    completed_at: Date.now() + 100000,
  });
  await withMfSnapshot('A', pull);
  expect(pull).toHaveBeenCalledTimes(4);
});
it('does not stamp metadata after the session changes', async () => {
  await withMfSnapshot('A', async () => {
    setOfflineIdentity('B');
    return success();
  });
  expect(await db.cache_meta.count()).toBe(0);
});
it('serializes parallel providers and invalidates the marker with the user cache', async () => {
  const pull = vi.fn().mockResolvedValue(success());
  await Promise.all([withMfSnapshot('A', pull), withMfSnapshot('A', pull)]);
  expect(pull).toHaveBeenCalledTimes(1);
  await clearMfCache();
  expect(await db.cache_meta.count()).toBe(0);
  await withMfSnapshot('A', pull);
  expect(pull).toHaveBeenCalledTimes(2);
});
it('retains the snapshot while there are unsent writes', async () => {
  await withMfSnapshot('A', async () => success());
  await db.sync_queue.add({ owner_id: 'A', table_name: 'mf_accounts' });
  await expect(clearMfCache()).rejects.toThrow('mf_pending_offline_changes');
  expect(await db.cache_meta.count()).toBe(1);
});
it('defines every canonical offline projection without wildcard selects', () => {
  expect(Object.keys(MF_SNAPSHOT_COLUMNS).sort()).toEqual(
    [...MF_SYNC_TABLES].sort()
  );
  for (const fields of Object.values(MF_SNAPSHOT_COLUMNS)) {
    expect(fields).toContain('user_id');
    expect(fields).not.toContain('*');
  }
});

it('expires a bulk restore marker without deleting cached records', async () => {
  await withMfSnapshot('A', async () => success());
  await db.mf_accounts.put({id:'still-local',user_id:'A'});
  await expireMfSnapshot('A');
  expect(await db.cache_meta.get('mf-snapshot:A')).toBeUndefined();
  expect(await db.mf_accounts.get('still-local')).toBeTruthy();
  await expireMfSnapshot(null);
});
