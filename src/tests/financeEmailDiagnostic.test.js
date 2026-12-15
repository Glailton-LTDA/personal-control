// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { diagnoseFinanceEmail } from '../../scripts/diagnose-finance-email.mjs';
const endpoint='https://script.google.com/macros/s/synthetic-deployment/exec';
let fetcher, secrets;
const run=()=>diagnoseFinanceEmail({token:'synthetic-admin-token',projectRef:'xfcehxyhhmuscodilfha',fetcher});
beforeEach(()=>{
 secrets=[{name:'GOOGLE_SCRIPT_URL',value:endpoint},{name:'GOOGLE_SCRIPT_SECRET',value:'synthetic-shared-secret'}];
 fetcher=vi.fn(async url=>String(url).startsWith('https://api.supabase.com/')?Response.json(secrets):new Response('Script function not found: doGet',{status:405}));
});
it('uses the admin credential only for the management API and only GETs the provider',async()=>{
 const result=await run();expect(result).toMatchObject({url_configured:true,shared_secret_configured:true,code:'provider_reachable_without_get_handler',http_status:405});
 expect(fetcher).toHaveBeenCalledTimes(2);
 expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',redirect:'error',headers:{Authorization:'Bearer synthetic-admin-token'}});
 expect(fetcher.mock.calls[1][1]).toMatchObject({method:'GET',redirect:'manual',credentials:'omit'});
 expect(fetcher.mock.calls[1][1]).not.toHaveProperty('body');expect(fetcher.mock.calls[1][1]).not.toHaveProperty('headers');
 const report=JSON.stringify(result);for(const value of [endpoint,'synthetic-admin-token','synthetic-shared-secret','synthetic-deployment']) expect(report).not.toContain(value);
});
it.each([undefined,'http://script.google.com/macros/s/test/exec','https://evil.test/macros/s/test/exec','invalid','https://user:pass@script.google.com/macros/s/test/exec','https://script.google.com:444/macros/s/test/exec','https://script.google.com/macros/s/test/dev','https://script.google.com/macros/s/test/exec?to=private@example.test'])('rejects unsafe or missing endpoint %s without contacting it',async value=>{
 secrets[0].value=value;expect((await run()).code).toMatch(/provider_url_|development_url_/);expect(fetcher).toHaveBeenCalledTimes(1);
});
it('requires an administrative token and valid project before any network request',async()=>{
 expect((await diagnoseFinanceEmail({projectRef:'other',fetcher})).code).toBe('diagnostic_configuration_missing');expect(fetcher).not.toHaveBeenCalled();
});
it.each([['Access denied',403,'provider_permission_required'],['Quota exceeded',429,'provider_quota_exceeded'],['Denied',403,'provider_forbidden'],['Unavailable',503,'provider_http_error'],['Missing',404,'provider_not_found'],['Limited',429,'provider_rate_limited'],['Ready',200,'provider_reachable_no_delivery_test']])('classifies %s without exposing the body',async(body,status,code)=>{
 fetcher.mockImplementationOnce(async()=>Response.json(secrets)).mockImplementationOnce(async()=>new Response(body,{status}));
 const result=await run();expect(result.code).toBe(code);expect(JSON.stringify(result)).not.toContain(body);
});
it('does not contact Google sign-in or a foreign redirect target',async()=>{
 for(const target of ['https://accounts.google.com/ServiceLogin','https://evil.test/','http://script.googleusercontent.com/echo','https://user:pass@script.google.com/exec']){
  fetcher.mockImplementationOnce(async()=>Response.json(secrets)).mockImplementationOnce(async()=>new Response(null,{status:302,headers:{location:target}}));
  const result=await run();expect(result.code).toMatch(/google_signin_required|provider_redirect_unexpected/);
 }
 expect(fetcher).toHaveBeenCalledTimes(8);
});
it('allows a Google content redirect, limits loops and handles malformed redirects',async()=>{
 fetcher.mockImplementation(async url=>String(url).startsWith('https://api.supabase.com/')?Response.json(secrets):String(url)===endpoint?new Response(null,{status:302,headers:{location:'https://script.googleusercontent.com/macros/echo?key=synthetic'}}):new Response('ready'));
 expect((await run()).code).toBe('provider_reachable_no_delivery_test');
 fetcher.mockImplementation(async url=>String(url).startsWith('https://api.supabase.com/')?Response.json(secrets):new Response(null,{status:302,headers:{location:endpoint}}));
 expect((await run()).code).toBe('provider_redirect_limit');
 fetcher.mockImplementation(async url=>String(url).startsWith('https://api.supabase.com/')?Response.json(secrets):new Response(null,{status:302}));
 expect((await run()).code).toBe('provider_redirect_invalid');
});
it('handles management errors without exposing their payloads',async()=>{
 fetcher.mockResolvedValueOnce(new Response('private error',{status:403}));expect(await run()).toEqual({code:'management_unavailable',http_status:403});
 fetcher.mockRejectedValueOnce(new Error('private error'));expect(await run()).toEqual({code:'management_unavailable'});
 fetcher.mockResolvedValueOnce(Response.json({private:'secret'}));expect(await run()).toEqual({code:'management_response_invalid'});
});
it('handles an unreadable provider or a large response without leaking it',async()=>{
 fetcher.mockImplementationOnce(async()=>Response.json(secrets)).mockRejectedValueOnce(new Error(endpoint));expect((await run()).code).toBe('provider_probe_failed');
 fetcher.mockImplementationOnce(async()=>Response.json(secrets)).mockImplementationOnce(async()=>new Response('private '.repeat(20000)));expect((await run()).code).toBe('provider_reachable_no_delivery_test');
});
