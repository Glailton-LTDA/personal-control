import { beforeEach, it, expect, vi } from "vitest";
import * as api from "./carData";
const state = vi.hoisted(() => ({
  owner: "owner",
  result: { data: [], error: null },
  calls: [],
  results: [],
  upload: vi.fn(),
  remove: vi.fn(),
  sign: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("./offline/owner", () => ({
  offlineIdentity: async () => state.owner,
}));
vi.mock("./supabase", () => ({
  supabase: {
    rpc: (...a) => state.rpc(...a),
    from: (table) => {
      const q = {};
      for (const method of [
        "select",
        "eq",
        "order",
        "range",
        "limit",
        "or",
        "contains",
        "not",
        "ilike",
        "upsert",
        "insert",
        "update",
        "delete",
        "single",
        "abortSignal",
      ])
        q[method] = (...args) => {
          state.calls.push([table, method, ...args]);
          return q;
        };
      q.then = (yes, no) =>
        Promise.resolve(
          state.results.length ? state.results.shift() : state.result,
        ).then(yes, no);
      return q;
    },
    storage: {
      from: () => ({
        upload: (...a) => state.upload(...a),
        remove: (...a) => state.remove(...a),
        createSignedUrl: (...a) => state.sign(...a),
      }),
    },
  },
}));
const form = {
  kind: "service",
  date: "2026-12-15",
  km: 1,
  amount: "10.05",
  notes: "",
  workshop: "",
  description: "Synthetic",
};
const items = [{ description: "Synthetic", selected: true }];
const file = () =>
  new File(["%PDF-1.7 synthetic"], "synthetic.pdf", {
    type: "application/pdf",
  });
beforeEach(() => {
  state.owner = "owner";
  state.result = { data: [], error: null };
  state.results = [];
  state.calls = [];
  state.rpc.mockReset().mockResolvedValue({ data: "saved", error: null });
  state.upload.mockReset().mockResolvedValue({ data: {}, error: null });
  state.remove.mockReset().mockResolvedValue({ data: [], error: null });
  state.sign.mockReset().mockResolvedValue({
    data: { signedUrl: "https://example.test/signed" },
    error: null,
  });
});
it("requires authentication before all reads, writes and storage requests", async () => {
  for (const work of [
    () => api.loadCarOverview(null, "car"),
    () => api.saveCarPlan(null, "car", []),
    () => api.recordCarService(null, "car", "id", form, items),
    () => api.listCarServices(null, "car"),
    () => api.listCarDocuments(null, "car"),
    () => api.saveCarManualLink(null, "car", {}),
    () => api.uploadCarDocument(null, "car", file()),
    () => api.carDocumentUrl(null, {}),
    () => api.loadCarNotifications(null, "2026-12-15"),
    () => api.listCarPreviousNotes(null, "car", {}),
  ])
    await expect(work()).rejects.toThrow("auth_required");
  expect(state.calls).toEqual([]);
  expect(state.rpc).not.toHaveBeenCalled();
  expect(state.upload).not.toHaveBeenCalled();
});
it("uses the aggregate and atomic RPCs with validated payloads and stable operation IDs", async () => {
  expect(await api.loadCarOverview("owner", "car")).toBe("saved");
  expect(state.rpc).toHaveBeenLastCalledWith("car_maintenance_overview", {
    p_car_id: "car",
  });
  await expect(api.loadCarOverview("owner", null)).rejects.toThrow();
  expect(
    await api.recordCarService("owner", "car", "operation", form, items),
  ).toBe("saved");
  expect(state.rpc).toHaveBeenLastCalledWith(
    "car_record_service",
    expect.objectContaining({
      p_car_id: "car",
      p_request_id: "operation",
      p_payload: expect.objectContaining({
        amount: "10.05",
        items: [expect.objectContaining({ description: "Synthetic" })],
      }),
    }),
  );
  state.rpc.mockResolvedValue({ error: { message: "private" } });
  await expect(api.loadCarOverview("owner", "car")).rejects.toThrow(
    "carCare.error",
  );
});
it("persists the plan with a fixed parent and rejects invalid data before connecting", async () => {
  await api.saveCarPlan("owner", "car", [
    {
      id: "plan",
      car_id: "forged",
      description: "Oil",
      interval_km: 10,
      reference_km: "",
    },
  ]);
  expect(state.calls).toContainEqual([
    "car_plan_items",
    "upsert",
    [expect.objectContaining({ car_id: "car" })],
    { onConflict: "id" },
  ]);
  state.calls = [];
  await expect(api.saveCarPlan("owner", "car", [])).rejects.toThrow(
    "plan_limit",
  );
  expect(state.calls).toEqual([]);
});
it("bounds and orders histories, document metadata and notification lookups without select-star", async () => {
  state.result = {
    data: Array.from({ length: 21 }, (_, id) => ({ id })),
    error: null,
  };
  expect(await api.listCarServices("owner", "car", 2)).toMatchObject({
    rows: expect.any(Array),
    hasMore: true,
  });
  expect(state.calls).toContainEqual(["car_services", "range", 40, 60]);
  await api.listCarDocuments("owner", "car");
  expect(state.calls).toContainEqual(["car_documents", "eq", "kind", "manual"]);
  await api.listCarDocuments("owner", "car", "service");
  expect(state.calls).toContainEqual([
    "car_documents",
    "eq",
    "service_id",
    "service",
  ]);
  await api.loadCarNotifications("owner", "2026-12-15");
  expect(state.calls).toContainEqual([
    "car_plan_status",
    "or",
    "next_date.lte.2026-12-29,km_remaining.lte.500",
  ]);
  expect(state.calls).toContainEqual([
    "car_plan_status",
    "eq",
    "user_id",
    "owner",
  ]);
  expect(state.calls).toContainEqual([
    "car_plan_status",
    "eq",
    "is_hidden",
    false,
  ]);
  expect(state.calls.some((c) => c[1] === "select" && c[2].includes("*"))).toBe(
    false,
  );
  state.result = { data: null, error: null };
  expect(await api.listCarServices("owner", "car")).toEqual({
    rows: [],
    hasMore: false,
  });
  expect(await api.listCarDocuments("owner", "car")).toEqual({
    rows: [],
    hasMore: false,
  });
  expect(await api.loadCarNotifications("owner", "2026-12-15")).toEqual([]);
});
it("accepts owner-scoped HTTPS links and model metadata, with controlled errors", async () => {
  state.result = { data: [{ id: "car" }], error: null };
  await api.saveCarManualLink("owner", "car", {
    manual_url: "https://example.test/manual.pdf",
    manufacturer: "Synthetic",
    model: "Model",
    model_year: "2022",
    engine: "1.0",
  });
  expect(state.calls).toContainEqual(["cars", "eq", "user_id", "owner"]);
  await expect(
    api.saveCarManualLink("owner", "car", {
      manual_url: "http://example.test",
    }),
  ).rejects.toThrow("invalid_url");
  await expect(
    api.saveCarManualLink("owner", "car", { model_year: 2300 }),
  ).rejects.toThrow("invalid_number");
  state.result = { data: [], error: null };
  await expect(api.saveCarManualLink("owner", "car", {})).rejects.toThrow(
    "carCare.error",
  );
});
it("checks content signatures, MIME, size and manual PDF requirements before uploading", async () => {
  expect(await api.validateCarFile(file(), "manual")).toBe("pdf");
  const good = [
    ["image/jpeg", new Uint8Array([255, 216, 255])],
    ["image/png", new Uint8Array([137, 80, 78, 71])],
    ["image/webp", "RIFFxxxxWEBP"],
  ];
  for (const [type, content] of good)
    expect(
      await api.validateCarFile(new File([content], "file", { type })),
    ).toBeTruthy();
  for (const f of [
    new File(["html"], "wrong.pdf", { type: "application/pdf" }),
    new File(["x"], "bad.svg", { type: "image/svg+xml" }),
    new File([], "empty.pdf", { type: "application/pdf" }),
  ])
    await expect(api.validateCarFile(f)).rejects.toThrow("file_invalid");
  await expect(api.validateCarFile({ size: 10485761 })).rejects.toThrow(
    "file_large",
  );
  await expect(api.validateCarFile(null)).rejects.toThrow("file_large");
  await expect(
    api.validateCarFile(
      new File([good[0][1]], "image.jpg", { type: "image/jpeg" }),
      "manual",
    ),
  ).rejects.toThrow("file_invalid");
});
it("reserves private metadata, uploads without overwriting and only marks ready after success", async () => {
  state.results = [
    { data: [], error: null },
    { data: { id: "doc" }, error: null },
  ];
  await api.uploadCarDocument("owner", "car", file(), { serviceId: "service" });
  const inserted = state.calls.find((c) => c[1] === "insert")[2];
  expect(inserted).toMatchObject({
    car_id: "car",
    service_id: "service",
    kind: "receipt",
    size_bytes: 18,
  });
  expect(inserted.storage_path).toMatch(/^car\/.+\.pdf$/);
  expect(state.upload).toHaveBeenCalledWith(
    inserted.storage_path,
    expect.any(File),
    { contentType: "application/pdf", upsert: false },
  );
  expect(state.calls).toContainEqual([
    "car_documents",
    "update",
    { ready: true },
  ]);
});
it.each([false, true])(
  "cleans up failed uploads without orphaning private objects: cleanup failure=%s",
  async (cleanupFailed) => {
    state.upload.mockResolvedValue({ error: { message: "private" } });
    state.remove.mockResolvedValue({ error: cleanupFailed ? {} : null });
    await expect(api.uploadCarDocument("owner", "car", file())).rejects.toThrow(
      "attachment_retry",
    );
    expect(state.calls.some((c) => c[1] === "delete")).toBe(!cleanupFailed);
  },
);
it("uses short-lived download URLs and rejects malformed server responses", async () => {
  expect(
    await api.carDocumentUrl("owner", {
      storage_path: "path",
      file_name: "name.pdf",
    }),
  ).toBe("https://example.test/signed");
  expect(state.sign).toHaveBeenCalledWith("path", 60, { download: "name.pdf" });
  state.sign.mockResolvedValue({ data: { signedUrl: null }, error: null });
  await expect(api.carDocumentUrl("owner", {})).rejects.toThrow();
});
it("merges earlier per-item comments and legacy notes using bounded parent-filtered reads", async () => {
  state.results = [
    {
      data: [
        {
          id: "one",
          service_date: "2026-01-01",
          km_at_service: 1,
          service_items: [
            { plan_id: "plan", description: "Oil", notes: "New note" },
            { plan_id: "other", notes: "Wrong item" },
          ],
        },
      ],
      error: null,
    },
    {
      data: [
        {
          id: "old",
          service_date: "2025-01-01",
          km_milestone: 0,
          notes: "Old note",
        },
      ],
      error: null,
    },
  ];
  expect(
    await api.listCarPreviousNotes("owner", "car", {
      plan_id: "plan",
      description: "Oil",
    }),
  ).toEqual([
    expect.objectContaining({ notes: "New note" }),
    expect.objectContaining({ notes: "Old note" }),
  ]);
  state.results = [
    {
      data: [
        {
          id: "one",
          service_items: [
            { description: "Oil", notes: "Text" },
            { description: "Other", notes: "No" },
          ],
        },
      ],
    },
    { data: [] },
  ];
  expect(
    await api.listCarPreviousNotes("owner", "car", { description: "Oil" }),
  ).toHaveLength(1);
  state.result = { data: null, error: { message: "secret" } };
  await expect(
    api.listCarPreviousNotes("owner", "car", { description: "Oil" }),
  ).rejects.toThrow("carCare.error");
});
it("reports concurrency and plan-limit errors without exposing raw backend messages", async () => {
  state.rpc.mockResolvedValueOnce({ error: { message: "revision_payload_limit" } });
  await expect(
    api.recordCarService("owner", "car", "operation", form, items),
  ).rejects.toThrow("carCare.revision_limit");
  state.rpc.mockResolvedValueOnce({ error: { message: "request_conflict" } });
  await expect(
    api.recordCarService("owner", "car", "operation", form, items),
  ).rejects.toThrow("carCare.conflict");
  state.rpc.mockResolvedValueOnce({ error: { message: "car_plan_limit" } });
  await expect(
    api.recordCarService("owner", "car", "operation", form, items),
  ).rejects.toThrow("carCare.plan_limit");
});
it("stops an attachment operation when the authenticated owner changes mid-upload", async () => {
  state.upload.mockImplementationOnce(async () => {
    state.owner = "other";
    return { data: {}, error: null };
  });
  await expect(api.uploadCarDocument("owner", "car", file())).rejects.toThrow(
    "auth_required",
  );
  expect(state.calls.some((call) => call[1] === "update")).toBe(false);
  expect(state.remove).not.toHaveBeenCalled();
  state.calls = [];
  await expect(api.loadCarOverview("owner", "car")).rejects.toThrow(
    "auth_required",
  );
  expect(state.calls).toEqual([]);
});

it("protects grouped history, selected service and legacy details/edits before requesting data", async () => {
  for (const owner of [null, "different"]) {
    for (const task of [
      () => api.listCarRevisions(owner, "car"),
      () => api.loadCarService(owner, "car", "s"),
      () => api.listCarRevisionItems(owner, "car", 60000),
      () => api.updateCarRevisionItem(owner, "car", "item", { notes: "n" }),
    ])
      await expect(task()).rejects.toThrow("auth_required");
  }
  expect(state.calls).toEqual([]);
  expect(state.rpc).not.toHaveBeenCalled();
});
it("requests grouped pages using bounded validated parameters, cancellation and no wildcard matching", async () => {
  const rows = Array.from({ length: 21 }, (_, id) => ({
    group_key: String(id),
  }));
  const signal = new AbortController().signal;
  const abortSignal = vi
    .fn()
    .mockReturnValue(Promise.resolve({ data: rows, error: null }));
  state.rpc.mockReturnValue({ abortSignal });
  expect(
    await api.listCarRevisions(
      "owner",
      "car",
      2,
      { search: " Oil_% ", kind: "revision", km: "60000" },
      signal,
    ),
  ).toEqual({ rows: rows.slice(0, 20), hasMore: true });
  expect(state.rpc).toHaveBeenCalledWith("car_revision_history", {
    p_car_id: "car",
    p_page: 2,
    p_search: "Oil_%",
    p_kind: "revision",
    p_km: 60000,
  });
  expect(abortSignal).toHaveBeenCalledWith(signal);
  state.rpc.mockResolvedValue({ data: null, error: null });
  expect(await api.listCarRevisions("owner", "car")).toEqual({
    rows: [],
    hasMore: false,
  });
  expect(state.rpc).toHaveBeenLastCalledWith("car_revision_history", {
    p_car_id: "car",
    p_page: 0,
    p_search: "",
    p_kind: "all",
    p_km: null,
  });
  state.rpc.mockResolvedValue({ error: { message: "private" } });
  await expect(api.listCarRevisions("owner", "car")).rejects.toThrow(
    "carCare.error",
  );
});
it("rejects invalid grouped filters and incomplete detail identifiers without a request", async () => {
  for (const args of [
    [null],
    ["car", -1],
    ["car", 1.5],
    ["car", 100001],
    ["car", 0, { search: "s".repeat(101) }],
    ["car", 0, { kind: "bad" }],
    ["car", 0, { km: -1 }],
    ["car", 0, { km: "1.1" }],
    ["car", 0, { km: 5000001 }],
  ])
    await expect(api.listCarRevisions("owner", ...args)).rejects.toThrow(
      "invalid_history_filter",
    );
  await expect(api.loadCarService("owner", null, "s")).rejects.toThrow();
  await expect(api.loadCarService("owner", "car", null)).rejects.toThrow();
  await expect(
    api.listCarRevisionItems("owner", "car", null),
  ).rejects.toThrow();
  await expect(
    api.listCarRevisionItems("owner", null, 60000),
  ).rejects.toThrow();
  await expect(
    api.listCarRevisionItems("owner", "car", 60000, -1),
  ).rejects.toThrow();
  expect(state.calls).toEqual([]);
  expect(state.rpc).not.toHaveBeenCalled();
});
it("scopes detail reads by car and record and legacy details by a complete milestone with explicit columns", async () => {
  const signal = new AbortController().signal;
  state.result = { data: { id: "s" }, error: null };
  expect(await api.loadCarService("owner", "car", "s", signal)).toEqual({
    id: "s",
  });
  expect(state.calls).toEqual(
    expect.arrayContaining([
      ["car_services", "select", api.CAR_SERVICE_FIELDS],
      ["car_services", "eq", "car_id", "car"],
      ["car_services", "eq", "id", "s"],
      ["car_services", "single"],
      ["car_services", "abortSignal", signal],
    ]),
  );
  state.calls = [];
  const rows = Array.from({ length: 21 }, (_, id) => ({ id }));
  const q = {
    abortSignal: vi.fn().mockReturnThis(),
    then: (yes, no) =>
      Promise.resolve({ data: rows, error: null }).then(yes, no),
  };
  state.rpc.mockReturnValueOnce(q);
  expect(
    await api.listCarRevisionItems("owner", "car", 60000, 1, signal),
  ).toEqual({ rows: rows.slice(0, 20), hasMore: true });
  expect(state.rpc).toHaveBeenLastCalledWith("car_legacy_revision_items", {
    p_car_id: "car",
    p_km: 60000,
    p_page: 1,
  });
  expect(q.abortSignal).toHaveBeenCalledWith(signal);
  state.rpc.mockResolvedValueOnce({ data: null, error: null });
  state.result = { data: null, error: null };
  expect(await api.listCarRevisionItems("owner", "car", 60000)).toEqual({
    rows: [],
    hasMore: false,
  });
  await expect(api.loadCarService("owner", "car", "s")).rejects.toThrow(
    "carCare.error",
  );
});
it("limits legacy edits to notes and status without rewriting dates or moving rows and treats missing rows as failure", async () => {
  state.result = { data: [{ id: "item" }], error: null };
  await api.updateCarRevisionItem("owner", "car", "item", {
    notes: "Updated",
    status: "DONE",
    car_id: "other",
    amount: 100,
  });
  expect(state.calls).toEqual(
    expect.arrayContaining([
      [
        "car_maintenance",
        "update",
        {
          notes: "Updated",
          status: "DONE",
          completed: true,
          updated_at: expect.any(String),
        },
      ],
      ["car_maintenance", "eq", "car_id", "car"],
      ["car_maintenance", "eq", "id", "item"],
    ]),
  );
  state.calls = [];
  await api.updateCarRevisionItem("owner", "car", "item", {
    status: "SKIPPED",
  });
  expect(state.calls.find((c) => c[1] === "update")[2]).toMatchObject({
    status: "SKIPPED",
    completed: false,
  });
  for (const args of [
    [null, "item", { notes: "n" }],
    ["car", null, { notes: "n" }],
    ["car", "item", { notes: "x".repeat(4001) }],
    ["car", "item", { status: "UNKNOWN" }],
  ])
    await expect(api.updateCarRevisionItem("owner", ...args)).rejects.toThrow(
      "invalid_text",
    );
  state.result = { data: [], error: null };
  await expect(
    api.updateCarRevisionItem("owner", "car", "item", { notes: "" }),
  ).rejects.toThrow("carCare.error");
});
it("does not return data or continue an edit after the account changes during the request", async () => {
  state.rpc.mockImplementation(async () => {
    state.owner = "different";
    return { data: [], error: null };
  });
  await expect(api.listCarRevisions("owner", "car")).rejects.toThrow(
    "auth_required",
  );
});

const revision = {
  id: "rev",
  car_id: "car",
  entry_kind: "revision",
  service_date: "2026-12-15",
  km_at_service: 60000,
  description: "Visit",
  amount: "850.10",
  workshop: "Current shop",
  notes: "Current general note",
  updated_at: "2026-12-15T10:00:00Z",
  service_items: [
    { description: "Oil", notes: "Keep original note", plan_id: null },
  ],
};
it("creates an empty revision through the existing atomic RPC without requiring a dummy service", async () => {
  await api.recordCarRevision(
    "owner",
    "car",
    "revision-id",
    { ...form, kind: "revision", description: "Revision" },
    [],
  );
  expect(state.rpc).toHaveBeenCalledWith("car_record_service", {
    p_car_id: "car",
    p_request_id: "revision-id",
    p_payload: expect.objectContaining({
      kind: "revision",
      items: [],
      amount: "10.05",
    }),
  });
  await expect(
    api.recordCarRevision("owner", "car", "id", form, []),
  ).rejects.toThrow("invalid_text");
  await expect(
    api.recordCarRevision(
      "owner",
      null,
      "id",
      { ...form, kind: "revision" },
      [],
    ),
  ).rejects.toThrow("invalid_text");
});
it("saves added or edited services inside the same revision and keeps its financial and date data intact", async () => {
  await api.saveCarRevisionServices("owner", "car", revision, [
    { description: "Air", notes: "" },
  ]);
  expect(state.rpc).toHaveBeenLastCalledWith("car_record_service", {
    p_car_id: "car",
    p_request_id: "rev",
    p_payload: expect.objectContaining({
      edit: true,
      expected_updated_at: revision.updated_at,
      date: "2026-12-15",
      km: 60000,
      amount: "850.10",
      workshop: "Current shop",
      notes: "Current general note",
      items: [
        { description: "Oil", notes: "Keep original note", plan_id: null },
        { description: "Air", notes: "", plan_id: null, match_plan: true },
      ],
    }),
  });
  await api.saveCarRevisionServices(
    "owner",
    "car",
    revision,
    [{ description: "Oil", notes: "Edited current note", plan_id: null }],
    0,
  );
  expect(state.rpc.mock.calls.at(-1)[1].p_payload.items).toEqual([
    { description: "Oil", notes: "Edited current note", plan_id: null },
  ]);
  await api.saveCarRevisionServices(
    "owner",
    "car",
    revision,
    [{ description: "Brake", notes: "" }],
    0,
  );
  expect(state.rpc.mock.calls.at(-1)[1].p_payload.items[0]).toMatchObject({
    description: "Brake",
    match_plan: true,
  });
});
it("rejects a different parent, one-off records, duplicate names, invalid edits and full revisions before writing", async () => {
  for (const [entry, added, index] of [
    [{ ...revision, car_id: "other" }, [{ description: "Air" }], null],
    [{ ...revision, entry_kind: "service" }, [{ description: "Air" }], null],
    [revision, [], null],
    [revision, [{ description: "Oil" }], null],
    [revision, [{ description: "Air" }], -1],
    [revision, [{ description: "Air" }], 2],
    [revision, [{ description: "Air" }, { description: "Brake" }], 0],
    [
      {
        ...revision,
        service_items: Array.from({ length: 37 }, (_, i) => ({
          description: "S" + i,
          notes: "x".repeat(4000),
        })),
      },
      [{ description: "Air" }],
      null,
    ],
  ])
    await expect(
      api.saveCarRevisionServices("owner", "car", entry, added, index),
    ).rejects.toThrow();
  expect(state.rpc).not.toHaveBeenCalled();
});
it("records a legacy batch in its existing milestone without sending any old cost or parent metadata", async () => {
  const added = [
    { id: "stable-a", description: " Air ", notes: " Current note " },
    { id: "stable-b", description: "Brake", notes: "" },
  ];
  await api.addLegacyRevisionServices(
    "owner",
    "car",
    60000,
    "2026-12-15",
    added,
  );
  expect(state.rpc).toHaveBeenCalledWith("car_legacy_revision_add_services", {
    p_car_id: "car",
    p_km: 60000,
    p_date: "2026-12-15",
    p_items: [
      { id: "stable-a", description: "Air", notes: "Current note" },
      { id: "stable-b", description: "Brake", notes: "" },
    ],
  });
  await expect(
    api.addLegacyRevisionServices("owner", "car", 60000, "bad", added),
  ).rejects.toThrow("invalid_date");
  await expect(
    api.addLegacyRevisionServices("owner", "car", 60000, "2026-12-15", [
      { description: "Air" },
    ]),
  ).rejects.toThrow("invalid_text");
  state.rpc.mockResolvedValue({ error: { message: "duplicate_service" } });
  await expect(
    api.addLegacyRevisionServices("owner", "car", 60000, "2026-12-15", added),
  ).rejects.toThrow("carCare.duplicate_service");
});
it("loads only a bounded page of copy candidates for the selected source with cancellation", async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({
    description: "Service " + i,
  }));
  const signal = new AbortController().signal,
    abortSignal = vi.fn().mockResolvedValue({ data: rows, error: null });
  state.rpc.mockReturnValue({ abortSignal });
  expect(
    await api.listRevisionServiceCandidates(
      "owner",
      "car",
      { source: "legacy", km: 40000 },
      1,
      signal,
    ),
  ).toEqual({ rows: rows.slice(0, 20), hasMore: true });
  expect(state.rpc).toHaveBeenCalledWith("car_revision_service_candidates", {
    p_car_id: "car",
    p_source: "legacy",
    p_service_id: null,
    p_km: 40000,
    p_page: 1,
  });
  expect(abortSignal).toHaveBeenCalledWith(signal);
  state.rpc.mockResolvedValue({ data: null, error: null });
  expect(
    await api.listRevisionServiceCandidates(
      "owner",
      "car",
      { source: "service", service_id: "old" },
      0,
    ),
  ).toEqual({ rows: [], hasMore: false });
  expect(state.rpc).toHaveBeenLastCalledWith(
    "car_revision_service_candidates",
    {
      p_car_id: "car",
      p_source: "service",
      p_service_id: "old",
      p_km: null,
      p_page: 0,
    },
  );
  for (const source of [
    {},
    { source: "wrong" },
    { source: "service" },
    { source: "legacy", km: -1 },
    { source: "legacy", km: 1.5 },
  ])
    await expect(
      api.listRevisionServiceCandidates("owner", "car", source),
    ).rejects.toThrow("invalid_history_filter");
  await expect(
    api.listRevisionServiceCandidates(
      "owner",
      "car",
      { source: "legacy", km: 1 },
      -1,
    ),
  ).rejects.toThrow("invalid_history_filter");
});
it("never calls the new revision endpoints without the active authenticated owner", async () => {
  state.owner = null;
  for (const task of [
    () =>
      api.recordCarRevision("owner", "car", "id", {
        ...form,
        kind: "revision",
      }),
    () =>
      api.saveCarRevisionServices("owner", "car", revision, [
        { description: "Air" },
      ]),
    () =>
      api.addLegacyRevisionServices("owner", "car", 60000, "2026-12-15", []),
    () =>
      api.listRevisionServiceCandidates("owner", "car", {
        source: "legacy",
        km: 40000,
      }),
  ])
    await expect(task()).rejects.toThrow("auth_required");
  expect(state.rpc).not.toHaveBeenCalled();
});
it("accepts an explicit valid legacy service date and rejects an invalid one without a request", async () => {
  state.result = { data: [{ id: "item" }], error: null };
  await api.updateCarRevisionItem("owner", "car", "item", {
    status: "DONE",
    service_date: "2026-12-15",
  });
  expect(state.calls.find((call) => call[1] === "update")[2]).toMatchObject({
    status: "DONE",
    completed: true,
    service_date: "2026-12-15",
  });
  state.calls = [];
  await expect(
    api.updateCarRevisionItem("owner", "car", "item", { service_date: "bad" }),
  ).rejects.toThrow("invalid_date");
  expect(state.calls).toEqual([]);
});

it("removes a modern service atomically, including the last item, without changing revision metadata or money", async () => {
  const entry = {
    id: "revision",
    car_id: "car",
    entry_kind: "revision",
    service_date: "2026-12-15",
    km_at_service: 48000,
    amount: "999.99",
    description: "Revision",
    workshop: "Shop",
    notes: "General note",
    updated_at: "2026-12-15T00:00:00Z",
    service_items: [{ description: "Oil", notes: "Item note", plan_id: null }],
  };
  await api.removeCarRevisionService("owner", "car", entry, 0);
  expect(state.rpc).toHaveBeenLastCalledWith("car_record_service", {
    p_car_id: "car",
    p_request_id: "revision",
    p_payload: expect.objectContaining({
      items: [],
      amount: "999.99",
      notes: "General note",
      date: "2026-12-15",
      km: 48000,
      expected_updated_at: entry.updated_at,
    }),
  });
  for (const index of [-1, 1, 1.5])
    await expect(
      api.removeCarRevisionService("owner", "car", entry, index),
    ).rejects.toThrow();
  await expect(
    api.removeCarRevisionService("owner", "other", entry, 0),
  ).rejects.toThrow();
  expect(state.calls).toEqual([]);
});
it("uses legacy mutation RPCs scoped by car, complete milestone and optimistic versions, with decimal strings", async () => {
  const item = { id: "item", updated_at: "2026-12-15T00:00:00Z" };
  await api.removeLegacyRevisionService("owner", "car", 60000, item);
  expect(state.rpc).toHaveBeenLastCalledWith(
    "car_legacy_revision_remove_service",
    {
      p_car_id: "car",
      p_km: 60000,
      p_item_id: "item",
      p_expected_updated_at: item.updated_at,
    },
  );
  await api.saveLegacyRevisionTotal(
    "owner",
    "car",
    60000,
    "1.234,56",
    "version",
  );
  expect(state.rpc).toHaveBeenLastCalledWith("car_legacy_revision_set_total", {
    p_car_id: "car",
    p_km: 60000,
    p_amount: "1234.56",
    p_expected_version: "version",
  });
  state.rpc.mockResolvedValueOnce({
    data: { amount: "10.05", version: "v" },
    error: null,
  });
  expect(await api.loadLegacyRevisionFinancials("owner", "car", 60000)).toEqual(
    { amount: "10.05", version: "v" },
  );
  for (const task of [
    () =>
      api.removeLegacyRevisionService("owner", "car", 60000, { id: "item" }),
    () => api.loadLegacyRevisionFinancials("owner", null, 60000),
    () => api.saveLegacyRevisionTotal("owner", "car", 60000, "1", null),
    () => api.saveLegacyRevisionTotal("owner", "car", 60000, "-1", "v"),
  ])
    await expect(task()).rejects.toThrow();
  state.rpc.mockResolvedValueOnce({
    data: null,
    error: { message: "request_conflict" },
  });
  await expect(
    api.removeLegacyRevisionService("owner", "car", 60000, item),
  ).rejects.toThrow("carCare.conflict");
});
it("blocks legacy reads and financial/deletion writes without the authenticated owner and supports cancelled total reads", async () => {
  state.owner = null;
  const work = [
    () => api.loadLegacyRevisionFinancials("owner", "car", 60000),
    () =>
      api.removeLegacyRevisionService("owner", "car", 60000, {
        id: "item",
        updated_at: "stamp",
      }),
    () => api.saveLegacyRevisionTotal("owner", "car", 60000, "1", "v"),
  ];
  for (const task of work)
    await expect(task()).rejects.toThrow("carCare.auth_required");
  expect(state.rpc).not.toHaveBeenCalled();
  state.owner = "owner";
  const signal = new AbortController().signal;
  const q = {
    abortSignal: vi.fn().mockReturnThis(),
    then: (yes, no) =>
      Promise.resolve({ data: { amount: "1.00", version: "v" } }).then(yes, no),
  };
  state.rpc.mockReturnValueOnce(q);
  await api.loadLegacyRevisionFinancials("owner", "car", 60000, signal);
  expect(q.abortSignal).toHaveBeenCalledWith(signal);
});

it("reports a concurrent plan-name collision with a safe translated message", async () => {
  state.result = {
    data: null,
    error: {
      code: "23505",
      message:
        'duplicate key value violates unique constraint "car_plan_items_name_unique"',
    },
  };
  await expect(
    api.saveCarPlan("owner", "car", [
      { id: "p", description: "Oil", interval_km: 10000 },
    ]),
  ).rejects.toThrow("carCare.manual_existing_service");
});

it("can delete an old service whose stored version is null without treating an absent version as valid", async () => {
  await api.removeLegacyRevisionService("owner", "car", 60000, {
    id: "item",
    updated_at: null,
  });
  expect(state.rpc).toHaveBeenLastCalledWith(
    "car_legacy_revision_remove_service",
    {
      p_car_id: "car",
      p_km: 60000,
      p_item_id: "item",
      p_expected_updated_at: null,
    },
  );
  await expect(
    api.removeLegacyRevisionService("owner", "car", 60000, { id: "item" }),
  ).rejects.toThrow("carCare.invalid_text");
});
