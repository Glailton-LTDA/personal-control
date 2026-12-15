// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { probeEmailProvider } from '../../supabase/functions/send-finance-email/probe.ts';
const endpoint='https://script.google.com/macros/s/synthetic-deployment/exec';
let fetcher, secrets;
const run=()=>probeEmailProvider(secrets[0]?.value,secrets[1]?.value,fetcher);
beforeEach(()=>{
 secrets=[{name:'GOOGLE_SCRIPT_URL',value:endpoint},{name:'GOOGLE_SCRIPT_SECRET',value:'synthetic-shared-secret'}];
 fetcher=vi.fn(async()=>new Response('Script function not found: doGet',{status:405}));
});
it('probes only with GET, without recipients, credentials or response bodies',async()=>{
 const result=await run();expect(result).toMatchObject({url_configured:true,shared_secret_configured:true,code:'provider_reachable_without_get_handler',http_status:405});
 expect(fetcher).toHaveBeenCalledOnce();expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',redirect:'manual',credentials:'omit'});
 expect(fetcher.mock.calls[0][1]).not.toHaveProperty('body');expect(fetcher.mock.calls[0][1]).not.toHaveProperty('headers');
 expect(JSON.stringify(result)).not.toContain(endpoint);expect(JSON.stringify(result)).not.toContain('synthetic-shared-secret');
});
it.each([undefined,'http://script.google.com/macros/s/test/exec','https://evil.test/macros/s/test/exec','invalid','https://user:pass@script.google.com/macros/s/test/exec','https://script.google.com:444/macros/s/test/exec','https://script.google.com/macros/s/test/dev','https://script.google.com/macros/s/test/exec?to=private@example.test'])('rejects unsafe or missing endpoint %s without contacting it',async value=>{
 secrets[0].value=value;expect((await run()).code).toMatch(/provider_url_|development_url_/);expect(fetcher).not.toHaveBeenCalled();
});
it.each([['Access denied',403,'provider_permission_required'],['Quota exceeded',429,'provider_quota_exceeded'],['Denied',403,'provider_forbidden'],['Unavailable',503,'provider_http_error'],['Missing',404,'provider_not_found'],['Limited',429,'provider_rate_limited'],['Ready',200,'provider_reachable_no_delivery_test']])('classifies %s without exposing the body',async(body,status,code)=>{
 fetcher.mockImplementationOnce(async()=>new Response(body,{status}));
 const result=await run();expect(result.code).toBe(code);expect(JSON.stringify(result)).not.toContain(body);
});
it('does not contact Google sign-in or a foreign redirect target',async()=>{
 for(const target of ['https://accounts.google.com/ServiceLogin','https://evil.test/','http://script.googleusercontent.com/echo','https://user:pass@script.google.com/exec']){
  fetcher.mockImplementationOnce(async()=>new Response(null,{status:302,headers:{location:target}}));
  const result=await run();expect(result.code).toMatch(/google_signin_required|provider_redirect_unexpected/);
 }
 expect(fetcher).toHaveBeenCalledTimes(4);
});
it('allows a Google content redirect, limits loops and handles malformed redirects',async()=>{
 fetcher.mockImplementation(async url=>String(url)===endpoint?new Response(null,{status:302,headers:{location:'https://script.googleusercontent.com/macros/echo?key=synthetic'}}):new Response('ready'));
 expect((await run()).code).toBe('provider_reachable_no_delivery_test');
 fetcher.mockImplementation(async()=>new Response(null,{status:302,headers:{location:endpoint}}));
 expect((await run()).code).toBe('provider_redirect_limit');
 fetcher.mockImplementation(async()=>new Response(null,{status:302}));
 expect((await run()).code).toBe('provider_redirect_invalid');
});
it('handles an unreadable provider or a large response without leaking it',async()=>{
 fetcher.mockRejectedValueOnce(new Error(endpoint));expect((await run()).code).toBe('provider_probe_failed');
 fetcher.mockImplementationOnce(async()=>new Response('private '.repeat(20000)));expect((await run()).code).toBe('provider_reachable_no_delivery_test');
});
