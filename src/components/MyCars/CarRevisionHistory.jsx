import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  Search,
  Plus,
  SlidersHorizontal,
  Settings2,
} from "lucide-react";
import { carQueryKey } from "../../hooks/useCarMaintenance";
import { listCarRevisions, loadCarService } from "../../lib/carData";
import { CarDate, CarError, CarField } from "./CarCareUI";
import {
  LegacyRevisionDetails,
  RecordedRevisionDetails,
  RevisionPagination,
  RevisionStatus,
  RevisionForm,
} from "./CarRevisionDetails";
import "./CarCare.css";
import { LegacyTotalEditor } from "./CarRevisionMutationDialogs";
import { carRevisionSummary } from "../../lib/carMaintenance";

const defaultFilters = { search: "", kind: "all", km: "" };
export default function CarRevisionHistory({
  user,
  car,
  canWrite,
  templates = [],
  initialServiceId = null,
  onInitialConsumed,
}) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(0),
    [filters, setFilters] = useState(defaultFilters),
    [draft, setDraft] = useState(defaultFilters),
    [picked, setPicked] = useState(null),
    [dialog, setDialog] = useState(null),
    [showFilters, setShowFilters] = useState(false),
    [openedId, setOpenedId] = useState(initialServiceId);
  useEffect(() => {
    if (initialServiceId) onInitialConsumed?.();
  }, [initialServiceId, onInitialConsumed]);
  const heading = useRef(null),
    lastButton = useRef(null);
  const q = useQuery({
    queryKey: [...carQueryKey(user?.id, car.id), "revisions", page, filters],
    queryFn: ({ signal }) =>
      listCarRevisions(user.id, car.id, page, filters, signal),
    enabled: Boolean(user?.id && car.id),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  const baseSelected =
    q.data?.rows.find((row) => row.group_key === picked?.group_key) || picked;
  const recordId =
    baseSelected?.source === "service" ? baseSelected.service_id : openedId;
  const currentRecord = useQuery({
    queryKey: [...carQueryKey(user?.id, car.id), "revision-service", recordId],
    queryFn: ({ signal }) => loadCarService(user.id, car.id, recordId, signal),
    enabled: Boolean(user?.id && car.id && recordId),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  const selected =
    recordId && currentRecord.data
      ? carRevisionSummary(currentRecord.data, baseSelected || {})
      : baseSelected;
  const selectedKey = selected?.group_key;
  useEffect(() => {
    if (selectedKey) heading.current?.focus();
    else lastButton.current?.focus();
  }, [selectedKey]);
  const distance = (km) => new Intl.NumberFormat(i18n.language).format(km);
  const money = (amount) =>
    new Intl.NumberFormat(i18n.language, {
      style: "currency",
      currency: "BRL",
    }).format(Number(amount));
  const title = (row) =>
    row.kind === "service"
      ? row.description
      : t("carCare.revision_at_km", { km: distance(row.km) });
  const status = (row) =>
    row.item_count === 0
      ? "RECORDED"
      : row.done_count === row.item_count
        ? "DONE"
        : row.skipped_count === row.item_count
          ? "SKIPPED"
          : row.done_count > 0 || row.skipped_count > 0
            ? "PARTIAL"
            : "PENDING";
  const preview = (row) => {
    const names = row.preview.join(", "),
      more = row.item_count - row.preview.length;
    return more > 0
      ? t("carCare.revision_preview_more", { names, count: more })
      : names;
  };
  const apply = (next) => {
    setFilters(next);
    setPage(0);
    setPicked(null);
    setOpenedId(null);
  };
  const dates = (row) => (
    <>
      <CarDate value={row.first_date || row.service_date} />
      {row.first_date &&
        row.service_date &&
        row.first_date !== row.service_date && (
          <>
            {" "}
            – <CarDate value={row.service_date} />
          </>
        )}
    </>
  );
  return (
    <section
      className={`car-care-workspace car-revisions ${selected ? "car-revisions-selected" : ""}`}
    >
      <div className="car-care-row">
        <div className="car-care-stack">
          <h3>{t("carCare.revision_history_title")}</h3>
          <p className="car-care-muted">{car.name}</p>
        </div>
        {canWrite && (
          <div className="car-care-wrap">
            <button
              type="button"
              className="btn-primary"
              onClick={() => setDialog("revision")}
            >
              <Plus size={16} aria-hidden="true" />
              {t("carCare.register_revision")}
            </button>
            <button
              type="button"
              className="btn-secondary car-revision-icon"
              aria-label={t("carCare.edit_plan")}
              title={t("carCare.edit_plan")}
              onClick={() => setDialog("plan")}
            >
              <Settings2 size={18} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <form
        className="car-revision-search"
        onSubmit={(e) => {
          e.preventDefault();
          apply({ ...draft, kind: filters.kind });
        }}
      >
        <input
          type="search"
          className="car-revision-search-input"
          aria-label={t("carCare.revision_search")}
          placeholder={t("carCare.revision_search")}
          maxLength={100}
          value={draft.search}
          onChange={(e) => setDraft({ ...draft, search: e.target.value })}
        />
        <button
          className="btn-secondary car-revision-icon"
          type="submit"
          aria-label={t("carCare.revision_search_action")}
          title={t("carCare.revision_search_action")}
        >
          <Search size={18} aria-hidden="true" />
        </button>
        <button
          className="btn-secondary car-revision-icon"
          type="button"
          aria-expanded={showFilters}
          aria-label={t("carCare.revision_filters")}
          title={t("carCare.revision_filters")}
          onClick={() => setShowFilters(!showFilters)}
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
        </button>
        {showFilters && (
          <div className="car-revision-extra-filters">
            <CarField label={t("carCare.revision_km_filter")}>
              <input
                type="number"
                min="0"
                max="5000000"
                step="1"
                value={draft.km}
                onChange={(e) => setDraft({ ...draft, km: e.target.value })}
              />
            </CarField>
          </div>
        )}
      </form>
      <div
        className="car-revision-filters"
        role="group"
        aria-label={t("carCare.revision_kind_filter")}
      >
        {["all", "revision", "service"].map((kind) => (
          <button
            type="button"
            key={kind}
            aria-pressed={filters.kind === kind}
            onClick={() => apply({ ...filters, kind })}
          >
            {t(`carCare.revision_filter_${kind}`)}
          </button>
        ))}
        {(filters.search || filters.km !== "") && (
          <button
            type="button"
            onClick={() => {
              setDraft(defaultFilters);
              apply(defaultFilters);
            }}
          >
            {t("carCare.revision_clear_filters")}
          </button>
        )}
      </div>
      <div className="car-revision-layout">
        <div className="car-revision-list" aria-busy={q.isFetching}>
          {q.isPending ? (
            <p role="status">{t("common.loading")}</p>
          ) : q.isError ? (
            <>
              <CarError error={q.error} />
              <button
                className="btn-secondary"
                type="button"
                onClick={() => q.refetch()}
              >
                {t("carCare.retry")}
              </button>
            </>
          ) : (
            <>
              {!q.data.rows.length && <p>{t("carCare.revision_empty")}</p>}
              {q.data.rows.map((row) => (
                <article
                  key={row.group_key}
                  className={`glass-card car-revision-card ${selectedKey === row.group_key ? "is-selected" : ""}`}
                >
                  <div className="car-care-row">
                    <h4>{title(row)}</h4>
                    {row.kind === "service" ? (
                      <span className="car-revision-status car-revision-single">
                        {t("carCare.revision_single")}
                      </span>
                    ) : (
                      <RevisionStatus status={status(row)} />
                    )}
                  </div>
                  <p className="car-care-muted">
                    {dates(row)}
                    {row.workshop && <> · {row.workshop}</>}
                  </p>
                  {row.kind === "service" && (
                    <small className="car-care-muted">
                      {t("carCare.km_value", { km: distance(row.km) })}
                    </small>
                  )}
                  {row.preview.length > 0 && (
                    <p className="car-revision-preview">{preview(row)}</p>
                  )}
                  <div className="car-care-row">
                    <strong className="car-revision-amount">
                      {money(row.total_amount)}
                    </strong>
                    <button
                      type="button"
                      className="car-revision-open"
                      aria-label={t("carCare.revision_open_named", {
                        name: title(row),
                      })}
                      aria-expanded={selectedKey === row.group_key}
                      onClick={(e) => {
                        lastButton.current = e.currentTarget;
                        setOpenedId(null);
                        setPicked(row);
                      }}
                    >
                      {t("carCare.revision_open")}
                      <ChevronRight size={18} aria-hidden="true" />
                    </button>
                  </div>
                </article>
              ))}
              {(page > 0 || q.data.hasMore) && (
                <RevisionPagination
                  page={page}
                  hasMore={q.data.hasMore}
                  onPage={(next) => {
                    setPage(next);
                    setPicked(null);
                    setOpenedId(null);
                  }}
                />
              )}
            </>
          )}
        </div>
        {selected && (
          <section key={selectedKey} className="glass-card car-revision-detail">
            <button
              className="car-care-link car-revision-back"
              type="button"
              onClick={() => {
                setPicked(null);
                setOpenedId(null);
              }}
            >
              <ArrowLeft size={18} aria-hidden="true" />
              {t("carCare.revision_back")}
            </button>
            <h3 ref={heading} tabIndex={-1}>
              {title(selected)}
            </h3>
            <p className="car-care-muted">
              {dates(selected)}
              {selected.workshop && <> · {selected.workshop}</>}
            </p>
            <div className="car-revision-total">
              <span>{t("carCare.revision_total")}</span>
              <strong>{money(selected.total_amount)}</strong>
              {canWrite && selected.source === "legacy" && (
                <LegacyTotalEditor
                  userId={user.id}
                  carId={car.id}
                  km={selected.km}
                />
              )}
            </div>
            {selected.source === "legacy" ? (
              <LegacyRevisionDetails
                userId={user.id}
                carId={car.id}
                car={car}
                serviceDate={selected.service_date}
                km={selected.km}
                canWrite={canWrite}
                showDates={selected.first_date !== selected.service_date}
              />
            ) : (
              <RecordedRevisionDetails
                userId={user.id}
                car={car}
                serviceId={selected.service_id}
                canWrite={canWrite}
              />
            )}
          </section>
        )}
      </div>
      {recordId && currentRecord.isError && (
        <CarError error={currentRecord.error} />
      )}
      {recordId && !baseSelected && currentRecord.isPending && (
        <p role="status">{t("common.loading")}</p>
      )}
      {dialog && (
        <RevisionForm
          userId={user.id}
          car={car}
          mode={dialog}
          onCreated={(id) => {
            setPicked(null);
            setOpenedId(id);
          }}
          catalog={templates.map((row) => row.description)}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}
