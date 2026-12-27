import { beforeEach, it, expect, vi } from "vitest";
import {
  loadNotificationReads,
  markNotificationsRead,
  notificationIsRead,
  notificationTimestamp,
  notificationEventAt,
  notificationDayStart,
  notificationReadVersion,
} from "./notificationReadState";
const mock = vi.hoisted(() => ({ owner: "owner", rpc: vi.fn() }));
vi.mock("./supabase", () => ({
  supabase: { rpc: (...args) => mock.rpc(...args) },
}));
vi.mock("./offline/owner", () => ({ offlineIdentity: async () => mock.owner }));
beforeEach(() => {
  mock.owner = "owner";
  mock.rpc
    .mockReset()
    .mockResolvedValue({ data: { watermarks: {}, receipts: [] }, error: null });
});
it("loads one owner-scoped shared state and uses one RPC for bulk reading", async () => {
  expect(await loadNotificationReads("owner")).toEqual({
    watermarks: {},
    receipts: [],
  });
  await markNotificationsRead("owner", {
    sources: ["health", "cars", "minhasfinancas"],
  });
  expect(mock.rpc).toHaveBeenLastCalledWith("notification_mark_read", {
    p_sources: ["health", "cars", "minhasfinancas"],
    p_items: [],
  });
});
it("marks only the selected event without requesting dismissal, doses or finance writes", async () => {
  const items = [
    { source: "health", key: "health:one", event_at: "2026-01-01T00:00:00Z" },
  ];
  await markNotificationsRead("owner", { items });
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("notification_mark_read", {
    p_sources: null,
    p_items: items,
  });
});
it("prevents requests without identity and rejects results after an account switch", async () => {
  for (const uid of [null, "foreign"]) {
    await expect(loadNotificationReads(uid)).rejects.toThrow("auth_required");
    await expect(
      markNotificationsRead(uid, { sources: ["health"] }),
    ).rejects.toThrow("auth_required");
  }
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.rpc.mockImplementation(async () => {
    mock.owner = "other";
    return { data: { watermarks: {}, receipts: [] } };
  });
  await expect(loadNotificationReads("owner")).rejects.toThrow("auth_required");
  mock.owner = "owner";
  await expect(
    markNotificationsRead("owner", { sources: ["health"] }),
  ).rejects.toThrow("auth_required");
});
it("rejects missing, mixed and excessive batches before any network call", async () => {
  for (const request of [
    undefined,
    {},
    { sources: [] },
    { sources: "health" },
    { sources: Array(33).fill("a") },
    { sources: ["health"], items: [] },
    { items: [] },
    { items: "bad" },
    { items: Array(101).fill({}) },
  ])
    await expect(markNotificationsRead("owner", request)).rejects.toThrow();
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("returns only controlled errors for invalid results, server failures and receipt limits", async () => {
  for (const data of [null, {}, { watermarks: {}, receipts: "bad" }]) {
    mock.rpc.mockResolvedValueOnce({ data });
    await expect(loadNotificationReads("owner")).rejects.toThrow("read_error");
  }
  mock.rpc.mockResolvedValueOnce({ error: { message: "private detail" } });
  await expect(
    markNotificationsRead("owner", { sources: ["health"] }),
  ).rejects.toThrow("read_error");
  mock.rpc.mockResolvedValueOnce({
    error: { message: "notification_read_limit" },
  });
  await expect(
    markNotificationsRead("owner", { sources: ["health"] }),
  ).rejects.toThrow("read_limit");
});
it("compares source-scoped versions with microsecond precision and reuses the receipt index", () => {
  const stamp = "2026-12-25T12:00:00.123456Z";
  const s = {
    watermarks: { cars: stamp },
    receipts: [{ source: "health", key: "health:one", event_at: stamp }],
  };
  expect(notificationIsRead(s, "cars", "x", stamp)).toBe(true);
  expect(
    notificationIsRead(s, "cars", "x", "2026-12-25T12:00:00.123457Z"),
  ).toBe(false);
  expect(notificationIsRead(s, "health", "health:one", stamp)).toBe(true);
  expect(
    notificationIsRead(
      s,
      "health",
      "health:one",
      "2026-12-25T12:00:00.123457Z",
    ),
  ).toBe(false);
  expect(notificationIsRead(s, "other", "health:one", stamp)).toBe(false);
  expect(notificationIsRead(s, "health", "unknown", stamp)).toBe(false);
  expect(notificationIsRead(null, "health", "x", stamp)).toBe(false);
  expect(notificationIsRead(s, "health", "x", "bad")).toBe(false);
  expect(notificationIsRead({}, "health", "x", stamp)).toBe(false);
  expect(notificationTimestamp("2026-12-25T12:00:00Z")).toBe(
    Date.parse("2026-12-25T12:00:00Z") * 1000,
  );
});
it("gives recurring finance/car notices a new daily event and preserves a newer record change", () => {
  const day = notificationDayStart("2026-12-25");
  expect(notificationEventAt("2026-12-25")).toBe(day);
  expect(notificationEventAt("2026-12-25", "2026-01-01")).toBe(day);
  expect(notificationEventAt("2026-12-25", "2026-12-25T23:00:00Z")).toBe(
    "2026-12-25T23:00:00Z",
  );
});

it("tracks only the chosen source version so unrelated reading does not refetch medical data", () => {
  const s = {
    watermarks: { cars: "2026-12-25" },
    receipts: [{ source: "cars", key: "one", event_at: "2026-12-25" }],
  };
  expect(notificationReadVersion(s, "health")).toBe(
    notificationReadVersion(undefined, "health"),
  );
  expect(notificationReadVersion(s, "cars")).not.toBe(
    notificationReadVersion(undefined, "cars"),
  );
});
