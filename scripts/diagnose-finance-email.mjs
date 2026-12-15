import { pathToFileURL } from 'node:url';

// Administrative, read-only probe. Never prints URLs, secret values or bodies,
// and never POSTs to the mail provider or invokes send-finance-email.
export async function diagnoseFinanceEmail({ token, projectRef, fetcher = fetch }) {
  if (!token || !/^[a-z]{20}$/.test(projectRef || ''))
    return { code: 'diagnostic_configuration_missing' };
  let secrets;
  try {
    const response = await fetcher(`https://api.supabase.com/v1/projects/${projectRef}/secrets`, {
      method: 'GET', headers: { Authorization: `Bearer ${token}` },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return { code: 'management_unavailable', http_status: response.status };
    secrets = await response.json();
    if (!Array.isArray(secrets)) return { code: 'management_response_invalid' };
  } catch {
    return { code: 'management_unavailable' };
  }
  const endpoint = secrets.find(row => row.name === 'GOOGLE_SCRIPT_URL')?.value;
  const sharedSecret = secrets.find(row => row.name === 'GOOGLE_SCRIPT_SECRET')?.value;
  const config = { url_configured: !!endpoint, shared_secret_configured: !!sharedSecret };
  if (!endpoint) return { ...config, code: 'provider_url_missing' };
  let url;
  try { url = new URL(endpoint); } catch { return { ...config, code: 'provider_url_invalid' }; }
  if (url.protocol !== 'https:' || url.hostname !== 'script.google.com' || url.username || url.password || (url.port && url.port !== '443'))
    return { ...config, code: 'provider_url_unexpected' };
  if (!/^\/macros\/(?:u\/\d+\/)?s\/[\w-]+\/exec$/.test(url.pathname))
    return { ...config, code: url.pathname.endsWith('/dev') ? 'development_url_configured' : 'provider_url_unexpected' };
  if (url.search || url.hash) return { ...config, code: 'provider_url_has_parameters' };
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const response = await fetcher(url.href, {
        method: 'GET', redirect: 'manual', credentials: 'omit',
        signal: AbortSignal.timeout(10000),
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) return { ...config, code: 'provider_redirect_invalid' };
        const next = new URL(location, url);
        if (next.hostname === 'accounts.google.com') return { ...config, code: 'google_signin_required' };
        if (next.protocol !== 'https:' || !['script.google.com', 'script.googleusercontent.com'].includes(next.hostname) || next.username || next.password || (next.port && next.port !== '443'))
          return { ...config, code: 'provider_redirect_unexpected' };
        url = next;
        continue;
      }
      // Inspect at most 64 KiB in memory, then discard. Never emit raw HTML.
      let body = '';
      const reader = response.body?.getReader();
      if (reader) {
        try {
          let size = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const remaining = 65536 - size;
            body += new TextDecoder().decode(value.subarray(0, remaining));
            size += Math.min(value.byteLength, remaining);
            if (size >= 65536) { await reader.cancel(); break; }
          }
        } finally { reader.releaseLock(); }
      }
      let code = response.ok ? 'provider_reachable_no_delivery_test' : 'provider_http_error';
      if (/script function not found[^<]*doGet|function[^<]*doGet[^<]*not found/i.test(body)) code = 'provider_reachable_without_get_handler';
      else if (/quota|too many times|exceeded.{0,30}limit|cota excedida/i.test(body)) code = 'provider_quota_exceeded';
      else if (/you need permission|access denied|authorization required|you do not have permission/i.test(body)) code = 'provider_permission_required';
      else if (response.status === 404) code = 'provider_not_found';
      else if (response.status === 403) code = 'provider_forbidden';
      else if (response.status === 429) code = 'provider_rate_limited';
      return { ...config, code, http_status: response.status, redirects };
    }
    return { ...config, code: 'provider_redirect_limit' };
  } catch {
    return { ...config, code: 'provider_probe_failed' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await diagnoseFinanceEmail({ token: process.env.SUPABASE_ACCESS_TOKEN, projectRef: process.env.SUPABASE_PROJECT_REF });
  console.log(JSON.stringify(result));
  if (result.code.startsWith('management_') || result.code === 'diagnostic_configuration_missing') process.exitCode = 1;
}
