import { beforeEach, it, expect, vi } from "vitest";
import { extractCarManual, importedCarPlanRows } from "./carManualImport";
const state = vi.hoisted(() => ({ owner: "owner", invoke: vi.fn() }));
vi.mock("./offline/owner", () => ({
  offlineIdentity: async () => state.owner,
}));
vi.mock("./supabase", () => ({
  supabase: { functions: { invoke: (...args) => state.invoke(...args) } },
}));
const row = {
  id: "candidate",
  description: "Oil",
  interval_km: 10000,
  interval_months: 12,
  source_page: 8,
  selected: true,
};
beforeEach(() => {
  state.owner = "owner";
  state.invoke.mockReset().mockResolvedValue({
    data: { result: { vehicle_match: true, items: [row] } },
    error: null,
  });
});
it("uses one explicit extraction request, a stable request id and a cancellation signal", async () => {
  const signal = new AbortController().signal;
  expect(
    (
      await extractCarManual(
        "owner",
        "car",
        "pdf",
        "severe",
        "pt",
        "request",
        signal,
      )
    ).items,
  ).toEqual([row]);
  expect(state.invoke).toHaveBeenCalledWith("car-manual-extract", {
    body: {
      car_id: "car",
      document_id: "pdf",
      mode: "severe",
      language: "pt",
      request_id: "request",
    },
    signal,
  });
});
it("does not send requests without the current owner or with invalid input and suppresses results after an identity switch", async () => {
  for (const owner of [null, "foreign"])
    await expect(
      extractCarManual(owner, "car", "pdf", "normal", "en", "id"),
    ).rejects.toThrow("carCare.auth_required");
  await expect(
    extractCarManual("owner", null, "pdf", "normal", "en", "id"),
  ).rejects.toThrow();
  await expect(
    extractCarManual("owner", "car", "pdf", "wrong", "en", "id"),
  ).rejects.toThrow();
  expect(state.invoke).not.toHaveBeenCalled();
  state.invoke.mockImplementation(async () => {
    state.owner = "foreign";
    return { data: { result: { items: [] } } };
  });
  await expect(
    extractCarManual("owner", "car", "pdf", "normal", "en", "id"),
  ).rejects.toThrow("carCare.auth_required");
});
it("maps server failures to translated codes without exposing messages, including bad responses", async () => {
  for (const [code, key] of [
    ["manual_import_limit", "manual_import_limit"],
    ["manual_processing", "manual_processing"],
    ["manual_unavailable", "manual_unavailable"],
    ...[
      "manual_timeout",
      "manual_provider_error",
      "manual_invalid_result",
      "manual_file_invalid",
    ].map((code) => [code, code]),
    ["auth_required", "auth_required"],
    ["not_authorized", "auth_required"],
    ["private secret", "manual_extract_error"],
  ]) {
    state.invoke.mockResolvedValueOnce({
      error: { context: { json: async () => ({ code }) } },
      data: null,
    });
    await expect(
      extractCarManual("owner", "car", "pdf", "normal", "en", "id"),
    ).rejects.toThrow(`carCare.${key}`);
  }
  state.invoke.mockResolvedValueOnce({
    error: {
      context: {
        json: async () => {
          throw new Error("private");
        },
      },
    },
  });
  await expect(
    extractCarManual("owner", "car", "pdf", "normal", "en", "id"),
  ).rejects.toThrow("carCare.manual_extract_error");
  for (const data of [
    {},
    { result: { items: "wrong" } },
    { result: { items: Array(61).fill(row) } },
  ]) {
    state.invoke.mockResolvedValueOnce({ data });
    await expect(
      extractCarManual("owner", "car", "pdf", "normal", "en", "id"),
    ).rejects.toThrow("carCare.manual_extract_error");
  }
});
it("imports only selected rows with provenance, without supplying a fictitious baseline or completion state", () => {
  const result = importedCarPlanRows(
    [row, { ...row, id: "unselected", description: "Air", selected: false }],
    [],
    "car",
    "pdf",
    "severe",
  );
  expect(result).toEqual([
    expect.objectContaining({
      id: "candidate",
      source_document_id: "pdf",
      source_page: 8,
      usage_mode: "severe",
      reference_km: "",
      reference_date: "",
      enabled: true,
    }),
  ]);
  expect(result[0]).not.toHaveProperty("completed");
});
it("rejects duplicates, capacity overflow, empty selections, missing provenance and invalid intervals before saving", () => {
  for (const args of [
    [[], [], "car", "pdf", "normal"],
    [[row], [{ description: " oil " }], "car", "pdf", "normal"],
    [[row], Array(100).fill({ description: "Air" }), "car", "pdf", "normal"],
    [
      [{ ...row, interval_km: "", interval_months: "" }],
      [],
      "car",
      "pdf",
      "normal",
    ],
    [[{ ...row, source_page: "" }], [], "car", "pdf", "normal"],
    [[row], [], "car", "pdf", "racing"],
  ])
    expect(() => importedCarPlanRows(...args)).toThrow();
});

it("preserves explicit 15-year intervals and original page references through client validation", () => {
  const long = {
    ...row,
    interval_months: 180,
    interval_km: 240000,
    source_page: 217,
  };
  expect(
    importedCarPlanRows([long], [], "car", "pdf", "normal")[0],
  ).toMatchObject(long);
  expect(() =>
    importedCarPlanRows(
      [{ ...long, interval_months: 361 }],
      [],
      "car",
      "pdf",
      "normal",
    ),
  ).toThrow("invalid_number");
});
