import { createInstance } from "i18next";
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import TreatmentProgress from "./TreatmentProgress";
import TreatmentCalendarGrid, {
  TreatmentCalendarLegend,
} from "./TreatmentCalendarGrid";
import TreatmentDoseButtons from "./TreatmentDoseButtons";
import pt from "../../locales/health-pt.json";
import en from "../../locales/health-en.json";
import es from "../../locales/health-es.json";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, args = {}) =>
      `${key}${args.day !== undefined ? `:${args.day}` : ""}`,
    i18n: { language: "en" },
  }),
}));
describe("treatment progress presentation", () => {
  it("shows a real dose fraction with no required finite schedule metadata", () => {
    render(
      <TreatmentProgress record={{ total_predicted: 12, taken_total: 7 }} />,
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "7");
    expect(screen.getByRole("progressbar")).toHaveAttribute("max", "12");
    expect(screen.getByText("58%")).toBeVisible();
  });
  it("labels starts in the future without advancing the dose bar", () => {
    render(
      <TreatmentProgress
        record={{
          total_predicted: 9,
          taken_total: 0,
          schedule: {
            duration_days: 3,
            mode: "interval",
            anchor_at: "2200-01-01T06:00:00Z",
          },
        }}
      />,
    );
    expect(screen.getByText("health.cycle_not_started:0")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "0");
  });
  it("shows the elapsed day separately from dose progress", () => {
    render(
      <TreatmentProgress
        record={{
          total_predicted: 9,
          taken_total: 1,
          schedule: {
            duration_days: 3,
            mode: "interval",
            anchor_at: "2020-01-01T06:00:00Z",
          },
        }}
      />,
    );
    expect(screen.getByText("health.cycle_day:3")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "1");
  });
  it("renders continuous today counts without a completion percentage", () => {
    render(
      <TreatmentProgress
        record={{
          schedule: { duration_kind: "continuous" },
          total_predicted: 10,
          taken_total: 10,
          today: { taken: 1, planned: 2 },
        }}
      />,
    );
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      screen.getByText("health.treatment_duration_continuous"),
    ).toBeVisible();
    expect(screen.getByText("health.today_progress")).toBeVisible();
  });
  it("keeps compact continuous cards free of a second daily count", () => {
    render(
      <TreatmentProgress
        compact
        record={{ schedule: { duration_kind: "continuous" } }}
      />,
    );
    expect(screen.queryByText("health.today_progress")).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});
it("colors calendar days by all active doses, supports month padding and selection", () => {
  const onSelect = vi.fn();
  const days = ["taken", "scheduled", "missed", "skipped", "canceled"].map(
    (status, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, "0")}`,
      slots: [{ status }],
    }),
  );
  days.push({
    date: "2026-12-06",
    slots: [{ status: "taken" }, { status: "scheduled" }],
  });
  const { container } = render(
    <>
      <TreatmentCalendarGrid
        days={days}
        from="2026-12-01"
        to="2026-12-31"
        selected="2026-12-06"
        onSelect={onSelect}
      />
      <TreatmentCalendarLegend />
    </>,
  );
  expect(screen.getAllByRole("button")).toHaveLength(31);
  expect(container.querySelectorAll("[data-day-state=complete]")).toHaveLength(
    1,
  );
  expect(container.querySelectorAll("[data-day-state=partial]")).toHaveLength(
    1,
  );
  expect(container.querySelectorAll("[data-day-state=future]")).toHaveLength(1);
  fireEvent.click(container.querySelector("[data-day-state=partial]"));
  expect(onSelect).toHaveBeenCalledWith("2026-12-06");
});
it("renders a neutral weekly strip for absent or canceled-only days", () => {
  const { container } = render(
    <TreatmentCalendarGrid
      week
      from="2026-12-14"
      to="2026-12-20"
      days={[{ date: "2026-12-15", slots: null }]}
      onSelect={vi.fn()}
    />,
  );
  expect(container.querySelectorAll("[data-day-state=empty]")).toHaveLength(7);
});
it("uses icon and text states for skipped, canceled and unknown slots", () => {
  const { container } = render(
    <TreatmentDoseButtons
      timezone="UTC"
      slots={["skipped", "canceled", "unknown"].map((status, i) => ({
        status,
        scheduled_at: `2020-01-01T0${i}:00:00Z`,
      }))}
      onToggle={vi.fn()}
    />,
  );
  expect(container.querySelector(".health-dose-canceled")).toBeDisabled();
  expect(container.querySelector(".health-dose-unknown")).toBeDisabled();
  expect(container.querySelector(".health-dose-skipped")).toBeEnabled();
});
it("keeps the new labels and placeholders equivalent in all three languages", async () => {
  const keys = [
    "cycle_day",
    "cycle_not_started",
    "dose_progress",
    "dose_progress_label",
    "today_progress",
    "treatment_evolution",
    "regularity",
    ...["complete", "partial", "pending", "skipped", "future", "empty"].map(
      (state) => `day_${state}`,
    ),
  ];
  for (const [lng, resource] of Object.entries({ pt, en, es })) {
    const instance = createInstance();
    await instance.init({
      lng,
      resources: { [lng]: { translation: resource.health } },
      interpolation: { escapeValue: false },
    });
    const formatted = instance.t("dose_progress", {
      taken: 1000,
      planned: 12000,
    });
    expect(formatted).toContain(new Intl.NumberFormat(lng).format(1000));
    expect(formatted).toContain(new Intl.NumberFormat(lng).format(12000));
  }
  for (const key of keys)
    for (const locale of [pt, en, es]) {
      expect(locale.health[key]).toBeTruthy();
      expect((locale.health[key].match(/{{[^}]+}}/g) || []).sort()).toEqual(
        (pt.health[key].match(/{{[^}]+}}/g) || []).sort(),
      );
    }
});
