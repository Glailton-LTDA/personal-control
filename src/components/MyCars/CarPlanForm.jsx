import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import AppModal from "../AppModal";
import ActionBar from "../ui/ActionBar";
import { CAR_MAX_INTERVAL_MONTHS } from "../../lib/carMaintenance";
import { saveCarPlan } from "../../lib/carData";
import { CarError, CarField } from "./CarCareUI";
export default function CarPlanForm({
  userId,
  car,
  plans = [],
  catalog = [],
  onClose,
  onSaved,
}) {
  const { t } = useTranslation();
  const empty = () => ({
    id: crypto.randomUUID(),
    description: "",
    interval_km: "",
    interval_months: "",
    reference_date: "",
    reference_km: "",
    source_page: "",
    enabled: true,
    reminders_enabled: true,
  });
  const [rows, setRows] = useState(() =>
    plans.length
      ? plans.map((p) => ({
          ...p,
          interval_km: p.interval_km ?? "",
          interval_months: p.interval_months ?? "",
          reference_date: p.reference_date || "",
          reference_km: p.reference_km ?? "",
          source_page: p.source_page ?? "",
        }))
      : [empty()],
  );
  const [error, setError] = useState(null),
    [busy, setBusy] = useState(false);
  const flight = useRef(false),
    persisted = useRef(new Set(plans.map((row) => row.id)));
  const patch = (id, values) =>
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...values } : row)),
    );
  return (
    <AppModal
      title={t("carCare.edit_plan")}
      closeLabel={t("common.close")}
      onClose={() => !busy && onClose()}
      className="car-care-modal"
    >
      <form
        className="car-care-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (flight.current) return;
          flight.current = true;
          setBusy(true);
          setError(null);
          try {
            await saveCarPlan(userId, car.id, rows);
            onSaved();
          } catch (err) {
            setError(err);
          } finally {
            flight.current = false;
            setBusy(false);
          }
        }}
      >
        <p className="car-care-muted">{t("carCare.plan_review_hint")}</p>
        <datalist id="car-plan-service-names">
          {[...new Set(catalog)].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <fieldset disabled={busy} className="car-care-stack">
          {rows.map((row) => (
            <details
              key={row.id}
              open={row.enabled}
              className="car-care-plan-edit"
            >
              <summary>{row.description || t("carCare.new_plan_item")}</summary>
              <CarField label={t("carCare.service")}>
                <input
                  maxLength={160}
                  required
                  list="car-plan-service-names"
                  value={row.description}
                  onChange={(e) =>
                    patch(row.id, { description: e.target.value })
                  }
                />
              </CarField>
              <div className="car-care-two">
                <CarField label={t("carCare.interval_km")}>
                  <input
                    type="number"
                    min="1"
                    max="1000000"
                    value={row.interval_km}
                    onChange={(e) =>
                      patch(row.id, { interval_km: e.target.value })
                    }
                  />
                </CarField>
                <CarField label={t("carCare.interval_months")}>
                  <input
                    type="number"
                    min="1"
                    max={CAR_MAX_INTERVAL_MONTHS}
                    value={row.interval_months}
                    onChange={(e) =>
                      patch(row.id, { interval_months: e.target.value })
                    }
                  />
                </CarField>
              </div>
              <p className="car-care-muted">{t("carCare.baseline_hint")}</p>
              <div className="car-care-two">
                <CarField label={t("carCare.last_date")}>
                  <input
                    type="date"
                    value={row.reference_date}
                    onChange={(e) =>
                      patch(row.id, { reference_date: e.target.value })
                    }
                  />
                </CarField>
                <CarField label={t("carCare.last_km")}>
                  <input
                    type="number"
                    min="0"
                    max="5000000"
                    value={row.reference_km}
                    onChange={(e) =>
                      patch(row.id, { reference_km: e.target.value })
                    }
                  />
                </CarField>
              </div>
              <CarField label={t("carCare.source_page")}>
                <input
                  type="number"
                  min="1"
                  max="10000"
                  value={row.source_page}
                  onChange={(e) =>
                    patch(row.id, { source_page: e.target.value })
                  }
                />
              </CarField>
              <div className="car-care-wrap">
                {row.usage_mode && <small>{t(`carCare.usage_${row.usage_mode}`)}</small>}
                <label className="car-care-check">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) =>
                      patch(row.id, { enabled: e.target.checked })
                    }
                  />
                  {t("carCare.plan_enabled")}
                </label>
                <label className="car-care-check">
                  <input
                    type="checkbox"
                    checked={row.reminders_enabled}
                    onChange={(e) =>
                      patch(row.id, { reminders_enabled: e.target.checked })
                    }
                  />
                  {t("carCare.reminders_enabled")}
                </label>
              </div>
              <button
                type="button"
                className="car-care-link"
                onClick={() =>
                  persisted.current.has(row.id)
                    ? patch(row.id, { enabled: false })
                    : setRows((prev) =>
                        prev.filter((item) => item.id !== row.id),
                      )
                }
              >
                {t("carCare.remove_plan_item")}
              </button>
            </details>
          ))}
          <button
            type="button"
            className="btn-secondary"
            disabled={rows.length >= 100}
            onClick={() => setRows((prev) => [...prev, empty()])}
          >
            {t("carCare.add_service")}
          </button>
        </fieldset>
        <CarError error={error} />
        <ActionBar busy={busy}>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={onClose}
          >
            {t("common.cancel")}
          </button>
          <button className="btn-primary" disabled={busy}>
            {t(busy ? "common.saving" : "carCare.confirm_plan")}
          </button>
        </ActionBar>
      </form>
    </AppModal>
  );
}
