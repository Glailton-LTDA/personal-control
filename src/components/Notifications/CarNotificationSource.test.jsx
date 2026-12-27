import React from "react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { render, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CarNotificationSource from "./CarNotificationSource";
import { loadCarNotifications } from "../../lib/carData";
vi.mock("../../lib/carData", () => ({ loadCarNotifications: vi.fn() }));
let clients = [];
const row = {
  id: "plan",
  car_id: "car",
  car_name: "Synthetic vehicle",
  description: "Oil",
  next_date: "2026-12-15",
};
function mount({
  preferences = {},
  user = { id: "owner" },
  rows = [row],
} = {}) {
  loadCarNotifications.mockResolvedValue(rows);
  const publish = vi.fn(),
    navigate = vi.fn(),
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <CarNotificationSource
        user={user}
        preferences={preferences}
        today="2026-12-15"
        publish={publish}
        navigate={navigate}
      />
    </QueryClientProvider>,
  );
  return { publish, navigate, feed: () => publish.mock.calls.at(-1)?.[1] };
}
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients = [];
});
it("does not call the database without authentication or loaded preferences", () => {
  mount({ user: {}, preferences: null });
  expect(loadCarNotifications).not.toHaveBeenCalled();
});
it("normalizes reminders, routes to the authorized vehicle and keeps preferences global", async () => {
  const s = mount();
  await waitFor(() => expect(s.feed().items).toHaveLength(1));
  const item = s.feed().items[0];
  expect(item).toMatchObject({
    id: "cars:plan:2026-12-15:-",
    titleKey: "carCare.notification_title",
    titleParams: { service: "Oil", car: "Synthetic vehicle" },
    dateOnly: true,
    statusKey: "carCare.notification_due",
  });
  item.onOpen();
  expect(s.navigate).toHaveBeenCalledWith("cars/list");
  expect(window.location.search).toBe("?car=car");
  s.feed().refresh();
  await waitFor(() => expect(loadCarNotifications).toHaveBeenCalledTimes(2));
});
it("shows disabled push notices and pagination hints without hiding the maintenance feed", async () => {
  const s = mount({
    preferences: { push_cars_enabled: false },
    rows: Array.from({ length: 51 }, (_, id) => ({
      ...row,
      id,
      next_date: null,
    })),
  });
  await waitFor(() => expect(s.feed().count).toBe(50));
  expect(s.feed().items).toHaveLength(50);
  expect(s.feed().lowerBound).toBe(true);
  expect(s.feed().items[0].statusKey).toBe("pushPrefs.disabled_notice");
});
it("uses a mileage-only status when no date is configured", async () => {
  const s = mount({ rows: [{ ...row, next_date: null }] });
  await waitFor(() => expect(s.feed().items).toHaveLength(1));
  expect(s.feed().items[0].statusKey).toBe("carCare.notification_km");
});
