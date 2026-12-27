import React from "react";
import { beforeEach, it, expect, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useNotificationReads } from "./useNotificationReads";
import {
  loadNotificationReads,
  markNotificationsRead,
  notificationReadsKey,
} from "../lib/notificationReadState";
vi.mock("../lib/notificationReadState", async (original) => ({
  ...(await original()),
  loadNotificationReads: vi.fn(),
  markNotificationsRead: vi.fn(),
}));
const empty = { watermarks: {}, receipts: [] };
function setup(id = "owner", enabled = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  });
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook(() => useNotificationReads(id, enabled), { wrapper }),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  loadNotificationReads.mockResolvedValue(empty);
  markNotificationsRead.mockResolvedValue({
    watermarks: { health: "2026-12-25" },
    receipts: [],
  });
});
it("shares one state request and atomically replaces cache after a batch; only the health count needs invalidation", async () => {
  const { result, client } = setup();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(loadNotificationReads).toHaveBeenCalledExactlyOnceWith("owner");
  await act(() => result.current.mark({ sources: ["health"] }));
  expect(
    client.getQueryData(notificationReadsKey("owner")).watermarks.health,
  ).toBe("2026-12-25");
  expect(invalidate).toHaveBeenCalledExactlyOnceWith(
    { queryKey: ["health", "owner", "notification-feed"] },
    { cancelRefetch: false },
  );
});
it("does not load state without authentication or enabled sources", async () => {
  const root = setup(null);
  await act(async () => {});
  expect(loadNotificationReads).not.toHaveBeenCalled();
  root.unmount();
  setup("owner", false);
  await act(async () => {});
  expect(loadNotificationReads).not.toHaveBeenCalled();
});
it("keeps the prior cache on failure and surfaces read-state errors", async () => {
  const { result, client } = setup();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  markNotificationsRead.mockRejectedValueOnce(
    new Error("notifications.read_error"),
  );
  await expect(result.current.mark({ sources: ["health"] })).rejects.toThrow(
    "read_error",
  );
  expect(client.getQueryData(notificationReadsKey("owner"))).toEqual(empty);
});

it("detects reading in another device and refreshes only the affected medical feed", async () => {
  const { result, client } = setup();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  const invalidate = vi.spyOn(client, "invalidateQueries");
  await act(async () => {
    client.setQueryData(notificationReadsKey("owner"), {
      watermarks: { cars: "2026-12-25" },
      receipts: [],
    });
  });
  expect(invalidate).not.toHaveBeenCalled();
  await act(async () => {
    client.setQueryData(notificationReadsKey("owner"), {
      watermarks: { health: "2026-12-25" },
      receipts: [],
    });
  });
  await waitFor(() => expect(invalidate).toHaveBeenCalledOnce());
  await act(() => result.current.refresh());
  expect(loadNotificationReads).toHaveBeenCalledTimes(1);
});
