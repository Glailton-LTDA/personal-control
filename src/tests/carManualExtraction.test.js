// @vitest-environment node
import { beforeEach, it, expect, vi } from "vitest";
import { createManualExtractHandler } from "../../supabase/functions/car-manual-extract/handler.js";
import {
  validManualRequest,
  manualExtractionResult,
  boundedText,
  manualPrompt,
  MANUAL_MAX_BYTES,
} from "../../supabase/functions/car-manual-extract/validation.js";
const CAR = "20000000-0000-4000-8000-000000000001",
  DOC = "50000000-0000-4000-8000-000000000001",
  JOB = "60000000-0000-4000-8000-000000000001";
const input = {
  car_id: CAR,
  document_id: DOC,
  request_id: JOB,
  mode: "normal",
  language: "pt",
};
const result = {
  vehicle_match: true,
  vehicle_note: "Synthetic vehicle",
  items: [
    {
      description: "Replace oil",
      interval_km: 10000,
      interval_months: 12,
      source_page: 8,
      evidence: "Replace oil every 10000 km / 12 months",
    },
  ],
};
let rpc,
  download,
  fetchImpl,
  update,
  single,
  eq,
  admin,
  env,
  handler,
  auth,
  preparePdf,
  logFailure;
const request = (
  body = input,
  headers = { authorization: "Bearer synthetic-session" },
) =>
  new Request("https://example.test/extract", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
beforeEach(() => {
  auth = vi.fn().mockResolvedValue({
    data: { user: { id: "synthetic-user" } },
    error: null,
  });
  rpc = vi
    .fn()
    .mockResolvedValue({ data: { id: JOB, state: "processing" }, error: null });
  rpc.mockResolvedValueOnce({
    data: {
      id: JOB,
      state: "new",
      storage_path: `${CAR}/${DOC}.pdf`,
      size_bytes: 14,
      context: { language: "pt", model: "Synthetic" },
    },
    error: null,
  });
  download = vi
    .fn()
    .mockResolvedValue({ data: new Blob(["%PDF-synthetic"]), error: null });
  const q = {};
  update = vi.fn(() => q);
  eq = vi.fn(() => q);
  single = vi.fn().mockResolvedValue({ data: { id: JOB }, error: null });
  Object.assign(q, {
    update,
    eq,
    select: vi.fn(() => q),
    single,
    then: (yes, no) => Promise.resolve({ data: [] }).then(yes, no),
  });
  admin = vi.fn(() => ({ from: vi.fn(() => q) }));
  fetchImpl = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: { parts: [{ text: JSON.stringify(result) }] },
          },
        ],
      }),
    ),
  );
  const vars = {
    SUPABASE_URL: "https://example.test",
    SUPABASE_ANON_KEY: "synthetic-public",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-server-only",
    GEMINI_API_KEY: "synthetic-provider",
  };
  env = vi.fn((k) => vars[k]);
  preparePdf = vi.fn(async (bytes) => ({
    bytes,
    pages: Array.from({ length: 14 }, (_, i) => i + 1),
  }));
  logFailure = vi.fn();
  handler = createManualExtractHandler({
    createUserClient: () => ({
      auth: { getUser: auth },
      rpc,
      storage: { from: () => ({ download }) },
    }),
    createAdminClient: admin,
    env,
    preparePdf,
    logFailure,
    fetchImpl,
  });
});
it("extracts only an authorized stored PDF, rechecks access, validates results and persists only its own claimed job", async () => {
  const res = await handler(request());
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ result });
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(download).toHaveBeenCalledWith(`${CAR}/${DOC}.pdf`);
  const [url, options] = fetchImpl.mock.calls[0];
  expect(url).toContain("generativelanguage.googleapis.com");
  expect(url).not.toContain("synthetic-provider");
  const body = JSON.parse(options.body);
  expect(body.contents[0].parts[1].inlineData.mimeType).toBe("application/pdf");
  expect(options.headers["x-goog-api-key"]).toBe("synthetic-provider");
  expect(body.generationConfig.maxOutputTokens).toBe(8192);
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "completed", result }),
  );
  expect(eq).toHaveBeenCalledWith("user_id", "synthetic-user");
});
it("serves cached extraction without downloading or calling the provider", async () => {
  rpc
    .mockReset()
    .mockResolvedValue({ data: { state: "completed", result }, error: null });
  const res = await handler(request());
  expect(res.status).toBe(200);
  expect(download).not.toHaveBeenCalled();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(admin).not.toHaveBeenCalled();
  expect(preparePdf).not.toHaveBeenCalled();
});
it("does not start another provider request for a processing or failed claim", async () => {
  for (const state of ["processing", "failed"]) {
    rpc.mockReset().mockResolvedValue({ data: { state }, error: null });
    expect((await handler(request())).status).toBe(409);
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});
it("answers preflight, refuses other methods, missing tokens and invalid sessions before any claim", async () => {
  expect(
    (await handler(new Request("https://example.test", { method: "OPTIONS" })))
      .status,
  ).toBe(204);
  expect((await handler(new Request("https://example.test"))).status).toBe(405);
  expect((await handler(request(input, {}))).status).toBe(401);
  auth.mockResolvedValue({
    data: { user: null },
    error: { message: "private" },
  });
  expect((await handler(request())).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  expect(preparePdf).not.toHaveBeenCalled();
});
it("fails closed without server configuration, without spending a claim", async () => {
  env.mockImplementation(() => undefined);
  expect((await handler(request())).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
});
it("rejects malformed, oversized and unsupported input before any database claim", async () => {
  for (const body of [
    "{",
    "x".repeat(3000),
    { ...input, car_id: "wrong" },
    { ...input, mode: "racing" },
    { ...input, language: "xx" },
  ])
    expect((await handler(request(body))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it("handles authorization and budget failures without leaking server messages or starting the provider", async () => {
  for (const [error, status, code] of [
    [{ code: "42501", message: "secret-detail" }, 403, "not_authorized"],
    [{ message: "manual_import_limit" }, 429, "manual_import_limit"],
    [{ message: "secret-detail" }, 422, "manual_error"],
  ]) {
    rpc.mockReset().mockResolvedValue({ data: null, error });
    const res = await handler(request());
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ code });
  }
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(admin).not.toHaveBeenCalled();
});
it("rejects a changed file size, excessive files and non-PDF content before transmission", async () => {
  for (const file of [
    new Blob(["wrong"]),
    new Blob(["not-a-pdf-file"]),
    { size: MANUAL_MAX_BYTES + 1 },
  ]) {
    rpc.mockReset().mockResolvedValue({
      data: {
        id: JOB,
        state: "new",
        storage_path: "synthetic",
        size_bytes: file.size,
      },
      error: null,
    });
    download.mockResolvedValue({ data: file, error: null });
    expect((await handler(request())).status).toBe(422);
  }
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "failed" }),
  );
});
it("handles storage and provider failures, truncation, invalid JSON and malformed structured output safely", async () => {
  const replies = [
    new Response("private provider response", { status: 502 }),
    new Response("not-json"),
    new Response(
      JSON.stringify({
        candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }],
      }),
    ),
    new Response(
      JSON.stringify({
        candidates: [
          { finishReason: "STOP", content: { parts: [{ text: "not-json" }] } },
        ],
      }),
    ),
    new Response(
      JSON.stringify({
        candidates: [
          { finishReason: "STOP", content: { parts: [{ text: "{}" }] } },
        ],
      }),
    ),
    new Response("x".repeat(262145)),
  ];
  for (const [i, response] of replies.entries()) {
    rpc.mockReset().mockResolvedValue({
      data: {
        id: JOB,
        state: "new",
        storage_path: "p",
        size_bytes: 14,
        context: { language: "en" },
      },
      error: null,
    });
    fetchImpl.mockResolvedValueOnce(response);
    const res = await handler(request());
    expect(res.status).toBe(i === 0 ? 502 : 422);
    expect((await res.json()).code).toBe(
      i === 0 ? "manual_provider_error" : "manual_invalid_result",
    );
  }
  download.mockResolvedValue({
    data: null,
    error: { message: "storage secret" },
  });
  rpc
    .mockReset()
    .mockResolvedValue({ data: { id: JOB, state: "new" }, error: null });
  expect((await handler(request())).status).toBe(422);
});
it("refuses results when WRITE permission is revoked during extraction", async () => {
  rpc.mockResolvedValueOnce({
    data: null,
    error: { code: "42501", message: "revoked" },
  });
  const res = await handler(request());
  expect(res.status).toBe(403);
  expect(update.mock.calls.some(([p]) => p.state === "completed")).toBe(false);
});
it("handles an unsuccessful cache write and failing cleanup without disclosing raw errors", async () => {
  single.mockResolvedValueOnce({
    data: null,
    error: { message: "private database response" },
  });
  admin
    .mockImplementationOnce(() => ({
      from: () => ({
        update: () => {
          throw new Error("private persistence error");
        },
      }),
    }))
    .mockImplementationOnce(() => {
      throw new Error("private cleanup error");
    });
  const res = await handler(request());
  expect(res.status).toBe(422);
  expect(await res.json()).toEqual({ code: "manual_error" });
});
it("validates candidate types, boundaries, source evidence and duplicate names; never silently fabricates intervals", () => {
  expect(manualExtractionResult(result)).toEqual(result);
  expect(manualExtractionResult({ ...result, items: [] })).toMatchObject({
    items: [],
  });
  const item = result.items[0];
  for (const patch of [
    { description: "" },
    { description: "x".repeat(161) },
    { interval_km: 0 },
    { interval_km: 1000001 },
    { interval_months: 361 },
    { interval_months: "12" },
    { source_page: 0 },
    { source_page: 10001 },
    { evidence: "" },
    { evidence: "x".repeat(601) },
  ])
    expect(() =>
      manualExtractionResult({ ...result, items: [{ ...item, ...patch }] }),
    ).toThrow();
  for (const value of [
    null,
    {},
    { ...result, vehicle_match: "true" },
    { ...result, vehicle_note: "x".repeat(601) },
    { ...result, items: [item, { ...item, description: " replace oil " }] },
    { ...result, items: Array(61).fill(item) },
  ])
    expect(() => manualExtractionResult(value)).toThrow();
  expect(
    manualExtractionResult({
      ...result,
      items: [{ ...item, interval_km: null, interval_months: null }],
    }).items[0].interval_km,
  ).toBeNull();
  expect(validManualRequest(input)).toBeTruthy();
  expect(validManualRequest(null)).toBeFalsy();
  expect(validManualRequest({ ...input, document_id: null })).toBeFalsy();
  expect(
    manualPrompt({ language: "es", engine: "synthetic" }, "severe"),
  ).toContain("severe");
});
it("bounds streamed UTF-8 bodies independently from content-length headers", async () => {
  await expect(boundedText(null, 10)).rejects.toThrow();
  await expect(
    boundedText(new Response("ó".repeat(6)).body, 10),
  ).rejects.toThrow();
  expect(await boundedText(new Response("Olá").body, 5)).toBe("Olá");
});

it("accepts long explicit intervals without clamping and translates excerpt pages before saving", async () => {
  const proposed = {
    ...result,
    items: [
      {
        ...result.items[0],
        interval_km: 240000,
        interval_months: 180,
        source_page: 4,
      },
    ],
  };
  preparePdf.mockResolvedValue({
    bytes: new Uint8Array([37, 80, 68, 70, 45]),
    pages: [1, 2, 3, 217],
  });
  fetchImpl.mockResolvedValue(
    new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [
                { thought: true, text: "ignore reasoning" },
                { text: JSON.stringify(proposed) },
              ],
            },
          },
        ],
      }),
    ),
  );
  const res = await handler(request());
  expect(res.status).toBe(200);
  const expected = {
    ...proposed,
    items: [{ ...proposed.items[0], source_page: 217 }],
  };
  expect(await res.json()).toEqual({ result: expected });
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ result: expected }),
  );
  expect(preparePdf).toHaveBeenCalledOnce();
  expect(download).toHaveBeenCalledOnce();
  expect(fetchImpl).toHaveBeenCalledOnce();
  const payload = JSON.parse(fetchImpl.mock.calls[0][1].body);
  expect(payload.contents[0].parts[1].inlineData.data).toBe("JVBERi0=");
  expect(
    manualExtractionResult({
      ...proposed,
      items: [{ ...proposed.items[0], interval_months: 360 }],
    }).items[0].interval_months,
  ).toBe(360);
});
it("reports a provider timeout distinctly, records only safe stage/code diagnostics and never retries automatically", async () => {
  fetchImpl.mockRejectedValue(
    new DOMException("private details", "TimeoutError"),
  );
  const res = await handler(request());
  expect(res.status).toBe(504);
  expect(await res.json()).toEqual({ code: "manual_timeout" });
  expect(logFailure).toHaveBeenCalledWith({
    stage: "provider",
    code: "manual_timeout",
  });
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "failed" }),
  );
});
it("rejects an unreadable PDF before AI transmission, with a controlled error and no retry", async () => {
  preparePdf.mockRejectedValue(new Error("manual_file_invalid"));
  const res = await handler(request());
  expect(res.status).toBe(422);
  expect(await res.json()).toEqual({ code: "manual_file_invalid" });
  expect(fetchImpl).not.toHaveBeenCalled();
});
it("does not persist an otherwise valid candidate whose page lies outside the supplied excerpt", async () => {
  preparePdf.mockResolvedValue({ bytes: new Uint8Array(), pages: [1] });
  const res = await handler(request());
  expect(res.status).toBe(422);
  expect(await res.json()).toEqual({ code: "manual_invalid_result" });
  expect(rpc).toHaveBeenCalledOnce();
  expect(update.mock.calls.some(([p]) => p.state === "completed")).toBe(false);
});
it("does not call the provider if the request is cancelled during PDF preparation", async () => {
  const controller = new AbortController();
  preparePdf.mockImplementation(async () => {
    controller.abort();
    return { bytes: new Uint8Array(), pages: [1] };
  });
  const req = new Request(request(), { signal: controller.signal });
  const res = await handler(req);
  expect(await res.json()).toEqual({ code: "manual_cancelled" });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it("keeps a timeout during response streaming distinct from an invalid JSON response", async () => {
  const deadline = new AbortController();
  const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  try {
    fetchImpl.mockResolvedValue(
      new Response(
        new ReadableStream({
          pull() {
            deadline.abort(new DOMException("expired", "TimeoutError"));
            throw new Error("private network detail");
          },
        }),
      ),
    );
    const res = await handler(request());
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ code: "manual_timeout" });
    expect(logFailure).toHaveBeenCalledWith({
      stage: "result",
      code: "manual_timeout",
    });
  } finally {
    spy.mockRestore();
  }
});
