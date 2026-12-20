import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Car, MoreHorizontal, Plus, Wrench } from "lucide-react";
import { useCarOverview, carQueryKey } from "../../hooks/useCarMaintenance";
import { carPlanState } from "../../lib/carMaintenance";
import CarServiceForm from "./CarServiceForm";
import CarPlanForm from "./CarPlanForm";
import CarManualForm from "./CarManualForm";
import CarManualImport from "./CarManualImport";
import { CarDate, CarDocument, CarError } from "./CarCareUI";
import "./CarCare.css";

export function CarPlanCard({ plan, canWrite, onRegister }) {
  const { t, i18n } = useTranslation();
  const state = carPlanState(plan);
  const number = (n) => new Intl.NumberFormat(i18n.language).format(n);
  return (
    <article className={`car-care-plan-card car-care-${state.status}`}>
      <div className="car-care-row">
        <h3>{plan.description}</h3>
        <span className="car-care-status">
          {t(`carCare.state_${state.status}`)}
        </span>
      </div>
      {state.status === "unknown" ? (
        <p>{t("carCare.baseline_needed")}</p>
      ) : (
        <>
          <div className="car-care-due">
            {plan.next_km != null && (
              <strong>
                {t("carCare.km_value", { km: number(plan.next_km) })}
              </strong>
            )}
            {plan.next_date && (
              <strong>
                <CarDate value={plan.next_date} />
              </strong>
            )}
          </div>
          <p className="car-care-muted">{t("carCare.first_due")}</p>
        </>
      )}
      {(plan.last_service_date || plan.last_service_km != null) && (
        <p className="car-care-muted">
          {t("carCare.last_service")} <CarDate value={plan.last_service_date} />
          {plan.last_service_km != null && (
            <span>
              {" "}
              · {t("carCare.km_value", { km: number(plan.last_service_km) })}
            </span>
          )}
        </p>
      )}
      {plan.source_page && (
        <small>
          {t("carCare.source_page_value", { page: plan.source_page })}
        </small>
      )}
      {plan.usage_mode && (
        <small>{t(`carCare.usage_${plan.usage_mode}`)}</small>
      )}
      {canWrite && (
        <button
          className="btn-primary"
          type="button"
          onClick={() => onRegister(plan.id)}
        >
          {t("carCare.register_service")}
        </button>
      )}
    </article>
  );
}
export default function CarMaintenancePanel({
  user,
  car,
  cars = [],
  canWrite,
  isOwner,
  onSelect,
  onEdit,
  onShare,
  onArchive,
  onDelete,
  onCarSaved,
  templates = [],
  view = "summary",
  onRevisionCreated,
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const query = useCarOverview(user.id, car.id);
  const [dialog, setDialog] = useState(null),
    [confirmation, setConfirmation] = useState(false);
  const overview = query.data;
  const plans = overview?.plans || [];
  const active = plans.filter((p) => p.enabled);
  const current = {
    ...car,
    current_km: overview?.current_km ?? car.current_km,
  };
  const sorted = [...active].sort(
    (a, b) =>
      ({ overdue: 0, soon: 1, unknown: 2, ok: 3 })[carPlanState(a).status] -
        { overdue: 0, soon: 1, unknown: 2, ok: 3 }[carPlanState(b).status] ||
      (a.next_date || "9999").localeCompare(b.next_date || "9999"),
  );
  const catalog = [
    ...templates.map((row) => row.description),
    ...[
      "oil",
      "air",
      "alignment",
      "brakes",
      "battery",
      "fuel",
      "spark",
      "coolant",
      "belt",
      "transmission",
      "cabin",
    ].map((key) => t(`carCare.catalog_${key}`)),
  ];
  const refresh = () => {
    client.invalidateQueries({ queryKey: carQueryKey(user.id, car.id) });
    client.invalidateQueries({ queryKey: ["car-notifications", user.id] });
  };
  const serviceSaved = (id) => {
    if (dialog?.type === "revision" && onRevisionCreated) {
      setDialog(null);
      client.invalidateQueries({
        queryKey: carQueryKey(user.id, car.id),
        refetchType: "none",
      });
      onRevisionCreated(id);
      return;
    }
    setDialog(null);
    setConfirmation(true);
    refresh();
  };
  return (
    <section className="car-care-workspace">
      {view === "summary" && (
        <>
          <div className="car-care-row car-care-vehicle-heading">
            <div>
              <h2 data-testid="car-name">{car.name}</h2>
              <span className="car-care-muted" data-testid="car-plate">
                {car.plate}
              </span>
            </div>
            {isOwner && (
              <details className="car-care-menu">
                <summary aria-label={t("common.actions")}>
                  <MoreHorizontal size={20} />
                </summary>
                <div>
                  <button type="button" onClick={onEdit}>
                    {t("common.edit")}
                  </button>
                  <button type="button" onClick={onShare}>
                    {t("carCare.share")}
                  </button>
                  <button type="button" onClick={onArchive}>
                    {t(
                      car.is_hidden ? "cars.admin.restore" : "carCare.archive",
                    )}
                  </button>
                  <button type="button" onClick={onDelete}>
                    {t("common.delete")}
                  </button>
                </div>
              </details>
            )}
          </div>
          <div className="car-care-row">
            <Car size={22} />
            <strong data-testid="car-km">
              {t("carCare.km_value", {
                km: new Intl.NumberFormat(i18n.language).format(
                  current.current_km || 0,
                ),
              })}
            </strong>
            {isOwner && (
              <button className="btn-secondary" type="button" onClick={onEdit}>
                {t("carCare.update_km")}
              </button>
            )}
          </div>
          {cars.length > 1 && (
            <label className="car-care-field">
              <span>{t("carCare.select_vehicle")}</span>
              <select
                value={car.id}
                onChange={(e) =>
                  onSelect(cars.find((c) => c.id === e.target.value))
                }
              >
                {cars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {query.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : query.isError ? (
        <div>
          <CarError error={query.error} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => query.refetch()}
          >
            {t("carCare.retry")}
          </button>
        </div>
      ) : (
        <>
          {confirmation && (
            <p role="status" className="car-care-confirmation">
              {t("carCare.saved_revision")}
            </p>
          )}
          <div className="car-care-row">
            <h3>
              {t(
                view === "summary"
                  ? "carCare.next_maintenance"
                  : "carCare.plan_title",
              )}
            </h3>
            {canWrite && (
              <button
                className="btn-secondary"
                type="button"
                onClick={() => setDialog({ type: "plan" })}
              >
                {t("carCare.edit_plan")}
              </button>
            )}
          </div>
          {plans.length > 100 && <p role="alert">{t("carCare.plan_limit")}</p>}
          {!active.length && (
            <div className="car-care-empty">
              <Wrench size={24} />
              <p>{t("carCare.empty_plan")}</p>
              {canWrite && (
                <button
                  className="btn-secondary"
                  type="button"
                  onClick={() => setDialog({ type: "plan" })}
                >
                  {t("carCare.configure_plan")}
                </button>
              )}
            </div>
          )}
          <div className="car-care-cards">
            {sorted.slice(0, view === "summary" ? 3 : 100).map((plan) => (
              <CarPlanCard
                key={plan.id}
                plan={plan}
                canWrite={canWrite}
                onRegister={(id) => setDialog({ type: "service", planId: id })}
              />
            ))}
          </div>
          {canWrite && (
            <div className="car-care-wrap">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setDialog({ type: "revision" })}
              >
                <Plus size={16} />
                {t("carCare.register_revision")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setDialog({ type: "service" })}
              >
                {t("carCare.register_single")}
              </button>
            </div>
          )}
          <div className="car-care-summary-grid">
            <section className="glass-card car-care-manual">
              <h3>{t("carCare.manual_title")}</h3>
              <p className="car-care-muted">
                {t(
                  overview.manuals?.length
                    ? "carCare.manual_attached"
                    : car.manual_url
                      ? "carCare.manual_linked"
                      : "carCare.manual_missing",
                )}
              </p>
              {car.manual_url && (
                <a
                  className="car-care-link"
                  href={car.manual_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("carCare.open_manual")}
                </a>
              )}
              {overview.manuals?.map((doc) => (
                <CarDocument key={doc.id} userId={user.id} document={doc} />
              ))}
              <button
                className="btn-secondary"
                type="button"
                onClick={() => setDialog({ type: "manual" })}
              >
                {t(canWrite ? "carCare.add_manual" : "carCare.view_manuals")}
              </button>
              {canWrite && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setDialog({ type: "manual-import" })}
                >
                  {t("carCare.import_manual_plan")}
                </button>
              )}
            </section>
            <section className="glass-card car-care-total">
              <h3>{t("carCare.total_spent")}</h3>
              <strong>
                {new Intl.NumberFormat(i18n.language, {
                  style: "currency",
                  currency: "BRL",
                }).format(overview.total || 0)}
              </strong>
            </section>
          </div>
        </>
      )}
      {dialog && ["revision", "service"].includes(dialog.type) && (
        <CarServiceForm
          userId={user.id}
          car={current}
          plans={plans}
          kind={dialog.type}
          revisionOnly={dialog.type === "revision"}
          initialPlanId={dialog.planId}
          catalog={catalog}
          onClose={() => setDialog(null)}
          onSaved={serviceSaved}
        />
      )}
      {dialog?.type === "manual-import" && (
        <CarManualImport
          userId={user.id}
          car={current}
          plans={plans}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}
      {dialog?.type === "plan" && (
        <CarPlanForm
          catalog={catalog}
          userId={user.id}
          car={current}
          plans={plans}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}
      {dialog?.type === "manual" && (
        <CarManualForm
          userId={user.id}
          car={current}
          isOwner={isOwner}
          canWrite={canWrite}
          documents={overview?.manuals || []}
          onClose={() => setDialog(null)}
          onSaved={() => {
            refresh();
            onCarSaved();
            setDialog({ type: "plan" });
          }}
        />
      )}
    </section>
  );
}
