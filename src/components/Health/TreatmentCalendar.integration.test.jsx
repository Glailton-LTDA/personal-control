import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TreatmentDetail from "./TreatmentDetail";
import * as service from "../../lib/treatments";

vi.mock("react-i18next", () => ({ useTranslation: () => ({
  t: (key, args) => args?.date ? `${key}:${args.date}` : key,
  i18n: { language: "en" },
}) }));
vi.mock("../../lib/treatments", () => ({
  saveTreatment: vi.fn(), treatmentState: vi.fn(), recordDose: vi.fn(), undoDose: vi.fn(),
  listTreatments: vi.fn(), treatmentDashboard: vi.fn(), treatmentDetail: vi.fn(),
  treatmentCalendar: vi.fn(), treatmentHistory: vi.fn(), refreshReminders: vi.fn(), TREATMENT_PAGE_SIZE: 20,
}));
vi.mock("./HealthDocuments", () => ({ default: () => null }));
const now = Date.parse("2026-12-20T20:00:00Z");
let taken, skipped, futureState, version;
const missed = "2026-12-20T12:00:00Z";
const slots = () => [
  { status: "skipped", scheduled_at: "2026-12-20T00:00:00Z", record_version: 3 },
  { status: "taken", scheduled_at: "2026-12-20T06:00:00Z", taken_at: "2026-12-20T06:04:00Z", record_version: 1 },
  { status: taken ? "taken" : skipped ? "skipped" : "missed", scheduled_at: missed, taken_at: taken ? new Date(now).toISOString() : null, record_version: taken || skipped ? version : 0, planned_amount: "1 tablet" },
  { status: futureState || "scheduled", scheduled_at: "2026-12-20T23:00:00Z", taken_at: futureState === "taken" ? new Date(now).toISOString() : null, record_version: futureState ? version : 0 },
];
const detail = () => ({
  medication: { id: "m1", name: "Synthetic", dose: "1 tablet", status: "active", period_ended: false, timezone: "UTC", row_version: 2, ends_on: "2026-12-21" },
  schedule: { mode: "interval", timezone: "UTC", duration_kind: "finite", duration_days: 7, interval_minutes: 360,
    anchor_at: "2026-12-15T12:00:00Z", end_exclusive_at: "2026-12-22T12:00:00Z", last_slot: "2026-12-22T06:00:00Z" },
  today: slots(), next: [], stats: { total_predicted: 28, taken_total: taken ? 22 : 21 },
});
const setup = (userId = "owner") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  const view = render(<TreatmentDetail userId={userId} medicationId="m1" navigate={vi.fn()} />, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...view, client };
};
const openCalendar = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "health.treatment_calendar" }));
  return screen.findByRole("region", { name: "health.calendar_doses_on:Dec 20, 2026" });
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  taken = false; skipped = false; futureState = null; version = 0;
  service.treatmentDetail.mockImplementation(async () => ({ data: detail() }));
  service.treatmentCalendar.mockImplementation(async (_user, _id, from) => ({ data: { days: from.startsWith("2026-12") ? [{ date: "2026-12-20", slots: slots() }] : [] } }));
  service.treatmentHistory.mockResolvedValue({ data: { rows: [], has_more: false } });
  service.recordDose.mockImplementation(async (_user, _med, at, status) => { if(at.endsWith("23:00:00Z")) futureState=status; else {taken=status==="taken";skipped=status==="skipped";} version++; return { data: { row_version: version } }; });
  service.undoDose.mockImplementation(async (_user, _med, at) => { if(at.endsWith("23:00:00Z")) futureState=null; else {taken=false;skipped=false;} version++; return { data: { undone: true } }; });
});
describe("selected calendar date with real query hooks", () => {
  it("lists every status, selects other dates locally and updates a dose and undo with one click", async () => {
    setup();
    const panel = await openCalendar();
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(4));
    expect(within(panel).getByText("health.status_taken")).toBeVisible();
    expect(within(panel).getByText("health.status_skipped")).toBeVisible();
    expect(within(panel).getByText("health.dose_overdue")).toBeVisible();
    expect(within(panel).getByText("health.scheduled")).toBeVisible();
    expect(within(panel).getByText(/health.taken_at/)).toHaveTextContent(/6:04/);
    expect(within(panel).getByText("health.dose_unrecorded_hint")).toBeVisible();
    const reads = service.treatmentCalendar.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "health.calendar_day_summary:Dec 19, 2026" }));
    expect(screen.getByRole("region", { name: "health.calendar_doses_on:Dec 19, 2026" })).toHaveTextContent("health.treatment_no_slots");
    fireEvent.click(screen.getByRole("button", { name: "health.calendar_day_summary:Dec 20, 2026" }));
    expect(service.treatmentCalendar).toHaveBeenCalledTimes(reads);
    fireEvent.click(within(within(panel).getAllByRole("listitem")[2]).getByRole("button", { name: "health.treatment_record_dose" }));
    await waitFor(() => expect(within(panel).queryByText("health.dose_overdue")).not.toBeInTheDocument());
    expect(service.recordDose).toHaveBeenCalledTimes(1);
    expect(service.recordDose).toHaveBeenCalledWith("owner", "m1", missed, "taken", expect.objectContaining({
      amount: "1 tablet", expectedVersion: 0, takenAt: "2026-12-20T20:00:00.000Z", p_request_id: expect.any(String),
    }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const recorded = within(panel).getAllByRole("listitem")[2];
    fireEvent.click(within(recorded).getByRole("button", { name: "health.treatment_mark_not_taken" }));
    await waitFor(() => expect(within(recorded).getByText("health.status_skipped")).toBeVisible());
    expect(service.recordDose).toHaveBeenLastCalledWith("owner","m1",missed,"skipped",expect.objectContaining({expectedVersion:1,takenAt:null}));
    fireEvent.click(within(recorded).getByRole("button", { name: "health.treatment_reset_dose" }));
    await waitFor(() => expect(within(panel).getByText("health.dose_overdue")).toBeVisible());
    expect(service.undoDose).toHaveBeenCalledWith("owner", "m1", missed, 2, expect.any(String));
    expect(service.treatmentHistory).not.toHaveBeenCalled();
    const future = within(panel).getAllByRole("listitem")[3];
    expect(within(future).getByRole("button",{name:"health.treatment_record_dose"})).toBeEnabled();
  });
  it("uses the new month's first day, never an old selected date, across the year boundary", async () => {
    setup(); await openCalendar();
    fireEvent.click(screen.getByRole("button", { name: "health.next_month" }));
    const panel = screen.getByRole("region", { name: "health.calendar_doses_on:Jan 1, 2027" });
    await waitFor(() => expect(panel).toHaveTextContent("health.treatment_no_slots"));
    expect(panel.querySelectorAll("li")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "health.calendar_day_summary:Jan 1, 2027" })).toHaveAttribute("aria-pressed", "true");
    expect(service.treatmentCalendar).toHaveBeenLastCalledWith("owner", "m1", "2027-01-01", "2027-01-31");
  });
  it("does not present failed or pending queries as a day without scheduled doses", async () => {
    let reject;
    service.treatmentCalendar.mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
    setup(); const panel = await openCalendar();
    expect(panel).toHaveAttribute("aria-busy", "true");
    expect(within(panel).queryByText("health.treatment_no_slots")).not.toBeInTheDocument();
    service.treatmentCalendar.mockResolvedValue({ error: "not_found_or_forbidden" });
    reject(new Error("not_found_or_forbidden"));
    expect(await within(panel).findByText("health.calendar_doses_unavailable")).toBeVisible();
    expect(within(panel).queryByText("health.treatment_no_slots")).not.toBeInTheDocument();
    service.treatmentCalendar.mockResolvedValue({ data: { days: [{ date: "2026-12-20", slots: slots() }] } });
    fireEvent.click(screen.getByRole("button", { name: "health.retry" }));
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(4));
  });
  it("keeps the selected day and records unchanged on a version conflict", async () => {
    service.recordDose.mockResolvedValue({ error: "version_conflict" });
    setup(); const panel = await openCalendar();
    fireEvent.click(await within((await within(panel).findAllByRole("listitem"))[2]).findByRole("button", { name: "health.treatment_record_dose" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("health.version_conflict");
    expect(within(panel).getByText("health.dose_overdue")).toBeVisible();
    expect(service.recordDose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("keeps historical registration available after the period ends", async () => {
    service.treatmentDetail.mockImplementation(async () => { const data = detail(); data.medication.period_ended = true; return { data }; });
    setup(); const panel = await openCalendar();
    fireEvent.click(await within((await within(panel).findAllByRole("listitem"))[2]).findByRole("button", { name: "health.treatment_record_dose" }));
    await waitFor(() => expect(service.recordDose).toHaveBeenCalledTimes(1));
    expect(service.treatmentState).not.toHaveBeenCalled();
  });
  it("makes no calls without an authenticated owner", () => {
    setup(null);
    expect(screen.queryByText("Synthetic")).not.toBeInTheDocument();
    expect(service.treatmentDetail).not.toHaveBeenCalled();
    expect(service.treatmentCalendar).not.toHaveBeenCalled();
    expect(service.treatmentHistory).not.toHaveBeenCalled();
  });
  it("brings the selected day's doses into view on narrow screens without a new query", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true });
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    setup(); const panel = await openCalendar();
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(4));
    const reads = service.treatmentCalendar.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "health.calendar_day_summary:Dec 19, 2026" }));
    expect(scroll).toHaveBeenCalledWith({ block: "start", behavior: "auto" });
    expect(service.treatmentCalendar).toHaveBeenCalledTimes(reads);
  });
  it("does not repeat a legacy date-only end that would conflict with the exact cutoff", async () => {
    setup();
    fireEvent.click(await screen.findByText("health.treatment_information"));
    expect(screen.queryByText("health.ends_on")).not.toBeInTheDocument();
    expect(screen.getByText("health.period_end").parentElement).toHaveTextContent(/Dec 22, 2026.*12:00/);
  });
});

it("cycles a future card back to scheduled while recording only a real actual time", async()=>{
 setup();const panel=await openCalendar();
 await waitFor(()=>expect(within(panel).getAllByRole("listitem")).toHaveLength(4));
 const future=within(panel).getAllByRole("listitem")[3];
 fireEvent.click(within(future).getByRole("button",{name:"health.treatment_record_dose"}));
 await waitFor(()=>expect(within(future).getByText("health.status_taken")).toBeVisible());
 expect(service.recordDose).toHaveBeenLastCalledWith("owner","m1","2026-12-20T23:00:00Z","taken",expect.objectContaining({takenAt:"2026-12-20T20:00:00.000Z",expectedVersion:0}));
 fireEvent.click(within(future).getByRole("button",{name:"health.treatment_mark_not_taken"}));
 await waitFor(()=>expect(within(future).getByText("health.status_skipped")).toBeVisible());
 fireEvent.click(within(future).getByRole("button",{name:"health.treatment_reset_dose"}));
 await waitFor(()=>expect(within(future).getByText("health.scheduled")).toBeVisible());
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
