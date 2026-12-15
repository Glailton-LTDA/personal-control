import { pathToFileURL } from 'node:url';

// Administrative GET only. Values stay in runner memory and are never emitted.
export async function diagnoseFinanceEmail({ token, projectRef, fetcher = fetch }) {
  if (!token || !/^[a-z]{20}$/.test(projectRef || '')) return {code:'diagnostic_configuration_missing'};
  try {
    const response=await fetcher(`https://${projectRef}.supabase.co/functions/v1/send-finance-email?diagnostic=provider`,{
      method:'GET',headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(60000),
    });
    if(!response.ok) return {code:'diagnostic_endpoint_unavailable',http_status:response.status};
    const report=await response.json();
    if(!report||typeof report.code!=='string'||!/^(provider_[a-z_]{1,50}|google_signin_required)$/.test(report.code)) return {code:'diagnostic_response_invalid'};
    return {code:report.code,url_configured:report.url_configured===true,shared_secret_configured:report.shared_secret_configured===true,
      ...(typeof report.provider_url_sha256==='string'&&/^[a-f0-9]{64}$/.test(report.provider_url_sha256)?{provider_url_sha256:report.provider_url_sha256}:{}),
      ...(Number.isInteger(report.http_status)&&report.http_status>=100&&report.http_status<=599?{http_status:report.http_status}:{}),
      ...(Number.isInteger(report.redirects)&&report.redirects>=0&&report.redirects<=3?{redirects:report.redirects}:{}),
    };
  }catch{return {code:'diagnostic_unavailable'};}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await diagnoseFinanceEmail({token:process.env.SUPABASE_ACCESS_TOKEN,projectRef:process.env.SUPABASE_PROJECT_REF});
 console.log(JSON.stringify(result));
 if(!result.code.startsWith('provider_')&&result.code!=='google_signin_required') process.exitCode=1;
}
