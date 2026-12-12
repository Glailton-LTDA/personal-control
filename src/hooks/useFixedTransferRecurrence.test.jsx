import React from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useFixedTransferRecurrence, fixedTransferKey } from './useFixedTransferRecurrence';

const state = vi.hoisted(() => ({ owner: 'owner-a', offline: false }));
const rpc = vi.hoisted(() => vi.fn());
const identity = vi.hoisted(() => vi.fn());
const pending = vi.hoisted(() => vi.fn());
const expire = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('../lib/offline/owner', () => ({ offlineIdentity: identity }));
vi.mock('../lib/offline/mfOffline', () => ({ isOffline: () => state.offline, assertNoPendingMfWrites: pending }));
vi.mock('../lib/offline/mfSnapshot', () => ({ expireMfSnapshot: expire }));

const month = () => new Date().toISOString().slice(0, 7);
const settle = async () => { await act(async () => { for(let n=0;n<15;n++) await Promise.resolve(); }); };
function setup(owner = 'owner-a') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({children}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({id}) => useFixedTransferRecurrence(id ? {id} : null), {wrapper, initialProps:{id:owner}});
  return { ...hook, client, invalidate };
}
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); state.owner='owner-a'; state.offline=false;
  rpc.mockResolvedValue({data:0,error:null}); pending.mockResolvedValue(undefined); expire.mockResolvedValue(undefined);
  identity.mockImplementation(async () => state.owner);
});
afterEach(() => {cleanup(); vi.restoreAllMocks();});
it('never calls the API without an authenticated identity or when the supplied owner is stale', async () => {
  const view=setup(null); await settle(); expect(rpc).not.toHaveBeenCalled();
  view.rerender({id:'owner-b'}); await settle(); expect(rpc).not.toHaveBeenCalled();
});
it('sends one small RPC and stores a successful check per owner', async () => {
  const view=setup(); await waitFor(() => expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeTruthy());
  expect(rpc).toHaveBeenCalledExactlyOnceWith('mf_extend_fixed_transfers');
  expect(view.invalidate).not.toHaveBeenCalled(); expect(expire).not.toHaveBeenCalled();
});
it('expires the financial snapshot and refreshes only MF queries when rows were created', async () => {
  rpc.mockResolvedValue({data:12,error:null}); const view=setup();
  await waitFor(() => expect(view.invalidate).toHaveBeenCalledTimes(1));
  expect(expire).toHaveBeenCalledExactlyOnceWith('owner-a');
  const {predicate}=view.invalidate.mock.calls[0][0];
  expect(predicate({queryKey:['mf-transactions','owner-a']})).toBe(true);
  expect(predicate({queryKey:['medical-guide','owner-a']})).toBe(false);
});
it('ignores the old global daily throttle when repairing an orphan after upgrading', async () => {
  localStorage.setItem('mf_fixed_extend_at',String(Date.now())); setup();
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
});
it('does not repeat a successful call on remount or an online event within the same day', async () => {
  const first=setup(); await waitFor(() => expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeTruthy());
  first.unmount(); setup(); act(() => window.dispatchEvent(new Event('online'))); await settle();
  expect(rpc).toHaveBeenCalledTimes(1);
});
it('serializes simultaneous hook instances before checking the throttle', async () => {
  setup(); setup(); await waitFor(() => expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeTruthy());
  await settle(); expect(rpc).toHaveBeenCalledTimes(1);
});
it.each([
  {month:month(),at:Date.now()-86400001},
  {month:'2000-01',at:Date.now()},
  {month:month(),at:Date.now()+86400000},
])('rechecks expired, different-month or future timestamps: %j', async (previous) => {
  localStorage.setItem(fixedTransferKey('owner-a'),JSON.stringify(previous)); setup();
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
});
it('uses a separate throttle for the next authenticated owner', async () => {
  const view=setup(); await waitFor(() => expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeTruthy());
  state.owner='owner-b'; view.rerender({id:'owner-b'});
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
  expect(localStorage.getItem(fixedTransferKey('owner-b'))).toBeTruthy();
});
it('waits for connectivity and retries without polling', async () => {
  state.offline=true; setup(); await settle(); expect(rpc).not.toHaveBeenCalled();
  state.offline=false; act(() => window.dispatchEvent(new Event('online')));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
});
it('does not call the RPC while financial writes are waiting for sync', async () => {
  pending.mockRejectedValueOnce(new Error('pending')); setup(); await settle();
  expect(rpc).not.toHaveBeenCalled(); expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeNull();
  act(() => window.dispatchEvent(new Event('online'))); await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
});
it('does not send a request if the owner changes during the pending-write check', async () => {
  pending.mockImplementationOnce(async () => {state.owner='owner-b';}); setup(); await settle();
  expect(rpc).not.toHaveBeenCalled();
});
it.each(['error','rejection'])('keeps a failed %s retriable without a success timestamp', async (kind) => {
  if(kind==='error') rpc.mockResolvedValueOnce({data:null,error:{code:'denied'}});
  else rpc.mockRejectedValueOnce(new Error('network'));
  setup(); await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1)); await settle();
  expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeNull();
  act(() => window.dispatchEvent(new Event('online'))); await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
});
it('discards completion after logout or unmount', async () => {
  let resolve; rpc.mockReturnValueOnce(new Promise(r => {resolve=r;})); const view=setup();
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1)); view.unmount(); state.owner=null;
  await act(async () => {resolve({data:12,error:null});});
  expect(view.invalidate).not.toHaveBeenCalled(); expect(expire).not.toHaveBeenCalled();
  expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeNull();
});
it('does not refresh a new session if the owner changes during snapshot expiry', async () => {
  rpc.mockResolvedValue({data:12,error:null}); expire.mockImplementationOnce(async () => {state.owner='owner-b';});
  const view=setup(); await waitFor(() => expect(expire).toHaveBeenCalled()); await settle();
  expect(view.invalidate).not.toHaveBeenCalled(); expect(localStorage.getItem(fixedTransferKey('owner-a'))).toBeNull();
});
it('handles malformed optional local storage', async () => {
  localStorage.setItem(fixedTransferKey('owner-a'),'{broken'); setup();
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
});
it('does not lose successful work when local storage writes are unavailable', async () => {
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(() => {throw new Error('unavailable');});
  rpc.mockResolvedValue({data:1,error:null}); const view=setup();
  await waitFor(() => expect(view.invalidate).toHaveBeenCalled()); await settle();
  expect(expire).toHaveBeenCalledExactlyOnceWith('owner-a');
});

it('does not start a request after unmount during asynchronous session verification', async () => {
  let resolve;
  identity.mockResolvedValueOnce('owner-a').mockReturnValueOnce(new Promise(r => {resolve=r;}));
  const view=setup(); await waitFor(() => expect(identity).toHaveBeenCalledTimes(2));
  view.unmount(); await act(async () => {resolve('owner-a');});
  expect(rpc).not.toHaveBeenCalled();
});
