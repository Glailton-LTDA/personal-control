import useDoseToggle from "../../hooks/useDoseToggle";
import TreatmentProgress from "./TreatmentProgress";
import TreatmentTiming from "./TreatmentTiming";
import TreatmentDoseButtons from "./TreatmentDoseButtons";
import HealthActions from "./HealthActions";
import { treatmentDisplayStatus } from "../../lib/treatmentLifecycle";
import React, { useState, useEffect } from "react";
import { Edit, Pill } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  useTreatmentState,
  useTreatmentDetail,
} from "../../hooks/useTreatments";
import { deviceTimeZone, scheduleLabel } from "../../lib/treatmentEngine";
import {
  HealthModal,
  HealthStatus,
  HealthLoading,
  HealthError,
} from "./HealthUI";

export default function TreatmentCard({
  record,
  userId,
  navigate,
  onForm,
  compact = false,
}) {
  const { t, i18n } = useTranslation();
  const dose = useDoseToggle(userId, record.id, {
    amount: record.dose,
    readOnly:
      record.status === "finished" ||
      treatmentDisplayStatus(record) === "period_ended",
  });
  const state = useTreatmentState(userId);
  const [action, setAction] = useState(null);
  const [error, setError] = useState("");
  const editQuery = useTreatmentDetail(
    userId,
    record.id,
    action?.kind === "edit",
  );
  useEffect(() => {
    if (
      action?.kind === "edit" &&
      editQuery.isSuccess &&
      editQuery.data?.medication
    ) {
      setAction(null);
      onForm?.({
        kind: "medications",
        record: {
          ...editQuery.data.medication,
          schedule: editQuery.data.schedule,
        },
      });
    }
  }, [action, editQuery.isSuccess, editQuery.data, onForm]);
  const displayStatus = treatmentDisplayStatus(record);
  const periodEnded = displayStatus === "period_ended";
  const busy = dose.busy || state.isPending;
  const timezone =
    record.schedule?.timezone || record.timezone || deviceTimeZone();
  const date = (value) =>
    value
      ? new Intl.DateTimeFormat(i18n.language, {
          timeZone: timezone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(value))
      : t("health.no_date");
  const slots = record.today?.slots || [];
  const open = (kind, slot) => {
    setError("");
    setAction({
      kind,
      slot,
      requestId: crypto.randomUUID(),
      takenAt: new Date().toISOString(),
    });
  };
  const submit = async () => {
    if (busy) return;
    setError("");
    try {
      await state.mutateAsync({
        medicationId: record.id,
        action: "finish",
        requestId: action.requestId,
        options: { expectedVersion: record.row_version },
      });
      setAction(null);
    } catch (err) {
      setError(err.message);
    }
  };
  const view = () => navigate(`health/medications/${record.id}`);
  return (
    <article
      className={`glass-card health-card health-dose-card health-medication-row ${compact ? "health-medication-compact" : ""}`}
    >
      <header className="health-dose-card-heading">
        <span className="health-medication-icon">
          <Pill size={24} aria-hidden="true" />
        </span>
        <div className="health-grow">
          <button className="health-treatment-link" onClick={() => view()}>
            {record.name}
          </button>
          <HealthStatus status={displayStatus} />
          <p className="health-muted">
            {record.dose} · {scheduleLabel(record.schedule, t)}
          </p>
        </div>
        <HealthActions>
          <button className="btn-secondary" onClick={view}>
            {t("health.view_treatment")}
          </button>
          {onForm && (
            <button
              className="btn-secondary"
              aria-label={t("health.edit_named_treatment", {
                name: record.name,
              })}
              onClick={() => open("edit")}
            >
              <Edit size={18} />
              {t("health.edit_treatment")}
            </button>
          )}
          {record.status !== "finished" && !periodEnded && (
            <button
              className="btn-secondary health-danger"
              disabled={busy}
              onClick={() => open("finish")}
            >
              {t("health.treatment_finish")}
            </button>
          )}
        </HealthActions>
      </header>
      <div className="health-medication-cycle">
        <TreatmentProgress record={record} compact={compact} />
        <TreatmentTiming schedule={record.schedule} compact projectLast={record.status === "active"} />
      </div>
      {periodEnded ? (
        <p className="health-muted health-medication-ended">
          {t("health.period_ended_hint")}
        </p>
      ) : (
        <>
          <section className="health-medication-doses">
            <h3>{t("health.today_doses")}</h3>
            {slots.length ? (
              <TreatmentDoseButtons
                slots={slots}
                timezone={timezone}
                busy={busy}
                readOnly={record.status === "finished"}
                onToggle={dose.toggle}
              />
            ) : (
              <p className="health-muted">{t("health.treatment_no_slots")}</p>
            )}
          </section>
          {!compact && (
            <div className="health-medication-next">
              <span>{t("health.next_dose")}</span>
              <strong>{date(record.next_at)}</strong>
            </div>
          )}
        </>
      )}
      {(error || dose.error) && !action && (
        <p role="alert" className="health-error">
          {t(`health.${error || dose.error}`, {
            defaultValue: t("health.error"),
          })}
        </p>
      )}
      {action?.kind === "edit" && (
        <HealthModal
          title={t("health.edit_treatment")}
          onClose={() => setAction(null)}
        >
          {editQuery.isError ? (
            <HealthError query={editQuery} />
          ) : (
            <HealthLoading />
          )}
        </HealthModal>
      )}
      {action?.kind === "finish" && (
        <HealthModal
          title={t("health.treatment_finish")}
          onClose={() => !busy && setAction(null)}
        >
          <p>
            <strong>{record.name}</strong>
          </p>
          <p>{t("health.finish_impact")}</p>
          {error && (
            <p role="alert" className="health-error">
              {t(`health.${error}`, { defaultValue: t("health.error") })}
            </p>
          )}
          <div className="health-actions">
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => setAction(null)}
            >
              {t("health.cancel")}
            </button>
            <button className="btn-primary" disabled={busy} onClick={submit}>
              {t("health.confirm")}
            </button>
          </div>
        </HealthModal>
      )}
    </article>
  );
}
