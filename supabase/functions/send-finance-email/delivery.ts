import type { EmailPayload } from "./handler.ts";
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
      if (!response.ok) return false;
      const text = await response.text();
      let sent = true;
      try {
        sent = JSON.parse(text).status !== "error";
      } catch {
        sent = !text.includes('\"status\":\"error\"');
      }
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
