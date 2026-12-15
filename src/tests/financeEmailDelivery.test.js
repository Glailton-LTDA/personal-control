// @vitest-environment node
import { beforeEach, it, expect, vi } from "vitest";
import { createEmailDependencies } from "../../supabase/functions/send-finance-email/delivery.ts";
let client, fetcher, insert, env;
const payload = {
  to: "synthetic@example.test",
  subject: "Subject",
  html: "<p>Synthetic</p>",
};
beforeEach(() => {
  insert = vi.fn().mockResolvedValue({});
  client = vi.fn(() => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "owner" } }, error: null }),
    },
    from: () => ({ insert }),
  }));
  fetcher = vi.fn().mockResolvedValue(new Response('{"status":"success"}'));
  env = (name) =>
    ({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_ANON_KEY: "public-placeholder",
      GOOGLE_SCRIPT_URL: "https://example.test/script",
      GOOGLE_SCRIPT_SECRET: "synthetic-provider-secret",
    })[name];
});
it('requires the exact administrative server credential before any provider probe',async()=>{
 const configured=name=>name==='SUPABASE_SERVICE_ROLE_KEY'?'synthetic-server-key':env(name);
 const deps=createEmailDependencies(client,configured,fetcher);
 for(const auth of ['', 'Bearer synthetic-user','Bearer synthetic-server-key-extra']) expect(await deps.diagnose(auth)).toBeNull();
 expect(fetcher).not.toHaveBeenCalled();expect(client).not.toHaveBeenCalled();
 expect(await createEmailDependencies(client,env,fetcher).diagnose('Bearer synthetic-server-key')).toBeNull();
 expect(await deps.diagnose('Bearer synthetic-server-key')).toMatchObject({code:'provider_url_unexpected'});
 expect(fetcher).not.toHaveBeenCalled();
});
it('allows an administrative read-only probe without calling authentication, sending or logging an email',async()=>{
 const configured=name=>name==='SUPABASE_SERVICE_ROLE_KEY'?'synthetic-server-key':name==='GOOGLE_SCRIPT_URL'?'https://script.google.com/macros/s/synthetic/exec':env(name);
 fetcher.mockResolvedValueOnce(new Response('Script function not found: doGet',{status:404}));
 const result=await createEmailDependencies(client,configured,fetcher).diagnose('Bearer synthetic-server-key');
 expect(result).toMatchObject({code:'provider_reachable_without_get_handler',http_status:404});
 expect(fetcher).toHaveBeenCalledWith('https://script.google.com/macros/s/synthetic/exec',expect.objectContaining({method:'GET',credentials:'omit'}));
 expect(fetcher.mock.calls[0][1]).not.toHaveProperty('body');expect(fetcher.mock.calls[0][1]).not.toHaveProperty('headers');expect(client).not.toHaveBeenCalled();expect(insert).not.toHaveBeenCalled();
});
it('keeps provider failure diagnostics free of payloads, recipients and credentials',async()=>{
 const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
 try {
  fetcher.mockResolvedValueOnce(new Response('private provider body',{status:403}));
  expect(await createEmailDependencies(client,env,fetcher).deliver(payload,'owner','Bearer synthetic')).toBe(false);
  expect(warn).toHaveBeenCalledWith(JSON.stringify({event:'finance_email_delivery_failed',code:'provider_http_error',http_status:403}));
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/synthetic@|synthetic-provider-secret|private provider body|Bearer/);
 }finally{warn.mockRestore();}
});
it("validates the session with Supabase before allowing delivery", async () => {
  const deps = createEmailDependencies(client, env, fetcher);
  expect(await deps.authenticate("Bearer synthetic")).toBe("owner");
  expect(client.mock.calls[0][2].global.headers.Authorization).toBe(
    "Bearer synthetic",
  );
  expect(fetcher).not.toHaveBeenCalled();
  client.mockReturnValueOnce({
    auth: {
      getUser: async () => ({ data: { user: null }, error: Error("denied") }),
    },
  });
  expect(await deps.authenticate("Bearer invalid")).toBeNull();
});
it("preserves the provider secret contract without forwarding the bearer token", async () => {
  expect(
    await createEmailDependencies(client, env, fetcher).deliver(
      payload,
      "owner",
      "Bearer synthetic",
    ),
  ).toBe(true);
  const [endpoint, options] = fetcher.mock.calls[0];
  expect(endpoint).toBe("https://example.test/script");
  expect(options.body).not.toContain("Bearer");
  expect(JSON.parse(options.body)).toEqual({
    ...payload,
    secret: "synthetic-provider-secret",
  });
  expect(insert).toHaveBeenCalledWith({
    user_id: "owner",
    recipient: payload.to,
    subject: payload.subject,
    status: "sent",
  });
});
it.each([
  ['{"status":"error"}', 200, false],
  ["unavailable", 503, false],
  ["ok", 200, true],
])(
  "handles provider replies without returning their bodies",
  async (body, status, expected) => {
    fetcher.mockResolvedValue(new Response(body, { status }));
    expect(
      await createEmailDependencies(client, env, fetcher).deliver(
        payload,
        "owner",
        "Bearer synthetic",
      ),
    ).toBe(expected);
  },
);
it("rejects an absent/insecure endpoint and preserves sent status if audit logging fails", async () => {
  expect(
    await createEmailDependencies(client, () => undefined, fetcher).deliver(
      payload,
      "owner",
      "Bearer synthetic",
    ),
  ).toBe(false);
  expect(
    await createEmailDependencies(
      client,
      (name) =>
        name === "GOOGLE_SCRIPT_URL" ? "http://example.test" : env(name),
      fetcher,
    ).deliver(payload, "owner", "Bearer synthetic"),
  ).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
  insert.mockRejectedValue(Error("unavailable"));
  expect(
    await createEmailDependencies(client, env, fetcher).deliver(
      payload,
      "owner",
      "Bearer synthetic",
    ),
  ).toBe(true);
});
