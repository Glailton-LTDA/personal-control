import React, { useId } from "react";
import { Check, Clock, Minus, Circle, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { addDays } from "../../lib/treatmentEngine";
import { treatmentDayState } from "../../lib/treatmentPresentation";

const icons = {
  complete: Check,
  partial: Circle,
  pending: Clock,
  skipped: X,
  future: Clock,
  empty: Minus,
};
export function TreatmentCalendarLegend() {
  const { t } = useTranslation();
  return (
    <div className="health-calendar-legend">
      {["complete", "partial", "pending", "skipped", "future", "empty"].map(
        (state) => {
          const Icon = icons[state];
          return (
            <span className={`health-legend-${state}`} key={state}>
              <Icon size={14} aria-hidden="true" />
              {t(`health.day_${state}`)}
            </span>
          );
        },
      )}
    </div>
  );
}
export default function TreatmentCalendarGrid({
  days = [],
  from,
  to,
  selected,
  onSelect,
  week = false,
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const dateFormatter = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const weekdayFormatter = new Intl.DateTimeFormat(i18n.language, {
    weekday: "short",
    timeZone: "UTC",
  });
  const label = (date) => dateFormatter.format(new Date(`${date}T12:00:00Z`));
  const weekday = (date) =>
    weekdayFormatter.format(new Date(`${date}T12:00:00Z`));
  const count = week ? 7 : Number(to.slice(-2));
  const lookup = new Map(days.map((day) => [day.date, day.slots || []]));
  return (
    <div
      className={week ? "health-treatment-week" : "health-treatment-calendar"}
    >
      {!week && (
        <>
          {Array.from({ length: 7 }, (_, n) => (
            <span key={`heading-${n}`} className="health-calendar-weekday">
              {weekday(addDays("2026-11-01", n))}
            </span>
          ))}
          {Array.from(
            { length: new Date(`${from}T12:00:00Z`).getUTCDay() },
            (_, n) => (
              <span key={`blank-${n}`} />
            ),
          )}
        </>
      )}
      {Array.from({ length: count }, (_, n) => {
        const day = addDays(from, n),
          slots = lookup.get(day) || [],
          state = treatmentDayState(slots),
          Icon = icons[state];
        const description = `${id}-${day}`;
        return (
          <button
            type="button"
            key={day}
            className={`health-day-${state}`}
            data-day-state={state}
            aria-pressed={day === selected}
            aria-label={
              week
                ? label(day)
                : t("health.calendar_day_summary", {
                    date: label(day),
                    planned: slots.filter((slot) => slot.status !== "canceled")
                      .length,
                    taken: slots.filter((slot) => slot.status === "taken")
                      .length,
                  })
            }
            aria-describedby={description}
            onClick={() => onSelect(day)}
          >
            {week && <span>{weekday(day)}</span>}
            <strong>{Number(day.slice(-2))}</strong>
            <Icon size={15} aria-hidden="true" />
            <span id={description} className="health-sr-only">
              {t(`health.day_${state}`)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
