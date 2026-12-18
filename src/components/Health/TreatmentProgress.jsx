import React from "react";
import { useTranslation } from "react-i18next";
import { treatmentProgress } from "../../lib/treatmentPresentation";

export default function TreatmentProgress({ record, compact = false }) {
  const { t, i18n } = useTranslation();
  const progress = treatmentProgress(record);
  return (
    <div className={`health-cycle ${compact ? "health-cycle-compact" : ""}`}>
      <div className="health-cycle-heading">
        {progress.day !== null && (
          <span className="health-cycle-day">
            {t(
              progress.day === 0
                ? "health.cycle_not_started"
                : "health.cycle_day",
              { day: progress.day, total: progress.duration },
            )}
          </span>
        )}
        {progress.continuous && (
          <span className="health-cycle-day">
            {t("health.treatment_duration_continuous")}
          </span>
        )}
        {progress.finite && (
          <span className="health-cycle-percent">
            {new Intl.NumberFormat(i18n.language, {
              style: "percent",
              maximumFractionDigits: 0,
            }).format(progress.percent / 100)}
          </span>
        )}
      </div>
      {progress.finite ? (
        <>
          <strong>
            {t("health.dose_progress", {
              taken: progress.taken,
              planned: progress.total,
            })}
          </strong>
          <progress
            aria-label={t("health.dose_progress_label")}
            value={Math.min(progress.taken, progress.total)}
            max={progress.total}
          />
        </>
      ) : !compact && progress.continuous ? (
        <span className="health-muted">
          {t("health.today_progress", {
            taken: record.today?.taken || 0,
            planned: record.today?.planned || 0,
          })}
        </span>
      ) : null}
    </div>
  );
}
