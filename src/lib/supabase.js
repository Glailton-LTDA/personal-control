import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

/** Resolve private attachments only after Storage authorizes the current session. */
export const getSignedUrl = async (bucket, pathOrUrl, expiresIn = 3600) => {
  if (!pathOrUrl || typeof pathOrUrl !== 'string') return null;
  let path = pathOrUrl;
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) {
      const url = new URL(path);
      if (url.origin !== new URL(supabaseUrl).origin) return null;
      const prefix = `/storage/v1/object/`;
      const match = url.pathname.slice(prefix.length).match(/^(public|authenticated|sign)\/([^/]+)\/(.+)$/);
      if (!url.pathname.startsWith(prefix) || !match || match[2] !== bucket) return null;
      path = decodeURIComponent(match[3]);
    }
    if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '.')) return null;
    const before = await supabase.auth.getSession();
    const owner = before.data?.session?.user?.id;
    if (before.error || !owner) return null;
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresIn);
    if (error || !data?.signedUrl) return null;
    const after = await supabase.auth.getSession();
    if (after.error || after.data?.session?.user?.id !== owner) return null;
    return data.signedUrl;
  } catch {
    // Fail closed: never reopen an expired URL or expose provider errors/paths in logs.
    return null;
  }
};
