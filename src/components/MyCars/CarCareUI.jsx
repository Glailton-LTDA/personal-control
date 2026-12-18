import React, { useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import {
  carDocumentUrl,
  listCarPreviousNotes,
  listCarDocuments,
} from "../../lib/carData";
import { carErrorKey } from "../../lib/carMaintenance";
export function CarDate({ value }) {
  const { i18n, t } = useTranslation();
  return value ? (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
        new Date(`${value.slice(0, 10)}T12:00:00`),
      )}
    </time>
  ) : (
    <span>{t("carCare.no_date")}</span>
  );
}
export function CarField({ label, children }) {
  return (
    <label className="car-care-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function CarError({ error }) {
  const { t } = useTranslation();
  return error ? (
    <p role="alert" className="car-care-error">
      {t(carErrorKey(error))}
    </p>
  ) : null;
}
export function CarDocument({ userId, document }) {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  return (
    <div className="car-care-file">
      <span>{document.file_name}</span>
      <button
        type="button"
        className="btn-secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const url = await carDocumentUrl(userId, document);
            if (!alive.current) return;
            const a = globalThis.document.createElement("a");
            a.href = url;
            a.rel = "noopener noreferrer";
            a.target = "_blank";
            a.click();
          } catch (e) {
            setError(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("carCare.download")}
      </button>
      <CarError error={error} />
    </div>
  );
}
export function CarPreviousNotes({ userId, carId, item }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: [
      "cars",
      userId,
      carId,
      "previous-notes",
      item.plan_id,
      item.description,
    ],
    enabled: Boolean(open && userId && carId),
    staleTime: 300000,
    gcTime: 0,
    retry: 1,
    queryFn: () => listCarPreviousNotes(userId, carId, item),
  });
  return (
    <div className="car-care-previous">
      <button
        type="button"
        className="car-care-link"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {t("carCare.previous_notes")}
      </button>
      {open &&
        (query.isPending ? (
          <p role="status">{t("common.loading")}</p>
        ) : query.isError ? (
          <CarError error={query.error} />
        ) : (
          <ul>
            {!query.data.length && <li>{t("carCare.no_notes")}</li>}
            {query.data.map((row) => (
              <li key={row.id}>
                <small>
                  <CarDate value={row.date} /> ·{" "}
                  {t("carCare.km_value", { km: row.km })}
                </small>
                <p>{row.notes}</p>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

export function CarDocuments({ userId, carId, serviceId = null }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["cars", userId, carId, "documents", serviceId, page],
    queryFn: () => listCarDocuments(userId, carId, serviceId, page),
    enabled: Boolean(userId && carId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  return q.isPending ? (
    <p role="status">{t("common.loading")}</p>
  ) : q.isError ? (
    <CarError error={q.error} />
  ) : (
    <div className="car-care-stack">
      {q.data.rows.map((doc) => (
        <CarDocument key={doc.id} userId={userId} document={doc} />
      ))}
      {(page > 0 || q.data.hasMore) && (
        <div className="car-care-wrap">
          <button
            className="btn-secondary"
            type="button"
            disabled={!page}
            onClick={() => setPage((n) => n - 1)}
          >
            {t("carCare.previous")}
          </button>
          <button
            className="btn-secondary"
            type="button"
            disabled={!q.data.hasMore}
            onClick={() => setPage((n) => n + 1)}
          >
            {t("carCare.next")}
          </button>
        </div>
      )}
    </div>
  );
}
