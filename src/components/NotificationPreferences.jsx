import React, { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNotificationPreferences } from "../hooks/useNotificationPreferences";
import {
  NOTIFICATION_TYPES,
  notificationOffsetLabel as offsetLabel,
  notificationPreferencesKey,
  saveNotificationPreferences,
} from "../lib/notificationPreferences";

export default function NotificationPreferences({ userId }) {
  const { t } = useTranslation();
  const query = useNotificationPreferences(userId);
  const client = useQueryClient();
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const save = useMutation({
    mutationFn: (patch) => saveNotificationPreferences(userId, patch),
    onSuccess: (value) => {
      if (alive.current) {
        client.setQueryData(notificationPreferencesKey(userId), value);
      }
    },
  });
  if (!userId) return null;
  const value = query.data;
  const disabled = query.isPending || query.isError || save.isPending;
  return (
    <section
      className="app-notification-preferences"
      data-testid="notification-account-preferences"
      aria-label={t("pushPrefs.title")}
    >
      <h4>{t("pushPrefs.title")}</h4>
      <p>{t("pushPrefs.scope")}</p>
      {query.isPending
        ? <p role="status">{t("push.state_loading")}</p>
        : query.isError
        ? (
          <div role="alert">
            <p>{t("pushPrefs.load_error")}</p>
            <button className="btn-secondary" onClick={() => query.refetch()}>
              {t("push.retry")}
            </button>
          </div>
        )
        : (
          <>
            <fieldset disabled={disabled} className="notification-type-options">
              <legend>{t("pushPrefs.types")}</legend>
              {Object.entries(NOTIFICATION_TYPES).map(([kind, field]) => (
                <label className="app-push-privacy-label" key={kind}>
                  <input
                    type="checkbox"
                    checked={value[field]}
                    onChange={(event) =>
                      save.mutate({ [field]: event.target.checked })}
                  />
                  <span>{t(`pushPrefs.type_${kind}`)}</span>
                </label>
              ))}
            </fieldset>
            <details className="notification-default-options">
              <summary>{t("pushPrefs.defaults")}</summary>
              <p>{t("pushPrefs.medical_defaults_hint")}</p>
              <fieldset disabled={disabled}>
                <label className="notification-default-field">
                  <span>{t("pushPrefs.medication_advance")}</span>
                  <select
                    value={value.default_medication_reminder_minutes}
                    onChange={(event) =>
                      save.mutate({
                        default_medication_reminder_minutes: Number(
                          event.target.value,
                        ),
                      })}
                  >
                    {[
                      ...new Set([
                        0,
                        5,
                        10,
                        15,
                        30,
                        60,
                        value.default_medication_reminder_minutes,
                      ]),
                    ].sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>{offsetLabel(t, n)}</option>
                    ))}
                  </select>
                </label>
                {["appointments", "exams"].map((kind) => {
                  const field = kind === "appointments"
                    ? "default_appointment_reminders"
                    : "default_exam_reminders";
                  const selected = value[field];
                  return (
                    <fieldset
                      key={kind}
                      className="notification-offset-options"
                    >
                      <legend>{t(`pushPrefs.type_${kind}`)}</legend>
                      {[...new Set([0, 120, 1440, ...selected])].sort((a, b) =>
                        a - b
                      ).map((n) => (
                        <label className="app-push-privacy-label" key={n}>
                          <input
                            type="checkbox"
                            checked={selected.includes(n)}
                            disabled={(selected.length === 1 &&
                              selected.includes(n)) ||
                              (selected.length >= 4 && !selected.includes(n))}
                            onChange={(event) =>
                              save.mutate({
                                [field]: event.target.checked
                                  ? [...selected, n]
                                  : selected.filter((item) =>
                                    item !== n
                                  ),
                              })}
                          />
                          <span>{offsetLabel(t, n)}</span>
                        </label>
                      ))}
                    </fieldset>
                  );
                })}
                <label className="notification-default-field">
                  <span>{t("pushPrefs.finance_advance")}</span>
                  <select
                    value={value.finance_reminder_days}
                    onChange={(event) => save.mutate({
                      finance_reminder_days: Number(event.target.value),
                    })}
                  >
                    {[
                      ...new Set([
                        0,
                        1,
                        2,
                        3,
                        5,
                        7,
                        14,
                        30,
                        value.finance_reminder_days,
                      ]),
                    ].sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>
                        {n === 0
                          ? t("pushPrefs.on_due_date")
                          : t("pushPrefs.days", { count: n })}
                      </option>
                    ))}
                  </select>
                </label>
                <p>{t("pushPrefs.finance_defaults_hint")}</p>
              </fieldset>
            </details>
            <p role="status">
              {t(
                save.isPending
                  ? "push.saving"
                  : save.isSuccess
                  ? "pushPrefs.saved"
                  : "pushPrefs.auto_save",
              )}
            </p>
            {save.isError && (
              <div role="alert">
                <p>{t("pushPrefs.save_error")}</p>
                <button
                  className="btn-secondary"
                  onClick={() => save.mutate(save.variables)}
                >
                  {t("push.retry")}
                </button>
              </div>
            )}
          </>
        )}
    </section>
  );
}
