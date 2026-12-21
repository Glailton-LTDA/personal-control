import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { treatmentTiming } from "../../lib/treatmentPresentation";

export default function TreatmentTiming({ schedule, compact = false, projectLast = true }) {
  const { t, i18n } = useTranslation();
  const timing = useMemo(() => treatmentTiming(schedule, projectLast), [schedule, projectLast]);
  if (!timing) return null;
  const date = (value) => new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium", timeStyle: "short", timeZone: schedule.timezone,
  }).format(new Date(value));
  const start = timing.start && Number.isFinite(Date.parse(timing.start))
    ? date(timing.start)
    : timing.startDate && /^\d{4}-\d{2}-\d{2}$/.test(timing.startDate)
      ? new Intl.DateTimeFormat(i18n.language, {
        dateStyle: "medium", timeZone: "UTC",
      }).format(new Date(`${timing.startDate}T12:00:00Z`))
      : null;
  return (
    <section
      className={`health-treatment-timing ${compact ? "health-treatment-timing-compact" : ""}`}
      aria-label={t("health.treatment_timing")}
    >
      {timing.last && (
        <div className="health-treatment-last-planned">
          <span>{t("health.last_dose_label")}</span>
          <strong>{date(timing.last)}</strong>
        </div>
      )}
      <dl>
        {!compact && start && (
          <div>
            <dt>{t("health.schedule_start")}</dt>
            <dd>{start}</dd>
          </div>
        )}
        <div>
          <dt>{t("health.period_end")}</dt>
          <dd>{date(timing.end)}</dd>
        </div>
      </dl>
    </section>
  );
}
