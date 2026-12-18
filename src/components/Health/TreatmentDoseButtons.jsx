import React from "react";
import { Check, Clock, Minus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { doseCanToggle } from "../../lib/treatmentPresentation";

const statusKeys = {
  taken: "status_taken",
  skipped: "status_skipped",
  missed: "dose_overdue",
  scheduled: "status_scheduled",
  canceled: "status_cancelled",
};
export default function TreatmentDoseButtons({
  slots = [],
  timezone,
  busy,
  readOnly,
  onToggle,
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="health-dose-buttons">
      {slots.map((slot) => {
        const label = t(`health.${statusKeys[slot.status] || "scheduled"}`);
        const time = new Intl.DateTimeFormat(i18n.language, {
          timeZone: timezone,
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(slot.scheduled_at));
        const Icon =
          slot.status === "taken"
            ? Check
            : slot.status === "skipped"
              ? Minus
              : Clock;
        return (
          <button
            key={slot.scheduled_at}
            type="button"
            className={`health-dose-button health-dose-${slot.status}`}
            disabled={busy || !doseCanToggle(slot, readOnly)}
            aria-label={t("health.dose_at_status", { time, status: label })}
            aria-pressed={slot.status === "taken"}
            onClick={() => onToggle(slot)}
          >
            <span>
              <Icon size={18} aria-hidden="true" />
              <strong>{time}</strong>
            </span>
            {slot.status === "missed" && <small>{label}</small>}
          </button>
        );
      })}
    </div>
  );
}
