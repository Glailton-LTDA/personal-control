// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest';
import {diagnoseFinanceEmail} from '../../scripts/diagnose-finance-email.mjs';
let fetcher;
const report={code:'provider_reachable_without_get_handler',url_configured:true,shared_secret_configured:true,http_status:405,redirects:0};
const run=()=>diagnoseFinanceEmail({token:'synthetic-admin-token',projectRef:'xfcehxyhhmuscodilfha',fetcher});
beforeEach(()=>{fetcher=vi.fn().mockResolvedValueOnce(Response.json([{name:'service_role',api_key:'synthetic-server-key'}])).mockResolvedValueOnce(Response.json({...report,private:'must not appear'}));});
it('only authenticates to management and the fixed project diagnostic GET, without sending',async()=>{
 expect(await run()).toEqual(report);expect(fetcher).toHaveBeenCalledTimes(2);
 expect(fetcher.mock.calls[0][0]).toBe('https://api.supabase.com/v1/projects/xfcehxyhhmuscodilfha/api-keys?reveal=true');
 expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',headers:{Authorization:'Bearer synthetic-admin-token'},redirect:'error'});
 expect(fetcher.mock.calls[1][0]).toBe('https://xfcehxyhhmuscodilfha.supabase.co/functions/v1/send-finance-email?diagnostic=provider');
 expect(fetcher.mock.calls[1][1]).toMatchObject({method:'GET',headers:{Authorization:'Bearer synthetic-server-key',apikey:'synthetic-server-key'},redirect:'error'});
 expect(fetcher.mock.calls.every(([,options])=>!options.body&&options.method==='GET')).toBe(true);
});
it('does not connect without a token or with an invalid project',async()=>{expect((await diagnoseFinanceEmail({projectRef:'invalid',fetcher})).code).toBe('diagnostic_configuration_missing');expect(fetcher).not.toHaveBeenCalled();});
it.each([[new Response('private',{status:403}),'management_unavailable'],[Response.json({private:'secret'}),'management_response_invalid'],[Response.json([]),'management_admin_key_missing']])('fails closed for unavailable administrative access',async(response,code)=>{fetcher=vi.fn().mockResolvedValue(response);expect((await run()).code).toBe(code);expect(fetcher).toHaveBeenCalledOnce();});
it('does not reveal failures, malformed reports or extra values',async()=>{
 fetcher=vi.fn().mockRejectedValue(new Error('private'));expect(await run()).toEqual({code:'diagnostic_unavailable'});
 fetcher=vi.fn().mockResolvedValueOnce(Response.json([{name:'service_role',api_key:'synthetic'}])).mockResolvedValueOnce(new Response('private',{status:401}));expect(await run()).toEqual({code:'diagnostic_endpoint_unavailable',http_status:401});
 fetcher=vi.fn().mockResolvedValueOnce(Response.json([{name:'service_role',api_key:'synthetic'}])).mockResolvedValueOnce(Response.json({code:'private token'}));expect(await run()).toEqual({code:'diagnostic_response_invalid'});
});
