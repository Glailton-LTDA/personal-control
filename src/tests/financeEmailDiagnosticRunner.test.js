// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import {diagnoseFinanceEmail} from '../../scripts/diagnose-finance-email.mjs';
let fetcher;
const report={code:'provider_reachable_without_get_handler',url_configured:true,shared_secret_configured:true,http_status:405,redirects:0};
const run=()=>diagnoseFinanceEmail({token:'synthetic-admin-token',projectRef:'xfcehxyhhmuscodilfha',fetcher});
beforeEach(()=>{fetcher=vi.fn().mockResolvedValueOnce(Response.json({...report,private:'must not appear'}));});
it('only authenticates to the fixed project diagnostic GET, without sending',async()=>{
 expect(await run()).toEqual(report);expect(fetcher).toHaveBeenCalledOnce();
 expect(fetcher.mock.calls[0][0]).toBe('https://xfcehxyhhmuscodilfha.supabase.co/functions/v1/send-finance-email?diagnostic=provider');
 expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',headers:{Authorization:'Bearer synthetic-admin-token'},redirect:'error'});
 expect(fetcher.mock.calls[0][1]).not.toHaveProperty('body');
});
it('does not connect without a token or with an invalid project',async()=>{expect((await diagnoseFinanceEmail({projectRef:'invalid',fetcher})).code).toBe('diagnostic_configuration_missing');expect(fetcher).not.toHaveBeenCalled();});
it('only emits a validated administrative URL fingerprint, never a raw URL',async()=>{
 for(const fingerprint of ['a'.repeat(64),'https://private.example.test','z'.repeat(64),null]){
  fetcher=vi.fn().mockResolvedValueOnce(Response.json({...report,provider_url_sha256:fingerprint}));
  expect(await run()).toEqual(fingerprint==='a'.repeat(64)?{...report,provider_url_sha256:fingerprint}:report);
 }
});
it('does not reveal failures, malformed reports or extra values',async()=>{
 fetcher=vi.fn().mockRejectedValue(new Error('private'));expect(await run()).toEqual({code:'diagnostic_unavailable'});
 fetcher=vi.fn().mockResolvedValueOnce(new Response('private',{status:401}));expect(await run()).toEqual({code:'diagnostic_endpoint_unavailable',http_status:401});
 fetcher=vi.fn().mockResolvedValueOnce(Response.json({code:'private token'}));expect(await run()).toEqual({code:'diagnostic_response_invalid'});
});
