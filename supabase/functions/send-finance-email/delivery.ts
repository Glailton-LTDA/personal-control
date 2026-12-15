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
      const key = env('SUPABASE_SERVICE_ROLE_KEY');
      if (!key || !authorization) return null;
      const digest = (value: string) => crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
      const [actual,expected] = await Promise.all([digest(authorization),digest(`Bearer ${key}`)]);
      const a = new Uint8Array(actual), b = new Uint8Array(expected);
      let different = 0;
      for (let i=0;i<a.length;i++) different |= a[i]^b[i];
      if (different) return null;
      return probeEmailProvider(env('GOOGLE_SCRIPT_URL'),env('GOOGLE_SCRIPT_SECRET'),fetcher);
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
