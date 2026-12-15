// @vitest-environment node
import { it, expect, vi } from "vitest";
import { createEmailHandler } from "../../supabase/functions/send-finance-email/handler.ts";
const body = {
  to: "synthetic@example.test",
  subject: "Test",
  data: {
    description: "Synthetic",
    amount: 10,
    payment_date: "2026-12-01",
    category: "Test",
    status: "PAGO",
    type: "DESPESA",
  },
};
const request = (payload = body, auth = "Bearer synthetic") =>
  new Request("https://example.test", {
    method: "POST",
    headers: auth ? { Authorization: auth } : {},
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
it('keeps administrative diagnostics separate from user delivery and disables response caching',async()=>{
 const diagnose=vi.fn().mockResolvedValue(null),authenticate=vi.fn(),deliver=vi.fn();
 const handler=createEmailHandler({diagnose,authenticate,deliver});
 const get=()=>new Request('https://example.test?diagnostic=provider',{headers:{Authorization:'Bearer synthetic'}});
 expect((await handler(get())).status).toBe(401);expect(authenticate).not.toHaveBeenCalled();expect(deliver).not.toHaveBeenCalled();
 diagnose.mockResolvedValueOnce({code:'provider_permission_required',http_status:403});
 const response=await handler(get());expect(response.status).toBe(200);expect(response.headers.get('Cache-Control')).toBe('no-store');expect(await response.json()).toEqual({code:'provider_permission_required',http_status:403});
 diagnose.mockRejectedValueOnce(new Error('private'));expect(await (await handler(get())).json()).toEqual({error:'service_unavailable'});
});
it("rejects absent or invalid identity without invoking the email provider", async () => {
  const authenticate = vi.fn().mockResolvedValue(null),
    deliver = vi.fn();
  const run = createEmailHandler({ authenticate, deliver });
  expect((await run(request(body, ""))).status).toBe(401);
  expect(authenticate).not.toHaveBeenCalled();
  expect((await run(request())).status).toBe(401);
  expect(deliver).not.toHaveBeenCalled();
});
it("sends only the whitelisted payload for a validated identity", async () => {
  const deliver = vi.fn().mockResolvedValue(true);
  const run = createEmailHandler({
    authenticate: async () => "owner",
    deliver,
  });
  const response = await run(request({
    ...body, endpoint: 'https://evil.test', bcc: 'copy@example.test', secret: 'not forwarded',
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'success' });
  expect(deliver).toHaveBeenCalledWith(
    expect.objectContaining({
      to: body.to,
      subject: body.subject,
      html: expect.stringContaining("Synthetic"),
      bcc: "copy@example.test",
    }),
    "owner",
    "Bearer synthetic",
  );
  expect(deliver.mock.calls[0][0]).not.toHaveProperty("endpoint");
});
it.each([
  { ...body, to: "a@example.test,b@example.test" },
  { ...body, bcc: "bad" },
  { ...body, subject: "" },
  "not json",
])("rejects malformed input", async (payload) => {
  const deliver = vi.fn();
  const r = await createEmailHandler({
    authenticate: async () => "owner",
    deliver,
  })(request(payload));
  expect(r.status).toBe(400);
  expect(deliver).not.toHaveBeenCalled();
});
it("bounds request size and rejects unsupported methods", async () => {
  const deliver = vi.fn(),
    run = createEmailHandler({ authenticate: async () => "owner", deliver });
  expect((await run(request("x".repeat(65537)))).status).toBe(413);
  expect(
    (await run(new Request("https://example.test", { method: "GET" }))).status,
  ).toBe(405);
  expect(
    (await run(new Request("https://example.test", { method: "OPTIONS" })))
      .status,
  ).toBe(200);
  expect(deliver).not.toHaveBeenCalled();
});
it("does not expose provider errors, response bodies or recipients", async () => {
  const run = createEmailHandler({
    authenticate: async () => "owner",
    deliver: async () => {
      throw Error("private response");
    },
  });
  const r = await run(request());
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain("private");
  const failed = await createEmailHandler({
    authenticate: async () => "owner",
    deliver: async () => false,
  })(request());
  expect(failed.status).toBe(502);
});

it.each([
  ["en", "Transaction Confirmation"],
  ["es", "Confirmación de transacción"],
  ["pt-BR", "Confirmação de Transação"],
])(
  "renders localized receipts with escaped untrusted text (%s)",
  async (language, label) => {
    const deliver = vi.fn().mockResolvedValue(true);
    await createEmailHandler({ authenticate: async () => "owner", deliver })(
      request({
        ...body,
        language,
        data: { ...body.data, description: "<script>bad</script>" },
      }),
    );
    const html = deliver.mock.calls[0][0].html;
    expect(html).toContain(label);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  },
);
it.each([
  { ...body, data: null },
  { ...body, data: { ...body.data, amount: "10" } },
  { ...body, data: { ...body.data, payment_date: "invalid" } },
  { ...body, data: { ...body.data, category: 42 } },
  { ...body, data: { ...body.data, description: "x".repeat(2001) } },
  { ...body, subject: "x".repeat(501) },
])("rejects invalid receipt data before delivery", async (payload) => {
  const deliver = vi.fn();
  expect(
    (
      await createEmailHandler({ authenticate: async () => "owner", deliver })(
        request(payload),
      )
    ).status,
  ).toBe(400);
  expect(deliver).not.toHaveBeenCalled();
});
it("rejects an empty request body and malformed authorization without delivery", async () => {
  const deliver = vi.fn();
  const run = createEmailHandler({
    authenticate: async () => "owner",
    deliver,
  });
  expect(
    (
      await run(
        new Request("https://example.test", {
          method: "POST",
          headers: { Authorization: "Bearer synthetic" },
        }),
      )
    ).status,
  ).toBe(400);
  expect((await run(request(body, "not-bearer"))).status).toBe(401);
  expect(deliver).not.toHaveBeenCalled();
});
it("renders pending income and optional fields without accepting caller HTML", async () => {
  const deliver = vi.fn().mockResolvedValue(true);
  await createEmailHandler({ authenticate: async () => "owner", deliver })(
    request({
      ...body,
      data: {
        ...body.data,
        status: "PENDENTE",
        type: "RECEITA",
        category: null,
      },
      html: "<script>bad</script>",
    }),
  );
  expect(deliver.mock.calls[0][0].html).toContain("Pendente");
  expect(deliver.mock.calls[0][0].html).not.toContain("<script>");
});
