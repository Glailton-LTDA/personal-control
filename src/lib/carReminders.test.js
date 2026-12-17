import { beforeEach, it, expect, vi } from "vitest";
import {
  sendCarReminders,
  carReminderCopy,
} from "../../supabase/functions/_shared/car-reminders";
let db, subscriptions, send, rows, current, complete, reads;
const row = {
  plan_id: "plan",
  car_id: "car",
  cycle_key: "cycle",
  user_id: "owner",
  next_date: "2026-12-15",
  next_km: 50000,
};
beforeEach(() => {
  rows = [row];
  current = { ...row, id: "plan", enabled: true, reminders_enabled: true };
  complete = { data: [], error: null };
  reads = 0;
  db = {
    rpc: vi.fn(async () => ({ data: rows, error: null })),
    from: vi.fn(() => {
      let update = false;
      const q = {};
      for (const name of ["select", "eq", "update"])
        q[name] = () => {
          if (name === "update") update = true;
          return q;
        };
      q.maybeSingle = async () => {
        reads++;
        return { data: current, error: null };
      };
      q.then = (yes, no) =>
        Promise.resolve(update ? complete : { data: [], error: null }).then(
          yes,
          no,
        );
      return q;
    }),
  };
  subscriptions = vi.fn(async () => [{ id: "device", language: "en" }]);
  send = vi.fn(async () => true);
});
it("uses localized generic copy without exposing vehicle or service details", () => {
  for (const lang of ["pt", "en-US", "es", "unknown"]) {
    const copy = carReminderCopy(lang);
    expect(copy.title).toBeTruthy();
    expect(copy.body).toBeTruthy();
  }
  expect(carReminderCopy("unknown")).toEqual(carReminderCopy("pt"));
  expect(carReminderCopy()).toEqual(carReminderCopy("pt"));
});
it("rechecks each claimed cycle, uses global subscriptions and marks successful delivery", async () => {
  expect(
    await sendCarReminders(db, "2026-12-15", { subscriptions, send }),
  ).toBe(1);
  expect(db.rpc).toHaveBeenCalledWith("car_claim_reminders", {
    p_today: "2026-12-15",
    p_limit: 50,
  });
  expect(subscriptions).toHaveBeenCalledWith(db, "owner");
  expect(send).toHaveBeenCalledWith(
    db,
    expect.any(Object),
    expect.objectContaining({
      category: "cars",
      url: "/cars/list?car=car",
      tag: "car-plan-cycle",
    }),
  );
  expect(reads).toBe(1);
});
it.each([
  null,
  { ...row, enabled: false, reminders_enabled: true },
  { ...row, enabled: true, reminders_enabled: false },
  { ...row, enabled: true, reminders_enabled: true, next_km: 60000 },
])("does not send superseded, disabled or missing plans %j", async (p) => {
  current = p;
  expect(
    await sendCarReminders(db, "2026-12-15", { subscriptions, send }),
  ).toBe(0);
  expect(send).not.toHaveBeenCalled();
});
it("does not mark failed deliveries as sent and shares device lookups per owner", async () => {
  rows = [row, { ...row, plan_id: "other" }];
  send.mockResolvedValue(false);
  expect(
    await sendCarReminders(db, "2026-12-15", { subscriptions, send }),
  ).toBe(0);
  expect(subscriptions).toHaveBeenCalledTimes(1);
  expect(
    db.from.mock.calls.some((c) => c[0] === "car_reminder_deliveries"),
  ).toBe(false);
});
it("handles empty queues and propagates safe errors for scheduled retry", async () => {
  rows = [];
  expect(
    await sendCarReminders(db, "2026-12-15", { subscriptions, send }),
  ).toBe(0);
  db.rpc.mockResolvedValueOnce({ error: { message: "private" } });
  await expect(
    sendCarReminders(db, "date", { subscriptions, send }),
  ).rejects.toThrow("car_reminder_claim_failed");
  rows = [row];
  complete = { error: { message: "private" } };
  await expect(
    sendCarReminders(db, "date", { subscriptions, send }),
  ).rejects.toThrow("car_reminder_complete_failed");
  db.from.mockImplementationOnce(() => ({
    select: () => ({
      eq: () => ({ eq: () => ({ maybeSingle: async () => ({ error: {} }) }) }),
    }),
  }));
  await expect(
    sendCarReminders(db, "date", { subscriptions, send }),
  ).rejects.toThrow("car_reminder_recheck_failed");
});
it("cleans abandoned private files through Storage before deleting stale metadata", async () => {
  const { cleanupCarDocuments } = await import(
    "../../supabase/functions/_shared/car-reminders"
  );
  db.rpc.mockResolvedValueOnce({ data: [] });
  await cleanupCarDocuments(db);
  db.rpc.mockResolvedValueOnce({ error: {} });
  await expect(cleanupCarDocuments(db)).rejects.toThrow(
    "car_cleanup_candidates_failed",
  );
  const remove = vi.fn(async () => ({ data: [], error: null }));
  db.storage = { from: () => ({ remove }) };
  db.from = vi.fn(() => ({
    delete: () => ({ in: async () => ({ error: null }) }),
  }));
  db.rpc.mockResolvedValueOnce({
    data: [{ storage_path: "car/file.pdf", document_id: "doc" }],
  });
  await cleanupCarDocuments(db);
  expect(remove).toHaveBeenCalledWith(["car/file.pdf"]);
  db.rpc.mockResolvedValueOnce({
    data: [{ storage_path: "car/orphan.pdf", document_id: null }],
  });
  await cleanupCarDocuments(db);
  remove.mockResolvedValueOnce({ error: {} });
  db.rpc.mockResolvedValueOnce({ data: [{ storage_path: "car/file.pdf" }] });
  await expect(cleanupCarDocuments(db)).rejects.toThrow("car_cleanup_failed");
  db.from.mockImplementationOnce(() => ({
    delete: () => ({ in: async () => ({ error: {} }) }),
  }));
  db.rpc.mockResolvedValueOnce({
    data: [{ storage_path: "car/file.pdf", document_id: "doc" }],
  });
  await expect(cleanupCarDocuments(db)).rejects.toThrow(
    "car_cleanup_metadata_failed",
  );
});
