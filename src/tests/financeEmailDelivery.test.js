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
