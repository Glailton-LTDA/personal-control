import { CarServiceCatalog } from "./CarServiceCatalog";
import React, { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus } from "lucide-react";
import AppModal from "../AppModal";
import ActionBar from "../ui/ActionBar";
import { carQueryKey, refreshCarRevision } from "../../hooks/useCarMaintenance";
import {
  addLegacyRevisionServices,
  listCarRevisions,
  listRevisionServiceCandidates,
  saveCarRevisionServices,
} from "../../lib/carData";
import { carToday } from "../../lib/carMaintenance";
import { CarDate, CarError, CarField } from "./CarCareUI";

const nameKey = (name) => name.trim().toLowerCase();
export function RevisionServiceActions({
  userId,
  car,
  target,
  canWrite,
  knownNames = [],
}) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(null);
  const client = useQueryClient();
  const full =
    target.source === "service" &&
    (target.record.service_items?.length || 0) >= 30;
  const saved = () => {
    setDialog(null);
    refreshCarRevision(client, userId, car.id);
  };
  return canWrite ? (
    <>
      <div className="car-care-wrap car-revision-service-actions">
        <button
          type="button"
          className="btn-primary"
          disabled={full}
          onClick={() => setDialog({ kind: "add", target })}
        >
          <Plus size={16} aria-hidden="true" />
          {t("carCare.revision_add_service")}
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={full}
          onClick={() => setDialog({ kind: "copy", target })}
        >
          <Copy size={16} aria-hidden="true" />
          {t("carCare.revision_copy_services")}
        </button>
      </div>
      {full && <p className="car-care-muted">{t("carCare.revision_limit")}</p>}
      {dialog?.kind === "add" && (
        <RevisionServiceEditor
          userId={userId}
          car={car}
          target={dialog.target}
          knownNames={knownNames}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
      {dialog?.kind === "copy" && (
        <RevisionServiceCopy
          userId={userId}
          car={car}
          target={dialog.target}
          knownNames={knownNames}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
    </>
  ) : null;
}
export function RevisionServiceEditor({
  userId,
  car,
  target,
  editIndex = null,
  knownNames = [],
  onClose,
  onSaved,
}) {
  const { t, i18n } = useTranslation();
  const [catalogItems, setCatalogItems] = useState([]);
  const [catalogCreating, setCatalogCreating] = useState(false);
  const client = useQueryClient();
  const initial =
    editIndex === null ? null : target.record.service_items[editIndex];
  const [description, setDescription] = useState(initial?.description || ""),
    [notes, setNotes] = useState(initial?.notes || ""),
    [date, setDate] = useState(
      target.service_date || target.record?.service_date || carToday(),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const requestId = useRef(crypto.randomUUID()),
    flight = useRef(false),
    datalist = useId();
  const names = [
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
  ].map((key) => t(`carCare.catalog_${key}`));
  return (
    <AppModal
      title={t(
        editIndex === null
          ? "carCare.revision_add_service"
          : "carCare.edit_revision_item",
      )}
      closeLabel={t("common.close")}
      onClose={() => !busy && !catalogCreating && onClose()}
      className="car-care-modal"
    >
      <form
        className="car-care-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (flight.current || catalogCreating) return;
          flight.current = true;
          setBusy(true);
          setError(null);
          try {
            const item = {
              id: requestId.current,
              description,
              notes,
              plan_id:
                initial && nameKey(initial.description) === nameKey(description)
                  ? initial.plan_id
                  : null,
            };
            const additions =
              editIndex === null
                ? [...catalogItems, ...(description.trim() ? [item] : [])]
                : [item];
            if (!additions.length) throw new Error("carCare.choose_services");
            if (target.source === "legacy")
              await addLegacyRevisionServices(
                userId,
                car.id,
                target.km,
                date,
                additions,
              );
            else
              await saveCarRevisionServices(
                userId,
                car.id,
                target.record,
                additions,
                editIndex,
              );
            onSaved();
          } catch (err) {
            if (
              ["carCare.conflict", "carCare.duplicate_service"].includes(
                err.message,
              )
            )
              refreshCarRevision(client, userId, car.id);
            setError(err);
          } finally {
            flight.current = false;
            setBusy(false);
          }
        }}
      >
        <p className="car-care-muted">
          {t("carCare.revision_service_context", {
            km: new Intl.NumberFormat(i18n.language).format(
              target.km ?? target.record?.km_at_service,
            ),
          })}
        </p>
        <fieldset disabled={busy || catalogCreating} className="car-care-stack">
          {editIndex === null && (
            <CarServiceCatalog
              userId={userId}
              selected={catalogItems}
              onChange={setCatalogItems}
              knownNames={
                target.source === "service"
                  ? (target.record.service_items || []).map(
                      (item) => item.description,
                    )
                  : knownNames
              }
              limit={
                target.source === "service"
                  ? 30 - (target.record.service_items?.length || 0)
                  : 30
              }
              busy={busy}
              customName={description}
              onCustomNameChange={setDescription}
              customNotes={notes}
              onCustomNotesChange={setNotes}
              onBusyChange={setCatalogCreating}
            />
          )}
          {editIndex !== null && (
            <>
              <CarField label={t("carCare.service")}>
                <input
                  required={!catalogItems.length}
                  maxLength={160}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  list={datalist}
                />
              </CarField>
              <datalist id={datalist}>
                {names.map((name) => (
                  <option value={name} key={name} />
                ))}
              </datalist>
              <CarField label={t("carCare.item_notes")}>
                <textarea
                  maxLength={4000}
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </CarField>
            </>
          )}
          {target.source === "legacy" && (
            <CarField label={t("carCare.service_date")}>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </CarField>
          )}
        </fieldset>
        <CarError error={error} />
        <ActionBar busy={busy}>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || catalogCreating}
            onClick={onClose}
          >
            {t("common.cancel")}
          </button>
          <button className="btn-primary" disabled={busy || catalogCreating}>
            {t(busy ? "common.saving" : "carCare.save_service")}
          </button>
        </ActionBar>
      </form>
    </AppModal>
  );
}
function CopyQueryError({ query }) {
  const { t } = useTranslation();
  return (
    <>
      <CarError error={query.error} />
      <button
        type="button"
        className="btn-secondary"
        onClick={() => query.refetch()}
      >
        {t("carCare.retry")}
      </button>
    </>
  );
}
function HistoryPageButtons({ page, more, setPage, busy = false }) {
  const { t } = useTranslation();
  return (
    <div className="car-care-row">
      <button
        className="btn-secondary"
        type="button"
        disabled={busy || !page}
        onClick={() => setPage(page - 1)}
      >
        {t("carCare.previous")}
      </button>
      <span>{t("carCare.page", { page: page + 1 })}</span>
      <button
        className="btn-secondary"
        type="button"
        disabled={busy || !more}
        onClick={() => setPage(page + 1)}
      >
        {t("carCare.next")}
      </button>
    </div>
  );
}
export function RevisionServiceCopy({
  userId,
  car,
  target,
  knownNames = [],
  onClose,
  onSaved,
}) {
  const { t, i18n } = useTranslation();
  const [source, setSource] = useState(null),
    [historyPage, setHistoryPage] = useState(0),
    [page, setPage] = useState(0),
    [search, setSearch] = useState(""),
    [term, setTerm] = useState(""),
    [chosen, setChosen] = useState({}),
    [date, setDate] = useState(
      target.service_date || target.record?.service_date || carToday(),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const flight = useRef(false);
  const client = useQueryClient();
  const known = new Set(
    (target.source === "service"
      ? (target.record.service_items || []).map((p) => p.description)
      : knownNames
    ).map(nameKey),
  );
  const limit =
    target.source === "service"
      ? 30 - (target.record.service_items?.length || 0)
      : 30;
  const selected = Object.values(chosen);

  const filters = { kind: "revision", search: term, km: "" };
  const history = useQuery({
    queryKey: [
      ...carQueryKey(userId, car.id),
      "revisions",
      historyPage,
      filters,
    ],
    queryFn: ({ signal }) =>
      listCarRevisions(userId, car.id, historyPage, filters, signal),
    enabled: Boolean(userId && car.id && !source),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  const candidates = useQuery({
    queryKey: [
      ...carQueryKey(userId, car.id),
      "copy-services",
      source?.group_key,
      page,
    ],
    queryFn: ({ signal }) =>
      listRevisionServiceCandidates(userId, car.id, source, page, signal),
    enabled: Boolean(userId && car.id && source),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  const same = (row) =>
    target.source === row.source &&
    (row.source === "service"
      ? target.service_id === row.service_id
      : target.km === row.km);
  return (
    <AppModal
      title={t("carCare.revision_copy_services")}
      closeLabel={t("common.close")}
      onClose={() => !busy && onClose()}
      className="car-care-modal"
    >
      <form
        className="car-care-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!source) {
            setTerm(search.trim());
            setHistoryPage(0);
            return;
          }
          if (flight.current || !selected.length) return;
          flight.current = true;
          setBusy(true);
          setError(null);
          try {
            if (target.source === "legacy")
              await addLegacyRevisionServices(
                userId,
                car.id,
                target.km,
                date,
                selected,
              );
            else
              await saveCarRevisionServices(
                userId,
                car.id,
                target.record,
                selected,
              );
            onSaved();
          } catch (err) {
            if (
              ["carCare.conflict", "carCare.duplicate_service"].includes(
                err.message,
              )
            )
              refreshCarRevision(client, userId, car.id);
            setError(err);
          } finally {
            flight.current = false;
            setBusy(false);
          }
        }}
      >
        <p className="car-care-muted">{t("carCare.revision_copy_hint")}</p>
        {!source ? (
          <>
            <div className="car-care-wrap">
              <CarField label={t("carCare.revision_search")}>
                <input
                  maxLength={100}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </CarField>
              <button
                className="btn-secondary"
                type="button"
                onClick={() => {
                  setTerm(search.trim());
                  setHistoryPage(0);
                }}
              >
                {t("carCare.revision_search_action")}
              </button>
            </div>
            {history.isPending ? (
              <p role="status">{t("common.loading")}</p>
            ) : history.isError ? (
              <CopyQueryError query={history} />
            ) : (
              <>
                {!history.data.rows.some((row) => !same(row)) && (
                  <p>{t("carCare.revision_copy_no_history")}</p>
                )}
                <div className="car-care-stack">
                  {history.data.rows
                    .filter((row) => !same(row))
                    .map((row) => (
                      <button
                        type="button"
                        className="btn-secondary car-revision-copy-source"
                        key={row.group_key}
                        onClick={() => {
                          setSource(row);
                          setPage(0);
                          setChosen({});
                          setError(null);
                        }}
                      >
                        <strong>
                          {t("carCare.revision_at_km", {
                            km: new Intl.NumberFormat(i18n.language).format(
                              row.km,
                            ),
                          })}
                        </strong>
                        <CarDate value={row.service_date} />
                      </button>
                    ))}
                </div>
                {(historyPage > 0 || history.data.hasMore) && (
                  <HistoryPageButtons
                    page={historyPage}
                    more={history.data.hasMore}
                    setPage={setHistoryPage}
                  />
                )}
              </>
            )}
          </>
        ) : (
          <>
            <button
              className="car-care-link"
              type="button"
              disabled={busy}
              onClick={() => {
                setSource(null);
                setChosen({});
                setError(null);
              }}
            >
              {t("carCare.revision_choose_another")}
            </button>
            <h3>
              {t("carCare.revision_at_km", {
                km: new Intl.NumberFormat(i18n.language).format(source.km),
              })}
            </h3>
            {target.source === "legacy" && (
              <CarField label={t("carCare.service_date")}>
                <input
                  type="date"
                  required
                  value={date}
                  disabled={busy}
                  onChange={(e) => setDate(e.target.value)}
                />
              </CarField>
            )}
            {candidates.isPending ? (
              <p role="status">{t("common.loading")}</p>
            ) : candidates.isError ? (
              <CopyQueryError query={candidates} />
            ) : (
              <>
                {!candidates.data.rows.length && (
                  <p>{t("carCare.revision_copy_no_services")}</p>
                )}
                <div className="car-care-stack">
                  {candidates.data.rows.map((row) => {
                    const key = nameKey(row.description),
                      exists = known.has(key),
                      checked = Boolean(chosen[key]);
                    return (
                      <label
                        className="car-care-check car-revision-copy-choice"
                        key={key}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={
                            busy ||
                            exists ||
                            (!checked && selected.length >= limit)
                          }
                          onChange={(e) =>
                            setChosen((prev) => {
                              const next = { ...prev };
                              if (e.target.checked)
                                next[key] = {
                                  id: crypto.randomUUID(),
                                  description: row.description,
                                  notes: "",
                                  plan_id: null,
                                };
                              else delete next[key];
                              return next;
                            })
                          }
                        />
                        <span>
                          {row.description}
                          {exists && (
                            <small>
                              {t("carCare.revision_already_present")}
                            </small>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {(page > 0 || candidates.data.hasMore) && (
                  <HistoryPageButtons
                    page={page}
                    more={candidates.data.hasMore}
                    setPage={setPage}
                    busy={busy}
                  />
                )}
              </>
            )}
            <p role="status">
              {t("carCare.revision_copy_selected", { count: selected.length })}
            </p>
          </>
        )}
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
          {source && (
            <button className="btn-primary" disabled={busy || !selected.length}>
              {t(busy ? "common.saving" : "carCare.revision_add_selected")}
            </button>
          )}
        </ActionBar>
      </form>
    </AppModal>
  );
}
