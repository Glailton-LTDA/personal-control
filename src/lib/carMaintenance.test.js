import { it, expect } from "vitest";
import {
  carDate,
  carToday,
  carInteger,
  carMoney,
  carManualUrl,
  carServicePayload,
  carPlanPayload,
  carPlanState,
  carErrorKey,
} from "./carMaintenance";
const form = {
  kind: "revision",
  date: "2026-12-15",
  km: "48600",
  amount: "650,00",
  description: "Synthetic revision",
  notes: " General ",
  workshop: " Synthetic ",
};
const item = {
  selected: true,
  description: " Oil ",
  notes: " Item ",
  plan_id: "plan",
};
it("validates local calendar dates, leap years and bounded integers without coercing blanks", () => {
  expect(carDate("2028-02-29")).toBe(true);
  for (const v of [
    "2026-02-29",
    "2026-13-01",
    "2026-01-32",
    null,
    "1899-01-01",
    "2201-01-01",
  ])
    expect(carDate(v)).toBe(false);
  expect(carToday(new Date(2026, 0, 2))).toBe("2026-01-02");
  expect(carInteger("0")).toBe(0);
  for (const v of ["", null, 1.5, "-1", "5000001", "1e2", Infinity])
    expect(() => carInteger(v)).toThrow("invalid_number");
});
it.each([
  ["", "0.00"],
  ["0", "0.00"],
  ["650,5", "650.50"],
  ["1.234,56", "1234.56"],
  ["1,234.56", "1234.56"],
  ["0.01", "0.01"],
])("preserves exact cents for %s", (v, result) =>
  expect(carMoney(v)).toBe(result),
);
it.each([
  "-1",
  "650.001",
  "1e2",
  "R$ 10",
  "1,2,3",
  "9999999999",
  "1.2.3,45",
  "12,34.56",
])("rejects invalid money %s", (v) =>
  expect(() => carMoney(v)).toThrow("invalid_amount"),
);
it("accepts HTTPS manual links without credentials and normalizes empty input", () => {
  expect(carManualUrl("")).toBeNull();
  expect(carManualUrl(" https://example.test/manual.pdf ")).toBe(
    "https://example.test/manual.pdf",
  );
  for (const u of [
    "javascript:alert(1)",
    "http://example.test",
    "https://user:secret@example.test",
    "not a URL",
  ])
    expect(() => carManualUrl(u)).toThrow("invalid_url");
});
it("records only selected services, per-item and general comments, and optional recurrence", () => {
  const p = carServicePayload(form, [
    item,
    { selected: false, description: "Not performed" },
  ]);
  expect(p).toMatchObject({
    km: 48600,
    amount: "650.00",
    workshop: "Synthetic",
    notes: "General",
    items: [{ description: "Oil", notes: "Item", plan_id: "plan" }],
  });
  const recurring = carServicePayload(
    { ...form, edit: true, expected_updated_at: "version" },
    [
      {
        ...item,
        plan_id: null,
        include_plan: true,
        interval_km: "10000",
        interval_months: "12",
      },
    ],
  );
  expect(recurring).toMatchObject({
    edit: true,
    expected_updated_at: "version",
    items: [
      expect.objectContaining({
        include_plan: true,
        interval_km: 10000,
        interval_months: 12,
      }),
    ],
  });
  expect(() =>
    carServicePayload(form, [{ ...item, plan_id: null, include_plan: true }]),
  ).toThrow("interval_required");
});
it("rejects empty, repeated or oversized service submissions and invalid dates/text", () => {
  for (const items of [
    [],
    [item, { ...item, description: "oil" }],
  ])
    expect(() => carServicePayload(form, items)).toThrow("choose_services");
  expect(() => carServicePayload({ ...form, date: "wrong" }, [item])).toThrow(
    "invalid_date",
  );
  expect(() =>
    carServicePayload({ ...form, notes: "x".repeat(4001) }, [item]),
  ).toThrow("invalid_text");
  expect(() => carServicePayload(form, [{ ...item, description: "" }])).toThrow(
    "invalid_text",
  );
  expect(() =>
    carServicePayload(form, [{ ...item, notes: "x".repeat(4001) }]),
  ).toThrow("invalid_text");
});
it("validates plans including time-only and mileage-only intervals, source page and unknown baseline", () => {
  const p = {
    id: "id",
    car_id: "car",
    description: "Oil",
    interval_months: 12,
    reference_km: "",
    reference_date: "",
    source_page: "",
  };
  expect(carPlanPayload([p])[0]).toMatchObject({
    interval_km: null,
    interval_months: 12,
    reference_date: null,
    reference_km: null,
    source_page: null,
    enabled: true,
    reminders_enabled: true,
  });
  expect(
    carPlanPayload([
      {
        ...p,
        interval_months: "",
        interval_km: 10000,
        reference_date: "2026-01-01",
        reference_km: 0,
        source_page: 47,
        enabled: false,
        reminders_enabled: false,
      },
    ])[0],
  ).toMatchObject({
    interval_km: 10000,
    reference_km: 0,
    source_page: 47,
    enabled: false,
    reminders_enabled: false,
  });
  for (const values of [[], Array(101).fill(p)])
    expect(() => carPlanPayload(values)).toThrow("plan_limit");
  expect(() => carPlanPayload([p, p])).toThrow("invalid_text");
  expect(() => carPlanPayload([{ ...p, description: " " }])).toThrow(
    "invalid_text",
  );
  expect(() => carPlanPayload([{ ...p, interval_months: "" }])).toThrow(
    "interval_required",
  );
  for (const months of [180, 360])
    expect(
      carPlanPayload([{ ...p, interval_months: months }])[0].interval_months,
    ).toBe(months);
  for (const months of [0, -1, 361, 1.5])
    expect(() =>
      carPlanPayload([{ ...p, interval_months: String(months) }]),
    ).toThrow("invalid_number");
  expect(() =>
    carPlanPayload([{ ...p, reference_date: "2026-02-30" }]),
  ).toThrow("invalid_date");
});
it.each([
  [{}, "unknown"],
  [{ next_km: 1000, current_km: 2000 }, "overdue"],
  [{ next_km: 1000, current_km: 1000 }, "soon"],
  [{ next_km: 10000, current_km: 0 }, "ok"],
  [{ next_date: "2026-12-14" }, "overdue"],
  [{ next_date: "2026-12-29" }, "soon"],
  [{ next_date: "2027-01-01" }, "ok"],
  [{ next_km: 10000, current_km: 0, next_date: "2026-12-14" }, "overdue"],
])("applies whichever comes first for %j", (plan, state) =>
  expect(carPlanState(plan, "2026-12-15").status).toBe(state),
);
it("only exposes allowlisted error keys", () => {
  expect(carErrorKey(new Error("carCare.file_invalid"))).toBe(
    "carCare.file_invalid",
  );
  for (const e of [
    undefined,
    new Error("private payload"),
    new Error("carCare.private"),
  ])
    expect(carErrorKey(e)).toBe("carCare.error");
});

it("does not claim a maintenance is up to date when one configured baseline is missing", () => {
  expect(
    carPlanState(
      { interval_months: 12, next_km: 50000, current_km: 40000 },
      "2026-12-15",
    ).status,
  ).toBe("unknown");
  expect(
    carPlanState({ interval_km: 10000, next_date: "2027-06-01" }, "2026-12-15")
      .status,
  ).toBe("unknown");
  expect(
    carPlanState(
      { interval_months: 12, next_km: 40000, current_km: 45000 },
      "2026-12-15",
    ).status,
  ).toBe("overdue");
});

it("allows an empty revision only in the explicit revision workflow and preserves per-item plan matching intent", () => {
  const form = {
    kind: "revision",
    date: "2026-12-15",
    km: "60000",
    amount: "850.10",
    description: "Revision",
    notes: "",
    workshop: "",
  };
  expect(
    carServicePayload(form, [], { allowEmptyRevision: true }).items,
  ).toEqual([]);
  expect(() => carServicePayload(form, [])).toThrow("choose_services");
  expect(() =>
    carServicePayload({ ...form, kind: "service" }, [], {
      allowEmptyRevision: true,
    }),
  ).toThrow("choose_services");
  expect(
    carServicePayload(form, [
      { description: "Oil", selected: true, match_plan: true },
    ]).items[0],
  ).toMatchObject({ description: "Oil", match_plan: true });
});

it("accepts the entire 37-item catalogue and rejects oversized text payloads instead of counting items", () => {
  const items = Array.from({ length: 37 }, (_, i) => ({
    ...item,
    description: `Service ${i}`,
  }));
  expect(carServicePayload(form, items).items).toHaveLength(37);
  expect(() =>
    carServicePayload(
      form,
      items.map((row) => ({ ...row, notes: "x".repeat(4000) })),
    ),
  ).toThrow("revision_limit");
});
