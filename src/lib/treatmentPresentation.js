import { buildSlots, formatLocalDate, isValidTimeZone } from "./treatmentEngine";

// Display the persisted cutoff, never reconstruct it from date-only ends_on.
// Lists omit last_slot: project only the final eight days of the latest schedule
// (the longest supported interval is seven days). No network requests.
export function treatmentTiming(schedule, projectLast = true) {
  if (
    !schedule ||
    schedule.duration_kind !== "finite" ||
    !isValidTimeZone(schedule.timezone)
  ) return null;
  const end = Date.parse(schedule.end_exclusive_at);
  if (!Number.isFinite(end)) return null;
  let last = schedule.last_slot || null;
  if (projectLast && !("last_slot" in schedule)) {
    const slots = buildSlots(schedule, end - 8 * 86400000, end);
    last = slots.length ? new Date(slots.at(-1)).toISOString() : null;
  }
  return {
    end: schedule.end_exclusive_at,
    last: Number.isFinite(Date.parse(last)) ? last : null,
    start: schedule.mode === "interval" ? schedule.anchor_at : null,
    startDate: schedule.mode === "daily_times" ? schedule.local_start_date : null,
  };
}

// Presentation only: schedules, lifecycle and dose totals remain server-owned.
export function treatmentProgress(record, now = Date.now()) {
  const schedule = record.schedule;
  const total = Number(record.total_predicted);
  const rawTaken = Number(record.taken_total);
  const taken = Number.isFinite(rawTaken)
    ? Math.max(0, Math.trunc(rawTaken))
    : 0;
  const finite =
    schedule?.duration_kind !== "continuous" &&
    Number.isSafeInteger(total) &&
    total > 0;
  const duration = Number(schedule?.duration_days);
  let day = null;
  if (
    Number.isInteger(duration) &&
    duration > 0 &&
    schedule?.duration_kind !== "continuous"
  ) {
    const anchor = Date.parse(schedule.anchor_at);
    const start = schedule.local_start_date || record.starts_on;
    let elapsed;
    if (schedule.mode === "interval" && Number.isFinite(anchor)) {
      elapsed = Math.floor((now - anchor) / 86400000);
    } else if (start) {
      const today = formatLocalDate(
        now,
        schedule.timezone || record.timezone || "UTC",
      );
      elapsed = Math.round((Date.parse(today) - Date.parse(start)) / 86400000);
    }
    if (Number.isFinite(elapsed))
      day = Math.max(0, Math.min(duration, elapsed + 1));
  }
  return {
    finite,
    total: finite ? total : null,
    taken,
    percent: finite ? Math.min(100, Math.round((taken / total) * 100)) : null,
    continuous: schedule?.duration_kind === "continuous",
    day,
    duration,
  };
}

export function treatmentDayState(slots = []) {
  const active = slots.filter((slot) => slot.status !== "canceled");
  if (!active.length) return "empty";
  if (active.every((slot) => slot.status === "taken")) return "complete";
  if (active.some((slot) => slot.status === "missed")) return "pending";
  if (active.some((slot) => slot.status === "skipped")) return "skipped";
  if (active.some((slot) => slot.status === "taken")) return "partial";
  return "future";
}

export function doseDisplayStatus(slot, now = Date.now()) {
  if (["scheduled", "missed"].includes(slot.status)) {
    return Date.parse(slot.scheduled_at) > now ? "scheduled" : "missed";
  }
  return slot.status;
}

export function doseCycleActionKey(slot) {
  if (slot.status === "taken") return "health.treatment_mark_not_taken";
  if (slot.status === "skipped") return "health.treatment_reset_dose";
  return "health.treatment_record_dose";
}

export function doseCanToggle(slot, readOnly = false) {
  return (
    !readOnly &&
    ["taken", "skipped", "missed", "scheduled"].includes(slot.status) &&
    Number.isFinite(Date.parse(slot.scheduled_at))
  );
}

export function treatmentMonthOffset(today, selectedDay) {
  const [year, month] = today.split("-").map(Number);
  const [selectedYear, selectedMonth] = selectedDay.split("-").map(Number);
  return (selectedYear - year) * 12 + selectedMonth - month;
}
