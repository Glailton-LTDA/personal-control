import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCarOverview,
  useCarServices,
  carQueryKey,
} from "../../hooks/useCarMaintenance";
import CarServiceForm from "./CarServiceForm";
import { CarDate, CarDocuments, CarError } from "./CarCareUI";
export default function CarServiceHistory({ user, car, canWrite }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(0),
    [editing, setEditing] = useState(null),
    [expanded, setExpanded] = useState({});
  const q = useCarServices(user.id, car.id, page),
    overview = useCarOverview(user.id, car.id);
  const client = useQueryClient();
  return (
    <section className="car-care-stack">
      <h3>{t("carCare.history_title")}</h3>
      {q.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : q.isError ? (
        <div>
          <CarError error={q.error} />
          <button type="button" onClick={() => q.refetch()}>
            {t("carCare.retry")}
          </button>
        </div>
      ) : (
        <>
          {!q.data.rows.length && <p>{t("carCare.empty_history")}</p>}
          {q.data.rows.map((row) => (
            <article key={row.id} className="glass-card car-care-history">
              <div className="car-care-row">
                <h4>{row.description}</h4>
                <strong>
                  {new Intl.NumberFormat(i18n.language, {
                    style: "currency",
                    currency: "BRL",
                  }).format(row.amount || 0)}
                </strong>
              </div>
              <p>
                <CarDate value={row.service_date} /> ·{" "}
                {t("carCare.km_value", {
                  km: new Intl.NumberFormat(i18n.language).format(
                    row.km_at_service,
                  ),
                })}
              </p>
              {row.workshop && <p>{row.workshop}</p>}
              <details
                onToggle={(e) => {
                  const open = e.currentTarget.open;
                  setExpanded((prev) => ({ ...prev, [row.id]: open }));
                }}
              >
                <summary>{t("carCare.details_notes")}</summary>
                <ul>
                  {row.service_items?.map((part, i) => (
                    <li key={i}>
                      <strong>{part.description}</strong>
                      {part.notes && (
                        <p className="car-care-note">{part.notes}</p>
                      )}
                    </li>
                  ))}
                </ul>
                {row.notes && (
                  <div>
                    <strong>{t("carCare.general_notes")}</strong>
                    <p className="car-care-note">{row.notes}</p>
                  </div>
                )}
                {expanded[row.id] && (
                  <CarDocuments
                    userId={user.id}
                    carId={car.id}
                    serviceId={row.id}
                  />
                )}
              </details>
              {canWrite && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setEditing(row)}
                >
                  {t("carCare.edit_service")}
                </button>
              )}
            </article>
          ))}
          <nav
            className="car-care-wrap"
            aria-label={t("carCare.history_pages")}
          >
            <button
              type="button"
              className="btn-secondary"
              disabled={!page}
              onClick={() => setPage((n) => n - 1)}
            >
              {t("carCare.previous")}
            </button>
            <span>{t("carCare.page", { page: page + 1 })}</span>
            <button
              type="button"
              className="btn-secondary"
              disabled={!q.data.hasMore}
              onClick={() => setPage((n) => n + 1)}
            >
              {t("carCare.next")}
            </button>
          </nav>
        </>
      )}
      {editing && (
        <CarServiceForm
          userId={user.id}
          car={car}
          plans={overview.data?.plans || []}
          entry={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            client.invalidateQueries({
              queryKey: carQueryKey(user.id, car.id),
            });
            client.invalidateQueries({
              queryKey: ["car-notifications", user.id],
            });
          }}
        />
      )}
    </section>
  );
}
