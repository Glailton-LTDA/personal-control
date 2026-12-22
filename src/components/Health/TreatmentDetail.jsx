import useDoseToggle from "../../hooks/useDoseToggle";
import TreatmentProgress from "./TreatmentProgress";
import TreatmentTiming from "./TreatmentTiming";
import TreatmentDoseButtons from "./TreatmentDoseButtons";
import TreatmentCalendarGrid, {
  TreatmentCalendarLegend,
} from "./TreatmentCalendarGrid";
import {
  doseCanToggle,
  doseCycleActionKey,
  doseDisplayStatus,
  treatmentMonthOffset,
} from "../../lib/treatmentPresentation";
import { treatmentDisplayStatus } from "../../lib/treatmentLifecycle";
import HealthActions from "./HealthActions";
import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  Check,
  Edit,
  FileText,
  History,
  Pause,
  Play,
  X,
  Pill,
  Clock,
  Minus,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  useTreatmentDetail,
  useTreatmentCalendar,
  useTreatmentHistory,
  useTreatmentState,
  useRecordDose,
} from "../../hooks/useTreatments";
import {
  addDays,
  deviceTimeZone,
  formatLocalDate,
  formatLocalTime,
  localInstant,
  scheduleLabel,
} from "../../lib/treatmentEngine";
import HealthDocuments from "./HealthDocuments";
import {
  HealthEmpty,
  HealthError,
  HealthLoading,
  HealthModal,
  HealthStatus,
} from "./HealthUI";

const STATUS = {
  scheduled: "scheduled",
  missed: "dose_overdue",
  taken: "status_taken",
  skipped: "status_skipped",
  canceled: "status_cancelled",
};

export default function TreatmentDetail({
  userId,
  medicationId,
  navigate,
  onForm,
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState("summary");
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState(null);
  const dayPanel = useRef(null);
  const [filter, setFilter] = useState("all");
  const [cursors, setCursors] = useState([null]);
  const [recording, setRecording] = useState(null);
  const [stateAction, setStateAction] = useState(null);
  const [error, setError] = useState("");
  const detail = useTreatmentDetail(userId, medicationId);
  const medication = detail.data?.medication;
  const schedule = detail.data?.schedule;
  const stats = detail.data?.stats;
  const timezone =
    schedule?.timezone || medication?.timezone || deviceTimeZone() || "UTC";
  const today = formatLocalDate(Date.now(), timezone);
  const month = new Date(today.slice(0, 7) + "-01T12:00:00Z");
  month.setUTCMonth(month.getUTCMonth() + monthOffset);
  const start = month.toISOString().slice(0, 10);
  const end = new Date(
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0, 12),
  )
    .toISOString()
    .slice(0, 10);
  const calendar = useTreatmentCalendar(
    userId,
    medicationId,
    tab === "summary" ? addDays(today, -6) : start,
    tab === "summary" ? today : end,
    detail.isSuccess && tab !== "history" && tab !== "documents",
  );
  const history = useTreatmentHistory(
    userId,
    medicationId,
    { filter, cursorAt: cursors.at(-1) || undefined },
    detail.isSuccess && tab === "history",
  );
  const state = useTreatmentState(userId);
  const record = useRecordDose(userId);
  const dose = useDoseToggle(userId, medicationId, {
    amount: medication?.dose,
  });
  const busy = state.isPending || record.isPending || dose.busy;
  const date = (value, timeOnly = false) =>
    new Intl.DateTimeFormat(
      i18n.language,
      timeOnly
        ? { hour: "2-digit", minute: "2-digit", timeZone: timezone }
        : { dateStyle: "medium", timeStyle: "short", timeZone: timezone },
    ).format(new Date(value));
  const localDateLabel = (value) =>
    new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(value + "T12:00:00Z"));
  const openDose = (slot) => {
    setError("");
    const actual = slot.taken_at
      ? new Date(slot.taken_at).getTime()
      : Date.now();
    setRecording({
      scheduledAt: slot.scheduled_at,
      status: slot.status === "skipped" ? "skipped" : "taken",
      takenLocal: `${formatLocalDate(actual, timezone)}T${formatLocalTime(actual, timezone)}`,
      amount: slot.amount || slot.planned_amount || medication.dose,
      reason:
        slot.reason === "retroactive_at_creation"
          ? t("health.retroactive_dose_reason")
          : slot.reason || "",
      expectedVersion: slot.record_version || 0,
      requestId: crypto.randomUUID(),
    });
  };
  const submitDose = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    const [day, time] = recording.takenLocal.split("T");
    const instant = localInstant(day, time, timezone);
    if (recording.status === "taken" && instant == null) {
      setError("invalid_local_time");
      return;
    }
    try {
      await record.mutateAsync({
        medicationId,
        scheduledAt: recording.scheduledAt,
        status: recording.status,
        requestId: recording.requestId,
        options: {
          takenAt:
            recording.status === "taken"
              ? new Date(instant).toISOString()
              : null,
          amount: recording.amount,
          reason: recording.reason,
          expectedVersion: recording.expectedVersion,
        },
      });
      setRecording(null);
    } catch (err) {
      setError(err.message);
    }
  };
  const changeState = async () => {
    setError("");
    try {
      await state.mutateAsync({
        medicationId,
        action: stateAction.action,
        requestId: stateAction.requestId,
        options: { expectedVersion: medication.row_version },
      });
      setStateAction(null);
    } catch (err) {
      setError(err.message);
    }
  };
  const renderSlot = (slot) => {
    const status = doseDisplayStatus(slot);
    const SlotIcon = status === "taken" ? Check : status === "skipped" ? Minus : status === "canceled" ? X : Clock;
    const descriptionId = `dose-${medicationId}-${slot.scheduled_at}`;
    return (
      <li
        key={slot.scheduled_at}
        className={`glass-card health-card health-treatment-slot health-treatment-slot-cycle health-treatment-slot-${status}`}
      >
        <button
          type="button"
          className="health-dose-entry"
          disabled={busy || !doseCanToggle(slot)}
          aria-label={t(doseCanToggle(slot) ? doseCycleActionKey(slot) : `health.${STATUS[status] || "scheduled"}`)}
          aria-describedby={`${descriptionId} ${descriptionId}-status`}
          onClick={() => dose.toggle(slot)}
        >
          <span className="health-grow">
            <strong id={descriptionId}>{date(slot.scheduled_at)}</strong>
            <span id={`${descriptionId}-status`} className={`health-status health-status-${status}`}>
              <SlotIcon size={14} aria-hidden="true" />
              {t(`health.${STATUS[status] || "scheduled"}`)}
            </span>
            {slot.taken_at && (
              <span className="health-muted">
                {t("health.taken_at")}: {date(slot.taken_at)}
              </span>
            )}
            {(slot.amount || slot.planned_amount) && (
              <small>{slot.amount || slot.planned_amount}</small>
            )}
            {slot.reason === "retroactive_at_creation" && (
              <span className="health-muted">{t("health.retroactive_dose_reason")}</span>
            )}
          </span>
          {doseCanToggle(slot) && (
            <span className="health-dose-next-label">{t(doseCycleActionKey(slot))}</span>
          )}
        </button>
        {doseCanToggle(slot) && (
          <div className="health-slot-actions health-cycle-menu">
            <HealthActions>
              <button
                className="btn-secondary"
                disabled={busy}
                onClick={() => openDose(slot)}
              >
                <Edit size={16} />
                {t("health.edit")}
              </button>
            </HealthActions>
          </div>
        )}
      </li>
    );
  };
  if (detail.isLoading) return <HealthLoading />;
  if (detail.isError) return <HealthError query={detail} />;
  if (!medication) return <HealthEmpty />;
  const displayStatus = treatmentDisplayStatus(medication);
  const periodEnded = displayStatus === "period_ended";
  const days = calendar.data?.days || [];
  const activeDay = selectedDay >= start && selectedDay <= end
    ? selectedDay
    : today >= start && today <= end ? today : start;
  const chosen = days.find((day) => day.date === activeDay);
  const regularity = stats?.due_recent
    ? Math.round((stats.taken_due / stats.due_recent) * 100)
    : null;
  return (
    <section className="health-section health-treatment-detail">
      <button
        className="btn-secondary health-back"
        onClick={() => navigate("health/medications")}
      >
        <ArrowLeft size={18} />
        {t("health.back")}
      </button>
      <header className="health-row health-treatment-header">
        <span className="health-medication-icon">
          <Pill size={26} aria-hidden="true" />
        </span>
        <div className="health-grow">
          <h2>{medication.name}</h2>
          <HealthStatus status={displayStatus} />
          <p className="health-muted">
            {medication.dose} · {scheduleLabel(schedule, t)}
          </p>
        </div>
        <HealthActions>
          {medication.status !== "finished" && !periodEnded && (
            <>
              <button
                className="btn-secondary"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setStateAction({
                    action: medication.status === "paused" ? "resume" : "pause",
                    requestId: crypto.randomUUID(),
                  });
                }}
              >
                {medication.status === "paused" ? (
                  <Play size={18} />
                ) : (
                  <Pause size={18} />
                )}
                {t(
                  medication.status === "paused"
                    ? "health.treatment_resume"
                    : "health.treatment_pause",
                )}
              </button>
              <button
                className="btn-secondary health-danger"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setStateAction({
                    action: "finish",
                    requestId: crypto.randomUUID(),
                  });
                }}
              >
                <X size={18} />
                {t("health.treatment_finish")}
              </button>
            </>
          )}
          <button
            className="btn-secondary"
            disabled={busy}
            onClick={() =>
              onForm?.({
                kind: "medications",
                record: { ...medication, schedule },
              })
            }
          >
            <Edit size={18} />
            {t("health.edit_treatment")}
          </button>
        </HealthActions>
      </header>
      {periodEnded && (
        <p className="health-muted">{t("health.period_ended_hint")}</p>
      )}
      <TreatmentTiming schedule={schedule} />
      {(error || dose.error) && !recording && !stateAction && (
        <p role="alert" className="health-error">
          {t(`health.${error || dose.error}`, {
            defaultValue: t("health.error"),
          })}
        </p>
      )}
      <nav className="health-tabs" aria-label={t("health.summary")}>
        {[
          ["summary", Check],
          ["calendar", Calendar],
          ["history", History],
          ["documents", FileText],
        ].map(([key, Icon]) => (
          <button
            key={key}
            className={tab === key ? "active" : ""}
            aria-current={tab === key ? "page" : undefined}
            onClick={() => setTab(key)}
          >
            {React.createElement(Icon, { size: 16 })}
            {t(
              key === "documents"
                ? "health.documents"
                : `health.treatment_${key}`,
            )}
          </button>
        ))}
      </nav>
      {tab === "summary" && (
        <div className="health-treatment-summary-layout">
          <section className="glass-card health-card health-treatment-evolution">
            <h3>{t("health.treatment_evolution")}</h3>
            <TreatmentProgress
              record={{
                ...medication,
                schedule,
                total_predicted: stats?.total_predicted,
                taken_total: stats?.taken_total,
                today: {
                  planned: detail.data.today?.length || 0,
                  taken: (detail.data.today || []).filter(
                    (slot) => slot.status === "taken",
                  ).length,
                },
              }}
            />
            <details className="health-regularity">
              <summary>{t("health.regularity")}</summary>
              {schedule?.duration_kind === "finite" && (
                <p className="health-muted health-treatment-period-hint">
                  {t("health.period_and_doses_hint")}
                </p>
              )}
              <dl className="health-treatment-metrics">
                {[
                  ["treatment_taken", stats?.taken_total, "taken"],
                  ["treatment_skipped", stats?.skipped_total, "skipped"],
                  ["treatment_overdue", stats?.overdue, "missed"],
                ].map(([key, value, status]) => (
                  <div key={key} className={`health-metric-${status}`}>
                    <dt>{t(`health.${key}`)}</dt>
                    <dd>{value || 0}</dd>
                  </div>
                ))}
              </dl>
              <p>
                {regularity == null
                  ? t("health.no_elapsed_doses")
                  : t("health.regularity_percent", { percent: regularity })}
              </p>
              <small className="health-muted">
                {t("health.regularity_window")}
              </small>
            </details>
          </section>
          <section className="glass-card health-card health-treatment-today">
            <h3>{t("health.today_doses")}</h3>
            <p className="health-muted">{localDateLabel(today)}</p>
            {detail.data.today?.length ? (
              <TreatmentDoseButtons
                slots={detail.data.today}
                timezone={timezone}
                busy={busy}
                onToggle={dose.toggle}
              />
            ) : (
              <p>{t("health.treatment_no_slots")}</p>
            )}
            <div className="health-next-highlight">
              <Clock size={20} aria-hidden="true" />
              <div>
                <span>{t("health.next_dose")}</span>
                <strong>
                  {detail.data.next?.[0]
                    ? date(detail.data.next[0].scheduled_at)
                    : t("health.treatment_no_slots")}
                </strong>
              </div>
            </div>
          </section>
          <section className="glass-card health-card health-treatment-week-panel">
            <h3>{t("health.last_seven_days")}</h3>
            {calendar.isLoading ? (
              <HealthLoading />
            ) : calendar.isError ? (
              <HealthError query={calendar} />
            ) : (
              <>
                <TreatmentCalendarGrid
                  week
                  days={days}
                  from={addDays(today, -6)}
                  to={today}
                  selected={today}
                  onSelect={(day) => {
                    setSelectedDay(day);
                    setTab("calendar");
                    setMonthOffset(treatmentMonthOffset(today, day));
                  }}
                />
                <TreatmentCalendarLegend />
              </>
            )}
          </section>
          <details className="glass-card health-card health-treatment-information">
            <summary>{t("health.treatment_information")}</summary>
            <dl>
              {medication.starts_on && (
                <div>
                  <dt>{t("health.starts_on")}</dt>
                  <dd>{localDateLabel(medication.starts_on)}</dd>
                </div>
              )}
              {medication.ends_on && !schedule?.end_exclusive_at && (
                <div>
                  <dt>{t("health.ends_on")}</dt>
                  <dd>{localDateLabel(medication.ends_on)}</dd>
                </div>
              )}
            </dl>
            <p>{t("health.timezone_snapshot", { timezone })}</p>
            {schedule?.anchor_at && (
              <p>
                {t("health.first_dose", { date: date(schedule.anchor_at) })}
              </p>
            )}
            {medication.notes && (
              <p className="health-text">{medication.notes}</p>
            )}
            <button
              className="btn-secondary"
              onClick={() => setTab("documents")}
            >
              <FileText size={18} />
              {t("health.documents")}
            </button>
          </details>
        </div>
      )}
      {tab === "calendar" && (
        <div className="health-treatment-columns">
          <section className="glass-card health-card">
            <div className="health-row">
              <button
                className="btn-secondary"
                aria-label={t("health.previous_month")}
                onClick={() => {
                  setMonthOffset((value) => value - 1);
                  setSelectedDay(null);
                }}
              >
                ‹
              </button>
              <h3 className="health-grow">
                {new Intl.DateTimeFormat(i18n.language, {
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                }).format(month)}
              </h3>
              <button
                className="btn-secondary"
                aria-label={t("health.next_month")}
                onClick={() => {
                  setMonthOffset((value) => value + 1);
                  setSelectedDay(null);
                }}
              >
                ›
              </button>
            </div>
            {calendar.isLoading ? (
              <HealthLoading />
            ) : calendar.isError ? (
              <HealthError query={calendar} />
            ) : (
              <>
                <TreatmentCalendarGrid
                  days={days}
                  from={start}
                  to={end}
                  selected={activeDay}
                  onSelect={(day) => {
                    setSelectedDay(day);
                    if (window.matchMedia("(max-width: 900px)").matches) {
                      dayPanel.current?.scrollIntoView({ block: "start", behavior: "auto" });
                    }
                  }}
                />
                <TreatmentCalendarLegend />
              </>
            )}
          </section>
          <section
            ref={dayPanel}
            className="health-section health-calendar-day-details"
            aria-label={t("health.calendar_doses_on", { date: localDateLabel(activeDay) })}
            aria-busy={calendar.isLoading || calendar.isFetching || false}
          >
            <h3>{t("health.calendar_doses_on", { date: localDateLabel(activeDay) })}</h3>
            {calendar.isLoading ? (
              <p role="status">{t("health.loading")}</p>
            ) : calendar.isError ? (
              <p>{t("health.calendar_doses_unavailable")}</p>
            ) : chosen?.slots?.length ? (
              <>
                <div className="health-calendar-day-counts">
                  {["taken", "scheduled", "missed", "skipped", "canceled"].map((status) => {
                    const count = chosen.slots.filter((slot) => slot.status === status).length;
                    return count > 0 && (
                      <span key={status} className={`health-status health-status-${status}`}>
                        {t("health.calendar_status_count", { count, status: t(`health.${STATUS[status]}`) })}
                      </span>
                    );
                  })}
                </div>
                {chosen.slots.some((slot) => slot.status === "missed") && (
                  <p className="health-muted">{t("health.dose_unrecorded_hint")}</p>
                )}
                <ul className="health-list">{chosen.slots.map(renderSlot)}</ul>
              </>
            ) : (
              <p>{t("health.treatment_no_slots")}</p>
            )}
          </section>
        </div>
      )}
      {tab === "history" && (
        <section className="health-section health-dose-history">
          <h3>{t("health.treatment_history")}</h3>
          <label className="health-field health-history-filter">
            <span>{t("health.status")}</span>
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setCursors([null]);
              }}
            >
              {[
                "all",
                "taken",
                "skipped",
                "missed",
                "scheduled",
                "canceled",
              ].map((value) => (
                <option key={value} value={value}>
                  {t(
                    value === "all" ? "health.all" : `health.${STATUS[value]}`,
                  )}
                </option>
              ))}
            </select>
          </label>
          {history.isLoading ? (
            <HealthLoading />
          ) : history.isError ? (
            <HealthError query={history} />
          ) : history.data?.rows?.length ? (
            <ul className="health-list">{history.data.rows.map(renderSlot)}</ul>
          ) : (
            <HealthEmpty />
          )}
          <div className="health-actions">
            <button
              className="btn-secondary"
              disabled={cursors.length === 1 || history.isLoading}
              onClick={() => setCursors((values) => values.slice(0, -1))}
            >
              {t("health.previous")}
            </button>
            <span>{t("health.page", { page: cursors.length })}</span>
            <button
              className="btn-secondary"
              disabled={!history.data?.has_more || history.isLoading}
              onClick={() =>
                setCursors((values) => [...values, history.data.next_cursor_at])
              }
            >
              {t("health.next")}
            </button>
          </div>
        </section>
      )}
      {tab === "documents" && (
        <HealthDocuments
          userId={userId}
          parent={{ field: "medication_id", id: medicationId }}
        />
      )}
      {recording && (
        <HealthModal
          title={t("health.treatment_record_dose")}
          onClose={() => !busy && setRecording(null)}
        >
          <form className="health-form" onSubmit={submitDose}>
            <p>
              {medication.name} · {medication.dose}
            </p>
            <p>
              {t("health.scheduled_at")}:{" "}
              <strong>{date(recording.scheduledAt)}</strong>
            </p>
            <fieldset disabled={busy} className="health-form-grid">
              <label className="health-field">
                <span>{t("health.status")}</span>
                <select
                  value={recording.status}
                  onChange={(e) =>
                    setRecording({
                      ...recording,
                      status: e.target.value,
                      requestId: crypto.randomUUID(),
                    })
                  }
                >
                  <option value="taken">{t("health.status_taken")}</option>
                  <option value="skipped">{t("health.status_skipped")}</option>
                </select>
              </label>
              {recording.status === "taken" && (
                <label className="health-field">
                  <span>{t("health.taken_at")}</span>
                  <input
                    type="datetime-local"
                    required
                    value={recording.takenLocal}
                    onChange={(e) =>
                      setRecording({
                        ...recording,
                        takenLocal: e.target.value,
                        requestId: crypto.randomUUID(),
                      })
                    }
                  />
                </label>
              )}
              <label className="health-field">
                <span>{t("health.amount")}</span>
                <input
                  maxLength={255}
                  value={recording.amount}
                  onChange={(e) =>
                    setRecording({
                      ...recording,
                      amount: e.target.value,
                      requestId: crypto.randomUUID(),
                    })
                  }
                />
              </label>
              <label className="health-field">
                <span>{t("health.dose_reason")}</span>
                <input
                  maxLength={1000}
                  value={recording.reason}
                  onChange={(e) =>
                    setRecording({
                      ...recording,
                      reason: e.target.value,
                      requestId: crypto.randomUUID(),
                    })
                  }
                />
              </label>
            </fieldset>
            {error && (
              <p role="alert" className="health-error">
                {t(`health.${error}`, { defaultValue: t("health.error") })}
              </p>
            )}
            <footer className="health-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => setRecording(null)}
              >
                {t("health.cancel")}
              </button>
              <button className="btn-primary" disabled={busy}>
                {t("health.save")}
              </button>
            </footer>
          </form>
        </HealthModal>
      )}
      {stateAction && (
        <HealthModal
          title={t(`health.treatment_${stateAction.action}`)}
          onClose={() => !busy && setStateAction(null)}
        >
          <p>
            {t(
              stateAction.action === "resume"
                ? "health.resume_impact"
                : "health.finish_impact",
            )}
          </p>
          {error && (
            <p role="alert" className="health-error">
              {t(`health.${error}`, { defaultValue: t("health.error") })}
            </p>
          )}
          <div className="health-actions">
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => setStateAction(null)}
            >
              {t("health.cancel")}
            </button>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={changeState}
            >
              {t("health.confirm")}
            </button>
          </div>
        </HealthModal>
      )}
    </section>
  );
}
