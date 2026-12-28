import { beforeEach, it, expect, vi } from "vitest";
import { loadFinanceRecentAmounts } from "./financeRecentAmounts";
import { supabase } from "./supabase";
import { offlineIdentity } from "./offline/owner";
vi.mock("./supabase", () => ({ supabase: { rpc: vi.fn() } }));
vi.mock("./offline/owner", () => ({ offlineIdentity: vi.fn() }));
const args = {
  description: "Água",
  type: "DESPESA",
  currency: "BRL",
  before: "2026-12-20",
};
const abortSignal = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  offlineIdentity.mockResolvedValue("owner");
  supabase.rpc.mockReturnValue({ abortSignal });
  abortSignal.mockResolvedValue({
    data: [{ id: "a", amount: "32.10" }],
    error: null,
  });
});
it("uses the narrow RPC, exact description and cancellation signal", async () => {
  const signal = new AbortController().signal;
  expect(await loadFinanceRecentAmounts("owner", args, signal)).toEqual([
    { id: "a", amount: "32.10" },
  ]);
  expect(supabase.rpc).toHaveBeenCalledWith("mf_recent_amounts", {
    p_description: "Água",
    p_type: "DESPESA",
    p_currency: "BRL",
    p_before: "2026-12-20",
  });
  expect(abortSignal).toHaveBeenCalledWith(signal);
});
it.each([null, "other"])(
  "makes no request without the current owner: %s",
  async (identity) => {
    offlineIdentity.mockResolvedValue(identity);
    await expect(loadFinanceRecentAmounts("owner", args)).rejects.toThrow(
      "auth_required",
    );
    expect(supabase.rpc).not.toHaveBeenCalled();
  },
);
it("requires an owner id", async () => {
  await expect(loadFinanceRecentAmounts(null, args)).rejects.toThrow();
  expect(supabase.rpc).not.toHaveBeenCalled();
});
it("drops results after account switching", async () => {
  offlineIdentity.mockResolvedValueOnce("owner").mockResolvedValueOnce("other");
  await expect(loadFinanceRecentAmounts("owner", args)).rejects.toThrow(
    "auth_required",
  );
});
it.each([
  { description: "" },
  { description: "a".repeat(4097) },
  { type: "TRANSFERENCIA" },
  { currency: "invalid" },
  { before: "invalid" },
])("validates before I/O: %j", async (patch) => {
  await expect(
    loadFinanceRecentAmounts("owner", { ...args, ...patch }),
  ).rejects.toThrow("recent_amounts_error");
  expect(supabase.rpc).not.toHaveBeenCalled();
});
it.each([
  { data: null },
  { data: {} },
  { error: { message: "private error" } },
  { data: Array.from({ length: 4 }, () => ({})) },
])("does not expose server errors or invalid responses", async (result) => {
  abortSignal.mockResolvedValue(result);
  await expect(loadFinanceRecentAmounts("owner", args)).rejects.toThrow(
    "recent_amounts_error",
  );
});
it("returns empty history and filters invalid/negative values without arithmetic", async () => {
  abortSignal.mockResolvedValue({ data: [], error: null });
  expect(await loadFinanceRecentAmounts("owner", args)).toEqual([]);
  abortSignal.mockResolvedValue({
    data: [
      { id: "a", amount: "-1" },
      { id: "b", amount: "NaN" },
      { amount: "32.00" },
    ],
    error: null,
  });
  expect(await loadFinanceRecentAmounts("owner", args)).toEqual([]);
});
