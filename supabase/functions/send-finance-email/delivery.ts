import type { EmailPayload } from "./handler.ts";
import { probeEmailProvider } from './probe.ts';
type ClientOptions = {
  global: { headers: { Authorization: string } };
  auth: { persistSession: boolean; autoRefreshToken: boolean };
};
type Client = {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string } | null };
      error: unknown;
    }>;
  };
  from: (table: string) => {
    insert: (row: Record<string, unknown>) => PromiseLike<unknown>;
  };
};
export function createEmailDependencies(
  createClient: (url: string, key: string, options: ClientOptions) => Client,
  env: (key: string) => string | undefined,
  fetcher: typeof fetch = fetch,
) {
  return {
    diagnose: async (authorization: string) => {
      // The Management API verifies both the token and access to this project's
      // secret metadata. Never trust caller-provided JWT roles or user metadata.
      if (!/^Bearer sbp_[A-Za-z0-9_-]{20,200}$/.test(authorization)) return null;
      const project = new URL(env('SUPABASE_URL') || '').hostname.match(/^([a-z]{20})\.supabase\.co$/)?.[1];
      if (!project) return null;
      const access = await fetcher(`https://api.supabase.com/v1/projects/${project}/secrets`, {
        method:'GET',headers:{Authorization:authorization},redirect:'error',signal:AbortSignal.timeout(10000),
      });
      await access.body?.cancel();
      if (access.status===401 || access.status===403) return null;
      if (!access.ok) throw new Error('administrative_authorization_unavailable');
      const endpoint = env('GOOGLE_SCRIPT_URL');
      const report = await probeEmailProvider(endpoint,env('GOOGLE_SCRIPT_SECRET'),fetcher);
      // Administrative comparison only; never expose the configured URL.
      if (!endpoint) return report;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
      return { ...report, provider_url_sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') };
    },
    authenticate: async (authorization: string) => {
      const client = createClient(
        env("SUPABASE_URL") || "",
        env("SUPABASE_ANON_KEY") || "",
        {
          global: { headers: { Authorization: authorization } },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      );
      const { data, error } = await client.auth.getUser();
      return !error ? data.user?.id || null : null;
    },
    deliver: async (
      payload: EmailPayload,
      owner: string,
      authorization: string,
    ) => {
      const endpoint = env("GOOGLE_SCRIPT_URL");
      if (!endpoint || new URL(endpoint).protocol !== "https:") return false;
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          secret: env("GOOGLE_SCRIPT_SECRET") || "",
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        console.warn(JSON.stringify({event:'finance_email_delivery_failed',code:'provider_http_error',http_status:response.status}));
        return false;
      }
      const text = await response.text();
      let sent = true;
      try {
        sent = JSON.parse(text).status !== "error";
      } catch {
        sent = !text.includes('\"status\":\"error\"');
      }
      if (!sent) console.warn(JSON.stringify({event:'finance_email_delivery_failed',code:'provider_rejected'}));
      try {
        const client = createClient(
          env("SUPABASE_URL") || "",
          env("SUPABASE_ANON_KEY") || "",
          {
            global: { headers: { Authorization: authorization } },
            auth: { persistSession: false, autoRefreshToken: false },
          },
        );
        await client
          .from("email_logs")
          .insert({
            user_id: owner,
            recipient: payload.to,
            subject: payload.subject,
            status: sent ? "sent" : "failed",
          });
      } catch {
        /* The delivery result must not be changed by an unavailable audit log. */
      }
      return sent;
    },
  };
}
