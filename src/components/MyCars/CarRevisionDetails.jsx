import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock3,
  MinusCircle,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  carQueryKey,
  useCarOverview,
  refreshCarRevision,
} from "../../hooks/useCarMaintenance";
import {
  listCarRevisionItems,
  loadCarService,
  updateCarRevisionItem,
} from "../../lib/carData";
import { CarDate, CarDocuments, CarError, CarField } from "./CarCareUI";
import { carToday } from "../../lib/carMaintenance";
import CarServiceForm from "./CarServiceForm";
import CarPlanForm from "./CarPlanForm";
import { RevisionDeleteDialog } from "./CarRevisionMutationDialogs";
import {
  RevisionServiceActions,
  RevisionServiceEditor,
} from "./CarRevisionServiceManager";

const legacyStatus = (row) =>
  ["DONE", "PENDING", "SKIPPED"].includes(row.status)
    ? row.status
    : row.status == null && row.completed
      ? "DONE"
      : "PENDING";
export function RevisionStatus({ status }) {
  const { t } = useTranslation();
  const Icon =
    status === "DONE"
      ? CheckCircle2
      : status === "SKIPPED"
        ? MinusCircle
        : Clock3;
  return (
    <span
      className={`car-revision-status car-revision-${status.toLowerCase()}`}
    >
      <Icon size={16} aria-hidden="true" />
      {t(`carCare.revision_status_${status}`)}
    </span>
  );
}
export function RevisionPagination({ page, hasMore, onPage }) {
  const { t } = useTranslation();
  return (
    <nav className="car-care-row" aria-label={t("carCare.history_pages")}>
      <button
        className="btn-secondary"
        type="button"
        disabled={!page}
        onClick={() => onPage(page - 1)}
      >
        {t("carCare.previous")}
      </button>
      <span className="car-care-muted">
        {t("carCare.page", { page: page + 1 })}
      </span>
      <button
        className="btn-secondary"
        type="button"
        disabled={!hasMore}
        onClick={() => onPage(page + 1)}
      >
        {t("carCare.next")}
      </button>
    </nav>
  );
}
function LegacyItem({ userId, carId, row, canWrite, showDates }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false),
    [deleting, setDeleting] = useState(false),
    [notes, setNotes] = useState(row.notes || ""),
    [status, setStatus] = useState(legacyStatus(row)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null),
    [date, setDate] = useState(
      row.service_date || (legacyStatus(row) === "DONE" ? "" : carToday()),
    );
  return (
    <li className="car-revision-item">
      <div className="car-care-row car-revision-item-heading">
        <strong>{row.description}</strong>
        <RevisionStatus status={legacyStatus(row)} />
        {canWrite && !editing && (
          <button
            type="button"
            className={
              legacyStatus(row) === "DONE"
                ? "car-revision-open car-revision-icon"
                : "car-revision-open"
            }
            aria-label={
              legacyStatus(row) === "DONE"
                ? t("carCare.edit_revision_item")
                : t("carCare.revision_record_named", { name: row.description })
            }
            title={t("carCare.edit_revision_item")}
            onClick={() => {
              setNotes(row.notes || "");
              setStatus("DONE");
              setDate(
                row.service_date ||
                  (legacyStatus(row) === "DONE" ? "" : carToday()),
              );
              setEditing(true);
            }}
          >
            {legacyStatus(row) === "DONE" ? (
              <Pencil size={16} aria-hidden="true" />
            ) : (
              t("carCare.revision_record_item")
            )}
          </button>
        )}
        {canWrite && !editing && (
          <button
            type="button"
            className="car-revision-open car-revision-icon"
            aria-label={t("carCare.remove_revision_service_named", {
              name: row.description,
            })}
            onClick={() => setDeleting(true)}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {deleting && (
        <RevisionDeleteDialog
          userId={userId}
          carId={carId}
          target={{ source: "legacy", km: row.km_milestone }}
          item={row}
          onClose={() => setDeleting(false)}
          onSaved={() => setDeleting(false)}
        />
      )}
      {(showDates || !row.service_date) && (
        <small className="car-care-muted">
          <CarDate value={row.service_date} />
        </small>
      )}
      {row.notes && <p className="car-care-note">{row.notes}</p>}
      {editing && (
        <form
          className="car-care-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError(null);
            try {
              await updateCarRevisionItem(userId, carId, row.id, {
                notes,
                status,
                ...(status === "DONE" &&
                (legacyStatus(row) !== "DONE" ||
                  (date && date !== row.service_date))
                  ? { service_date: date }
                  : {}),
              });
              setEditing(false);
              client.invalidateQueries({
                queryKey: carQueryKey(userId, carId),
              });
              client.invalidateQueries({
                queryKey: ["car-notifications", userId],
              });
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <CarField label={t("carCare.item_notes")}>
            <textarea
              value={notes}
              maxLength={4000}
              onChange={(e) => setNotes(e.target.value)}
            />
          </CarField>
          {
            <CarField label={t("carCare.revision_item_status")}>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {["DONE", "PENDING", "SKIPPED"].map((value) => (
                  <option value={value} key={value}>
                    {t(`carCare.revision_status_${value}`)}
                  </option>
                ))}
              </select>
            </CarField>
          }
          {status === "DONE" && (
            <CarField label={t("carCare.service_date")}>
              <input
                required={
                  legacyStatus(row) !== "DONE" || Boolean(row.service_date)
                }
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </CarField>
          )}
          <CarError error={error} />
          <div className="car-care-wrap">
            <button
              className="btn-secondary"
              type="button"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              {t("common.cancel")}
            </button>
            <button className="btn-primary" disabled={busy}>
              {t("common.save")}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
export function LegacyRevisionDetails({
  userId,
  carId,
  km,
  canWrite,
  showDates = true,
  serviceDate = null,
  car = { id: carId },
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: [...carQueryKey(userId, carId), "revision-items", km, page],
    queryFn: ({ signal }) =>
      listCarRevisionItems(userId, carId, km, page, signal),
    enabled: Boolean(userId && carId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  return (
    <section className="car-care-stack">
      <h4>{t("carCare.revision_items")}</h4>
      {q.isSuccess && (
        <RevisionServiceActions
          userId={userId}
          car={car}
          target={{ source: "legacy", km, service_date: serviceDate }}
          canWrite={canWrite}
          knownNames={q.data.rows.map((row) => row.description)}
        />
      )}
      {q.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : q.isError ? (
        <>
          <CarError error={q.error} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => q.refetch()}
          >
            {t("carCare.retry")}
          </button>
        </>
      ) : (
        <>
          {!q.data.rows.length && <p>{t("carCare.empty_history")}</p>}
          <ul className="car-revision-items">
            {q.data.rows
              .filter(
                (row) =>
                  row.description.trim().toLowerCase() !==
                  "custo total da revisão",
              )
              .map((row) => (
                <LegacyItem
                  key={row.id}
                  userId={userId}
                  carId={carId}
                  row={row}
                  canWrite={canWrite}
                  showDates={showDates}
                />
              ))}
          </ul>
          {(page > 0 || q.data.hasMore) && (
            <RevisionPagination
              page={page}
              hasMore={q.data.hasMore}
              onPage={setPage}
            />
          )}
        </>
      )}
    </section>
  );
}
export function RevisionForm({
  userId,
  car,
  entry,
  mode = "revision",
  catalog = [],
  onClose,
  onCreated,
}) {
  const revisionData = entry
    ? entry.entry_kind === "revision"
    : mode === "revision";
  const needsOverview = mode === "plan" || !revisionData;
  const q = useCarOverview(needsOverview ? userId : null, car.id),
    client = useQueryClient();
  const { t } = useTranslation();
  if (needsOverview && q.isPending)
    return <p role="status">{t("common.loading")}</p>;
  if (needsOverview && q.isError)
    return (
      <>
        <CarError error={q.error} />
        <button type="button" onClick={onClose}>
          {t("common.cancel")}
        </button>
      </>
    );
  const saved = (id) => {
    onClose();
    if (!entry && mode === "revision") onCreated?.(id);
    const queryKey = carQueryKey(userId, car.id);
    // The editor closes now. Mark its overview stale without fetching it again.
    client.invalidateQueries({ queryKey, refetchType: "none" });
    client.refetchQueries({
      queryKey,
      type: "active",
      predicate: (query) => query.queryKey[3] !== "overview",
    });
    client.invalidateQueries({ queryKey: ["car-notifications", userId] });
  };
  return mode === "plan" ? (
    <CarPlanForm
      userId={userId}
      car={car}
      plans={q.data?.plans || []}
      catalog={catalog}
      onClose={onClose}
      onSaved={saved}
    />
  ) : (
    <CarServiceForm
      userId={userId}
      car={car}
      entry={entry}
      revisionOnly={
        entry ? entry.entry_kind === "revision" : mode === "revision"
      }
      kind={entry?.entry_kind || mode}
      plans={q.data?.plans || []}
      catalog={catalog}
      onClose={onClose}
      onSaved={saved}
    />
  );
}
export function RecordedRevisionDetails({ userId, car, serviceId, canWrite }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false),
    [editingItem, setEditingItem] = useState(null),
    [deletingItem, setDeletingItem] = useState(null);
  const client = useQueryClient();
  const q = useQuery({
    queryKey: [...carQueryKey(userId, car.id), "revision-service", serviceId],
    queryFn: ({ signal }) => loadCarService(userId, car.id, serviceId, signal),
    enabled: Boolean(userId && car.id && serviceId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  if (q.isPending) return <p role="status">{t("common.loading")}</p>;
  if (q.isError)
    return (
      <>
        <CarError error={q.error} />
        <button
          type="button"
          className="btn-secondary"
          onClick={() => q.refetch()}
        >
          {t("carCare.retry")}
        </button>
      </>
    );
  const row = q.data;
  const isRevision = row.entry_kind === "revision";
  const items = row.service_items?.length
    ? row.service_items
    : isRevision
      ? []
      : [{ description: row.description }];
  return (
    <div className="car-care-stack">
      {isRevision && (
        <RevisionServiceActions
          userId={userId}
          car={car}
          target={{
            source: "service",
            service_id: serviceId,
            km: row.km_at_service,
            record: row,
          }}
          canWrite={canWrite}
        />
      )}
      {canWrite && (
        <button
          className="btn-secondary car-revision-edit"
          type="button"
          onClick={() => setEditing(true)}
        >
          <Pencil size={16} aria-hidden="true" />
          {t(
            isRevision ? "carCare.revision_edit_data" : "carCare.edit_service",
          )}
        </button>
      )}
      <section className="car-care-stack">
        <h4>{t("carCare.services_done")}</h4>
        {!items.length && (
          <p className="car-care-muted">
            {t("carCare.revision_empty_services")}
          </p>
        )}
        <ul className="car-revision-items">
          {items.map((part, i) => (
            <li className="car-revision-item" key={i}>
              <div className="car-care-row car-revision-item-heading">
                <strong>{part.description}</strong>
                <CheckCircle2
                  size={18}
                  className="car-revision-check"
                  aria-label={t("carCare.revision_status_DONE")}
                />
                {isRevision && canWrite && (
                  <button
                    type="button"
                    className="car-revision-open car-revision-icon"
                    aria-label={t("carCare.edit_revision_item")}
                    onClick={() => setEditingItem({ index: i, record: row })}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                )}
                {isRevision && canWrite && (
                  <button
                    type="button"
                    className="car-revision-open car-revision-icon"
                    aria-label={t("carCare.remove_revision_service_named", {
                      name: part.description,
                    })}
                    onClick={() =>
                      setDeletingItem({ index: i, item: part, record: row })
                    }
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              {part.notes && <p className="car-care-note">{part.notes}</p>}
            </li>
          ))}
        </ul>
      </section>
      {row.notes && (
        <section className="car-care-stack">
          <h4>{t("carCare.general_notes")}</h4>
          <p className="car-care-note">{row.notes}</p>
        </section>
      )}
      <section className="car-care-stack">
        <h4>{t("carCare.revision_receipts")}</h4>
        <CarDocuments userId={userId} carId={car.id} serviceId={serviceId} />
      </section>
      {deletingItem && (
        <RevisionDeleteDialog
          userId={userId}
          carId={car.id}
          target={{ source: "service", record: deletingItem.record }}
          item={deletingItem.item}
          index={deletingItem.index}
          onClose={() => setDeletingItem(null)}
          onSaved={() => setDeletingItem(null)}
        />
      )}
      {editingItem && (
        <RevisionServiceEditor
          userId={userId}
          car={car}
          target={{
            source: "service",
            service_id: serviceId,
            km: editingItem.record.km_at_service,
            record: editingItem.record,
          }}
          editIndex={editingItem.index}
          onClose={() => setEditingItem(null)}
          onSaved={() => {
            setEditingItem(null);
            refreshCarRevision(client, userId, car.id);
          }}
        />
      )}
      {editing && (
        <RevisionForm
          userId={userId}
          car={car}
          entry={row}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
