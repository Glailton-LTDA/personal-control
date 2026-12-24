import { describe, it, expect } from "vitest";
import {
  treatmentProgress,
  treatmentDayState,
  doseCanToggle,
  doseDisplayStatus,
  doseCycleActionKey,
  treatmentMonthOffset,
} from "./treatmentPresentation";

const now = Date.parse("2026-12-17T20:00:00Z");
describe("treatment presentation without changing the prescription", () => {
  it("separates elapsed days from the fraction of doses actually taken", () => {
    expect(
      treatmentProgress(
        {
          total_predicted: 12,
          taken_total: 7,
          schedule: {
            duration_kind: "finite",
            duration_days: 4,
            mode: "interval",
            anchor_at: "2026-12-15T06:00:00Z",
          },
        },
        now,
      ),
    ).toMatchObject({ day: 3, duration: 4, total: 12, taken: 7, percent: 58 });
  });
  it("does not fabricate completion for continuous treatment even with an old finite total", () => {
    expect(
      treatmentProgress(
        {
          total_predicted: 12,
          taken_total: 12,
          schedule: { duration_kind: "continuous", duration_days: 4 },
        },
        now,
      ),
    ).toMatchObject({
      continuous: true,
      finite: false,
      percent: null,
      day: null,
    });
  });
  it("keeps ended treatments at the real dose count instead of filling the bar by date", () => {
    expect(
      treatmentProgress(
        {
          total_predicted: 90,
          taken_total: 83,
          schedule: {
            duration_days: 90,
            mode: "interval",
            anchor_at: "2026-01-01T09:00:00Z",
          },
        },
        now,
      ),
    ).toMatchObject({ day: 90, percent: 92, taken: 83 });
  });
  it("identifies a future start rather than showing day one early", () => {
    expect(
      treatmentProgress(
        {
          schedule: {
            duration_days: 7,
            mode: "interval",
            anchor_at: "2026-12-18T09:00:00Z",
          },
        },
        now,
      ).day,
    ).toBe(0);
  });
  it("uses local dates for daily schedules across timezone and daylight changes", () => {
    expect(
      treatmentProgress(
        {
          schedule: {
            duration_days: 7,
            mode: "daily_times",
            local_start_date: "2026-03-07",
            timezone: "America/New_York",
          },
        },
        Date.parse("2026-03-09T03:30:00Z"),
      ).day,
    ).toBe(2);
    expect(
      treatmentProgress(
        {
          starts_on: "2026-12-16",
          timezone: "UTC",
          schedule: { duration_days: 7 },
        },
        now,
      ).day,
    ).toBe(2);
  });
  it.each([undefined, null, 0, -2, "invalid", Infinity, 1.5])(
    "does not invent a percentage for total %s",
    (total) => {
      expect(
        treatmentProgress({ total_predicted: total, taken_total: 3 }, now)
          .percent,
      ).toBeNull();
    },
  );
  it("bounds visual progress while retaining actual counts", () => {
    expect(
      treatmentProgress({ total_predicted: 10, taken_total: 12 }, now),
    ).toMatchObject({ taken: 12, percent: 100 });
    expect(
      treatmentProgress({ total_predicted: 10, taken_total: -1 }, now).percent,
    ).toBe(0);
    expect(
      treatmentProgress({ total_predicted: 10, taken_total: Infinity }, now)
        .taken,
    ).toBe(0);
    expect(
      treatmentProgress(
        {
          schedule: {
            duration_days: 3,
            mode: "daily_times",
            local_start_date: "bad",
          },
        },
        now,
      ).day,
    ).toBeNull();
  });
  it.each([
    [[], "empty"],
    [["canceled"], "empty"],
    [["taken"], "complete"],
    [["taken", "canceled"], "complete"],
    [["taken", "scheduled"], "partial"],
    [["scheduled"], "future"],
    [["missed", "taken"], "pending"],
    [["skipped", "taken"], "skipped"],
    [["skipped", "missed"], "pending"],
  ])(
    "assigns day state %j as %s without turning incomplete days green",
    (statuses, expected) => {
      expect(treatmentDayState(statuses.map((status) => ({ status })))).toBe(
        expected,
      );
    },
  );
  it("defaults an absent day to no doses", () =>
    expect(treatmentDayState()).toBe("empty"));
  it.each(["taken", "skipped", "missed", "scheduled"])(
    "allows an elapsed %s slot",
    (status) => {
      expect(
        doseCanToggle(
          { status, scheduled_at: "2026-12-17T14:00:00Z" },
          false,
          now,
        ),
      ).toBe(true);
    },
  );
  it("blocks canceled, invalid and readonly occurrences", () => {
    for (const slot of [
      { status: "canceled", scheduled_at: "2026-12-17T14:00:00Z" },
      { status: "unknown", scheduled_at: "2026-12-17T14:00:00Z" },
      { status: "missed", scheduled_at: "invalid" },
    ])
      expect(doseCanToggle(slot, false, now)).toBe(false);
    expect(
      doseCanToggle(
        { status: "taken", scheduled_at: "2026-12-17T14:00:00Z" },
        true,
        now,
      ),
    ).toBe(false);
  });
  it("opens the correct month when the weekly strip crosses a month or year", () => {
    expect(treatmentMonthOffset("2027-01-02", "2026-12-30")).toBe(-1);
    expect(treatmentMonthOffset("2026-12-31", "2027-01-01")).toBe(1);
    expect(treatmentMonthOffset("2026-12-17", "2026-12-16")).toBe(0);
  });
});

it("derives the pending state from time without changing explicit records",()=>{
 expect(doseDisplayStatus({status:"scheduled",scheduled_at:"2026-12-17T14:00:00Z"},now)).toBe("missed");
 expect(doseDisplayStatus({status:"missed",scheduled_at:"2026-12-17T22:00:00Z"},now)).toBe("scheduled");
 expect(doseDisplayStatus({status:"scheduled",scheduled_at:new Date(now).toISOString()},now)).toBe("missed");
 for(const status of ["taken","skipped","canceled"]) expect(doseDisplayStatus({status,scheduled_at:"2026-12-17T22:00:00Z"},now)).toBe(status);
 expect(doseCanToggle({status:"scheduled",scheduled_at:"2026-12-17T22:00:00Z"})).toBe(true);
});
it.each([["taken","treatment_mark_not_taken"],["skipped","treatment_reset_dose"],["scheduled","treatment_record_dose"],["missed","treatment_record_dose"]])("provides the next action for %s",(status,key)=>{
 expect(doseCycleActionKey({status})).toBe(`health.${key}`);
});
