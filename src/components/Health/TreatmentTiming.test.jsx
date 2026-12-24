import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import TreatmentTiming from "./TreatmentTiming";
import { treatmentTiming } from "../../lib/treatmentPresentation";
import { buildSlots, scheduleFromTreatment } from "../../lib/treatmentEngine";
import pt from "../../locales/health-pt.json";
import en from "../../locales/health-en.json";
import es from "../../locales/health-es.json";

const translation = vi.hoisted(() => ({ current: null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: translation.current.t, i18n: translation.current }),
}));
const schedule = () => scheduleFromTreatment({
  mode: "interval", timezone: "America/Fortaleza", anchor_date: "2026-12-15",
  anchor_time: "12:00", interval_minutes: 360, duration_kind: "finite", duration_days: 7,
});
beforeEach(async () => {
  translation.current = createInstance();
  await translation.current.init({ lng: "pt", resources: { pt: { translation: pt }, en: { translation: en }, es: { translation: es } } });
});
describe("persisted treatment period and last planned dose", () => {
  it("shows seven 24-hour periods separately from the last of 28 six-hour doses", () => {
    const s = schedule();
    expect(buildSlots(s, s.anchor_at, s.end_exclusive_at)).toHaveLength(28);
    expect(treatmentTiming(s)).toEqual({
      start: "2026-12-15T15:00:00.000Z", startDate: null,
      end: "2026-12-22T15:00:00.000Z", last: "2026-12-22T09:00:00.000Z",
    });
    render(<TreatmentTiming schedule={s} />);
    const panel = screen.getByRole("region", { name: "Datas do tratamento" });
    expect(panel).toHaveTextContent(/22 de dez\. de 2026.*06:00/);
    const end = within(panel).getByText("Fim do período").parentElement;
    expect(end).toHaveTextContent(/22 de dez\. de 2026.*12:00/);
    expect(within(panel).getByText("Início da agenda").parentElement).toHaveTextContent(/15 de dez\. de 2026.*12:00/);
  });
  it("uses server timestamps even when they differ from locally calculated duration", () => {
    const s = { ...schedule(), end_exclusive_at: "2026-12-21T15:00:00Z", last_slot: "2026-12-21T09:00:00Z" };
    expect(treatmentTiming(s)).toMatchObject({ end: s.end_exclusive_at, last: s.last_slot });
    expect(treatmentTiming({ ...s, last_slot: null }).last).toBeNull();
    expect(treatmentTiming({ ...s, last_slot: "invalid" }).last).toBeNull();
  });
  it("projects only the latest revision, excluding doses before its effective start", () => {
    const s = { ...schedule(), effective_from: "2026-12-22T14:00:00Z" };
    expect(treatmentTiming(s).last).toBeNull();
  });
  it("supports the maximum seven-day interval and a shorter, nondivisible period", () => {
    expect(treatmentTiming({ ...schedule(), interval_minutes: 10080 }).last).toBe("2026-12-15T15:00:00.000Z");
    expect(treatmentTiming({ ...schedule(), end_exclusive_at: "2026-12-16T16:00:00Z" }).last).toBe("2026-12-16T15:00:00.000Z");
  });
  it("uses local calendar dates for fixed times across daylight saving time", () => {
    const s = scheduleFromTreatment({ mode: "daily_times", timezone: "America/New_York",
      local_start_date: "2026-03-07", local_times: ["08:00", "20:00"], duration_kind: "finite", duration_days: 3 });
    expect(treatmentTiming(s)).toMatchObject({ start: null, startDate: "2026-03-07", end: "2026-03-10T04:00:00.000Z", last: "2026-03-10T00:00:00.000Z" });
    render(<TreatmentTiming schedule={s} />);
    expect(screen.getByText("Início da agenda").parentElement).toHaveTextContent("7 de mar. de 2026");
    expect(screen.getByText("Última dose prevista").parentElement).toHaveTextContent(/9 de mar\. de 2026.*20:00/);
    expect(screen.getByText("Fim do período").parentElement).toHaveTextContent(/10 de mar\. de 2026.*00:00/);
  });
  it.each([null, {}, { ...schedule(), duration_kind: "continuous" }, { ...schedule(), end_exclusive_at: null }, { ...schedule(), end_exclusive_at: "invalid" }, { ...schedule(), timezone: "invalid" }])(
    "does not invent dates for missing or invalid metadata %j", (s) => {
      expect(treatmentTiming(s)).toBeNull();
      const { container } = render(<TreatmentTiming schedule={s} />);
      expect(container).toBeEmptyDOMElement();
    },
  );
  it("keeps the end visible without pretending there is a last dose or a known start", () => {
    render(<TreatmentTiming schedule={{ ...schedule(), anchor_at: null, last_slot: null }} />);
    expect(screen.getByText("Fim do período")).toBeVisible();
    expect(screen.queryByText("Última dose prevista")).not.toBeInTheDocument();
    expect(screen.queryByText("Início da agenda")).not.toBeInTheDocument();
  });
  it("keeps list timing compact while displaying both end and last dose", () => {
    render(<TreatmentTiming schedule={schedule()} compact />);
    expect(screen.queryByText("Início da agenda")).not.toBeInTheDocument();
    expect(screen.getByText("Fim do período")).toBeVisible();
    expect(screen.getByText("Última dose prevista")).toBeVisible();
  });
  it("does not project an unknown final dose for a paused or manually finished list record", () => {
    expect(treatmentTiming(schedule(), false).last).toBeNull();
    render(<TreatmentTiming schedule={schedule()} projectLast={false} />);
    expect(screen.queryByText("Última dose prevista")).not.toBeInTheDocument();
    expect(screen.getByText("Fim do período")).toBeVisible();
  });
  it.each(["pt", "en", "es"])("translates the timing and calendar contract in %s", async lng => {
    await translation.current.changeLanguage(lng);
    render(<TreatmentTiming schedule={schedule()} />);
    expect(screen.getByText(translation.current.t("health.period_end"))).toBeVisible();
    const keys = ["treatment_timing", "period_end", "last_dose_label", "schedule_start", "period_and_doses_hint", "calendar_doses_on", "calendar_doses_unavailable", "calendar_status_count", "dose_unrecorded", "dose_unrecorded_hint"];
    for (const key of keys) {
      for (const locale of [en, es]) {
        expect(locale.health[key]).toBeTruthy();
        expect((locale.health[key].match(/{{[^}]+}}/g) || []).sort()).toEqual((pt.health[key].match(/{{[^}]+}}/g) || []).sort());
      }
    }
    const label = translation.current.t("health.calendar_status_count", { count: 1000, status: "X" });
    expect(label).toContain(new Intl.NumberFormat(lng).format(1000));
  });
});
