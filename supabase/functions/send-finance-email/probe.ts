// Read-only provider probe; called only after administrative authorization.
export async function probeEmailProvider(endpoint: string | undefined, sharedSecret: string | undefined, fetcher: typeof fetch = fetch) {
  const config = { url_configured: !!endpoint, shared_secret_configured: !!sharedSecret };
  if (!endpoint) return { ...config, code: 'provider_url_missing' };
  let url: URL;
  try { url = new URL(endpoint); } catch { return { ...config, code: 'provider_url_invalid' }; }
  if (url.protocol !== 'https:' || url.hostname !== 'script.google.com' || url.username || url.password || (url.port && url.port !== '443'))
    return { ...config, code: 'provider_url_unexpected' };
  if (!/^\/macros\/(?:u\/\d+\/)?s\/[\w-]+\/exec$/.test(url.pathname))
    return { ...config, code: url.pathname.endsWith('/dev') ? 'development_url_configured' : 'provider_url_unexpected' };
  if (url.search || url.hash) return { ...config, code: 'provider_url_has_parameters' };
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const response: Response = await fetcher(url.href, {
        method: 'GET', redirect: 'manual', credentials: 'omit',
        signal: AbortSignal.timeout(10000),
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location: string | null = response.headers.get('location');
        await response.body?.cancel();
        if (!location) return { ...config, code: 'provider_redirect_invalid' };
        const next: URL = new URL(location, url);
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
