import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { carQueryKey } from "../../hooks/useCarMaintenance";
import { carToday } from "../../lib/carMaintenance";
import { CarDate, CarError, CarField } from "./CarCareUI";
export default function CarLegacyHistory({ userId, carId, canWrite }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [open, setOpen] = useState(false),
    [page, setPage] = useState(0),
    [editing, setEditing] = useState(null),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const q = useQuery({
    queryKey: [...carQueryKey(userId, carId), "legacy", page],
    enabled: Boolean(open && userId && carId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
    queryFn: async () => {
      const r = await supabase
        .from("car_maintenance")
        .select("id,description,km_milestone,amount,service_date,status,notes")
        .eq("car_id", carId)
        .order("km_milestone", { ascending: false })
        .order("id", { ascending: false })
        .range(page * 20, page * 20 + 20);
      if (r.error) throw new Error("carCare.error");
      return {
        rows: (r.data || []).slice(0, 20),
        hasMore: r.data?.length > 20,
      };
    },
  });
  const save = async (row, patch) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await supabase
        .from("car_maintenance")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("car_id", carId)
        .select("id");
      if (r.error || !r.data?.length) throw new Error("carCare.error");
      setEditing(null);
      client.invalidateQueries({ queryKey: carQueryKey(userId, carId) });
      client.invalidateQueries({ queryKey: ["car-notifications", userId] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details
      className="car-care-legacy"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t("carCare.legacy_history")}</summary>
      {open && (
        <div className="car-care-stack">
          <p className="car-care-muted">{t("carCare.legacy_hint")}</p>
          <CarError error={error} />
          {q.isPending ? (
            <p role="status">{t("common.loading")}</p>
          ) : q.isError ? (
            <CarError error={q.error} />
          ) : (
            <>
              {!q.data.rows.length && <p>{t("carCare.empty_history")}</p>}
              {q.data.rows.map((row) => (
                <article className="glass-card car-care-history" key={row.id}>
                  <h4>{row.description}</h4>
                  <p>
                    {t("carCare.km_value", { km: row.km_milestone })} ·{" "}
                    <CarDate value={row.service_date} />
                  </p>
                  <span>
                    {t(
                      `cars.revisions.${row.status === "DONE" ? "status_done" : row.status === "SKIPPED" ? "status_ignored" : "status_pending"}`,
                    )}
                  </span>
                  {row.notes && <p className="car-care-note">{row.notes}</p>}
                  {canWrite && (
                    <>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => {
                          setEditing(row.id);
                          setNote(row.notes || "");
                        }}
                      >
                        {t("carCare.edit_notes")}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => {
                          const status =
                            row.status === "DONE"
                              ? "SKIPPED"
                              : row.status === "SKIPPED"
                                ? "PENDING"
                                : "DONE";
                          save(row, {
                            status,
                            completed: status === "DONE",
                            service_date:
                              status === "DONE"
                                ? row.service_date || carToday()
                                : row.service_date,
                          });
                        }}
                      >
                        {t("carCare.change_status")}
                      </button>
                      {editing === row.id && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            save(row, { notes: note });
                          }}
                        >
                          <CarField label={t("carCare.item_notes")}>
                            <textarea
                              value={note}
                              maxLength={4000}
                              onChange={(e) => setNote(e.target.value)}
                            />
                          </CarField>
                          <div className="car-care-wrap">
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => setEditing(null)}
                              disabled={busy}
                            >
                              {t("common.cancel")}
                            </button>
                            <button className="btn-primary" disabled={busy}>
                              {t("common.save")}
                            </button>
                          </div>
                        </form>
                      )}
                    </>
                  )}
                </article>
              ))}
              <div className="car-care-wrap">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!page}
                  onClick={() => setPage((n) => n - 1)}
                >
                  {t("carCare.previous")}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!q.data.hasMore}
                  onClick={() => setPage((n) => n + 1)}
                >
                  {t("carCare.next")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </details>
  );
}
