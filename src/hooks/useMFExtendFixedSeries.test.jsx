import React from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useMFExtendFixedSeries, FIXED_EXTEND_STORAGE } from './useMinhasFinancas';
const state=vi.hoisted(() => ({owner:'owner',offline:false,rows:[],error:null}));
const chain=vi.hoisted(() => {
 const q={}; for(const name of ['select','eq','neq','order','insert']) q[name]=vi.fn(() => q);
 q.then=(resolve) => Promise.resolve({data:[],error:null}).then(resolve);
 return q;
});
const all=vi.hoisted(() => vi.fn());
const mutate=vi.hoisted(() => vi.fn());
vi.mock('./useFixedTransferRecurrence', () => ({useFixedTransferRecurrence:vi.fn()}));
vi.mock('../lib/supabase', () => ({supabase:{from:vi.fn(() => chain)}}));
vi.mock('../lib/offline/owner', () => ({offlineIdentity:async () => state.owner}));
vi.mock('../lib/offline/mfOffline', () => ({
 isOffline:() => state.offline,
 mfSelectAll:all,
 mfSelect:vi.fn(),mfMutate:mutate,assertNoPendingMfWrites:vi.fn(),
}));
function setup(user={id:'owner'}) {
 const client=new QueryClient(); const invalidate=vi.spyOn(client,'invalidateQueries');
 const wrapper=({children}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
 const view=renderHook(() => useMFExtendFixedSeries(user),{wrapper}); return {...view,invalidate};
}
const settle=async () => {await act(async () => {for(let n=0;n<20;n++) await Promise.resolve();});};
beforeEach(() => {
 vi.clearAllMocks(); localStorage.clear(); state.owner='owner';state.offline=false;state.rows=[];state.error=null;
 all.mockImplementation(async (_table,build) => {build();return {data:state.rows,error:state.error};});
 mutate.mockImplementation(async (operation) => operation.run());
});
afterEach(() => {cleanup();vi.restoreAllMocks();});
it('keeps ordinary fixed series paginated and excludes transfers handled atomically by the RPC', async () => {
 setup(); await waitFor(() => expect(localStorage.getItem(FIXED_EXTEND_STORAGE)).toBeTruthy());
 expect(all).toHaveBeenCalledWith('mf_transactions',expect.any(Function),{cache:false});
 expect(chain.select).toHaveBeenCalledWith(expect.stringContaining('id,user_id,account_id'));
 expect(chain.select).not.toHaveBeenCalledWith('*');
 expect(chain.eq).toHaveBeenCalledWith('user_id','owner');
 expect(chain.neq).toHaveBeenCalledWith('type','TRANSFERENCIA');
 expect(chain.order).toHaveBeenCalledWith('payment_date'); expect(chain.order).toHaveBeenCalledWith('id');
});
it.each([null,{id:'other'}])('does not perform legacy data reads with absent or stale identity %j', async (user) => {
 setup(user); await settle(); expect(all).not.toHaveBeenCalled();
});
it('does not read while offline', async () => {
 state.offline=true;setup();await settle();expect(all).not.toHaveBeenCalled();
});
it('keeps legacy reads throttled without interfering with transfer recovery', async () => {
 localStorage.setItem(FIXED_EXTEND_STORAGE,String(Date.now())); setup();await settle();expect(all).not.toHaveBeenCalled();
});
it('does not mark a failed paginated query as successful', async () => {
 state.error={message:'denied'};setup();await waitFor(() => expect(all).toHaveBeenCalled());await settle();
 expect(localStorage.getItem(FIXED_EXTEND_STORAGE)).toBeNull();
});
it('continues extending ordinary expense series', async () => {
 state.rows=[{id:'head',user_id:'owner',account_id:'acc',type:'DESPESA',description:'Synthetic rent',amount:100,
  payment_date:new Date().toISOString().slice(0,10),is_fixed:true}];
 const view=setup();await waitFor(() => expect(view.invalidate).toHaveBeenCalled());
 expect(mutate).toHaveBeenCalledWith(expect.objectContaining({table:'mf_transactions',action:'insert',payload:expect.any(Array)}));
 expect(chain.insert.mock.calls[0][0][0]).toMatchObject({user_id:'owner',account_id:'acc',status:'PENDENTE',parent_transaction_id:'head'});
});
it('rejects a late expense extension if the session changed during its read', async () => {
 state.rows=[{id:'head',user_id:'owner',account_id:'acc',type:'DESPESA',payment_date:'2026-01-01',is_fixed:true}];
 all.mockImplementationOnce(async () => {state.owner='other';return {data:state.rows,error:null};});
 setup();await waitFor(() => expect(all).toHaveBeenCalled());await settle();expect(mutate).not.toHaveBeenCalled();
 expect(chain.eq).not.toHaveBeenCalledWith('account_type','CARTAO');
});
