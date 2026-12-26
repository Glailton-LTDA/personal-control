import { beforeEach, it, expect, vi } from "vitest";
import {
  listCarServiceCatalog,
  createCarCatalogService,
  carCatalogName,
} from "./carServiceCatalog";
const m = vi.hoisted(() => ({
  owner: "owner",
  result: { data: [], error: null },
  calls: [],
}));
vi.mock("./offline/owner", () => ({ offlineIdentity: async () => m.owner }));
vi.mock("./supabase", () => ({
  supabase: {
    from: (table) => {
      m.calls.push(["from", table]);
      const q = {};
      for (const method of [
        "select",
        "or",
        "order",
        "limit",
        "abortSignal",
        "insert",
        "single",
      ])
        q[method] = (...args) => {
          m.calls.push([method, ...args]);
          return q;
        };
      q.then = (yes, no) => Promise.resolve(m.result).then(yes, no);
      return q;
    },
  },
}));
beforeEach(() => {
  m.owner = "owner";
  m.calls = [];
  m.result = { data: [], error: null };
});
it("reads a bounded private/global catalogue with cancellation and explicit columns", async () => {
  const signal = new AbortController().signal;
  await listCarServiceCatalog("owner", signal);
  expect(m.calls).toContainEqual(["limit", 501]);
  expect(m.calls).toContainEqual(["abortSignal", signal]);
  expect(m.calls).toContainEqual(["or", "user_id.is.null,user_id.eq.owner"]);
  expect(m.calls.find((row) => row[0] === "select")[1]).not.toContain("*");
});
it("creates a reusable private entry without supplying manual metadata or a global owner", async () => {
  m.result = {
    data: { id: "private", description: "Synthetic service", labels: {} },
    error: null,
  };
  expect(
    await createCarCatalogService("owner", " Synthetic service "),
  ).toMatchObject({ id: "private" });
  expect(m.calls).toContainEqual([
    "insert",
    { user_id: "owner", description: "Synthetic service", category: "custom" },
  ]);
});
it("requires the authenticated owner before any request and checks owner after pending work", async () => {
  for (const owner of [null, "other"]) {
    await expect(listCarServiceCatalog(owner)).rejects.toThrow("auth_required");
    await expect(createCarCatalogService(owner, "Service")).rejects.toThrow(
      "auth_required",
    );
  }
  expect(m.calls).toEqual([]);
  const value = {
    then(resolve) {
      m.owner = "other";
      resolve({ data: [] });
    },
  };
  m.result = value;
  await expect(listCarServiceCatalog("owner")).rejects.toThrow("auth_required");
});
it("rejects empty/long names and masks failures including duplicates and excessive responses", async () => {
  for (const value of [" ", "x".repeat(161)])
    await expect(createCarCatalogService("owner", value)).rejects.toThrow(
      "invalid_text",
    );
  expect(m.calls).toEqual([]);
  for (const result of [
    { error: { message: "secret" } },
    { data: Array(501).fill({}) },
  ]) {
    m.result = result;
    await expect(listCarServiceCatalog("owner")).rejects.toThrow(
      "catalog_error",
    );
  }
  m.result = { error: { code: "23505" } };
  await expect(createCarCatalogService("owner", "Service")).rejects.toThrow(
    "duplicate_service",
  );
  m.result = { error: { message: "secret" } };
  await expect(createCarCatalogService("owner", "Service")).rejects.toThrow(
    "catalog_error",
  );
  m.result = { data: null };
  expect(await listCarServiceCatalog("owner")).toEqual([]);
});
it("uses translated catalogue data and preserves freeform service names", () => {
  expect(
    carCatalogName(
      {
        description: "Fallback",
        labels: { pt: "Óleo", en: "Oil", es: "Aceite" },
      },
      "es-ES",
    ),
  ).toBe("Aceite");
  expect(carCatalogName({ description: "Mine" }, "en")).toBe("Mine");
  expect(
    carCatalogName({ description: "Fallback", labels: {} }, undefined),
  ).toBe("Fallback");
});
