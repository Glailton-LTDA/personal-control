import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useSyncCenter } from './useSyncCenter';
import { db } from '../lib/offline/db';
import { setOfflineIdentity } from '../lib/offline/owner';
import { SyncEngine } from '../lib/offline/SyncEngine';
vi.mock('../lib/offline/SyncEngine', () => ({ SyncEngine: vi.fn() }));
let sync, destroy;
const online = (value) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
beforeEach(async () => {
  await db.sync_queue.clear();
  setOfflineIdentity('A');
  online(true);
  sync = vi.fn().mockResolvedValue({ pushed: 0 });
  destroy = vi.fn();
  SyncEngine.mockImplementation(function () {
    return { sync, destroy };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  online(true);
  setOfflineIdentity(null);
});
describe('sync center local subscriptions and retry lifecycle', () => {
  it('observes local queue changes without constructing a network engine', async () => {
    const { result } = renderHook(() => useSyncCenter('A'));
    await waitFor(() => expect(result.current.snapshot?.items).toHaveLength(0));
    await act(async () => {
      await db.sync_queue.add({ owner_id: 'A', table_name: 'mf_accounts' });
    });
    await waitFor(() => expect(result.current.snapshot.items).toHaveLength(1));
    expect(SyncEngine).not.toHaveBeenCalled();
  });
  it('hides old data immediately on user switch and logout and unsubscribes', async () => {
    await db.sync_queue.add({ owner_id: 'A', table_name: 'mf_accounts' });
    const { result, rerender, unmount } = renderHook(
      ({ owner }) => useSyncCenter(owner),
      { initialProps: { owner: 'A' } }
    );
    await waitFor(() => expect(result.current.snapshot?.items).toHaveLength(1));
    setOfflineIdentity('B');
    rerender({ owner: 'B' });
    expect(result.current.snapshot).toBeNull();
    await waitFor(() => expect(result.current.snapshot?.items).toHaveLength(0));
    setOfflineIdentity(null);
    rerender({ owner: null });
    expect(result.current.snapshot).toBeNull();
    await act(async () => {
      await result.current.retry([1]);
    });
    expect(sync).not.toHaveBeenCalled();
    unmount();
  });
  it('blocks offline replays and reacts to connectivity events', async () => {
    const { result } = renderHook(() => useSyncCenter('A'));
    act(() => {
      online(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current.online).toBe(false);
    await act(async () => {
      await result.current.retry([1]);
    });
    expect(sync).not.toHaveBeenCalled();
    act(() => {
      online(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current.online).toBe(true);
  });
  it('prevents duplicate clicks, sends selected IDs without a pull, and destroys the engine', async () => {
    let resolve;
    sync.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const { result } = renderHook(() => useSyncCenter('A'));
    let first, second;
    await act(async () => {
      first = result.current.retry([1]);
      second = result.current.retry([1]);
    });
    expect(sync).toHaveBeenCalledExactlyOnceWith({
      pull: false,
      retryIds: [1],
    });
    expect(result.current.busy).toBe(true);
    await act(async () => {
      resolve({ pushed: 1 });
      await Promise.all([first, second]);
    });
    expect(result.current.busy).toBe(false);
    expect(destroy).toHaveBeenCalled();
  });
  it('shows local errors and recovers on explicit refresh', async () => {
    const spy = vi
      .spyOn(db.sync_queue, 'toArray')
      .mockRejectedValueOnce(new Error('storage'));
    const { result } = renderHook(() => useSyncCenter('A'));
    await waitFor(() => expect(result.current.error).toBe(true));
    spy.mockRestore();
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.snapshot?.items).toHaveLength(0));
    sync.mockRejectedValueOnce(new Error('storage'));
    await act(async () => {
      await result.current.retry([1]);
    });
    expect(result.current.error).toBe(true);
    expect(destroy).toHaveBeenCalled();
  });
  it('checks identity again at retry time and destroys a running engine on unmount', async () => {
    const { result, unmount } = renderHook(() => useSyncCenter('A'));
    setOfflineIdentity('B');
    await act(async () => {
      await result.current.retry([1]);
    });
    expect(sync).not.toHaveBeenCalled();
    setOfflineIdentity('A');
    let resolve;
    sync.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    let pending;
    await act(async () => {
      pending = result.current.retry([1]);
    });
    unmount();
    expect(destroy).toHaveBeenCalled();
    await act(async () => {
      resolve();
      await pending;
    });
  });
});
