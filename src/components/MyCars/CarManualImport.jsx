import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import AppModal from "../AppModal";
import ActionBar from "../ui/ActionBar";
import { CAR_MAX_INTERVAL_MONTHS } from "../../lib/carMaintenance";
import { CarError, CarField } from "./CarCareUI";
import {
  listCarDocuments,
  saveCarPlan,
  uploadCarDocument,
  validateCarFile,
} from "../../lib/carData";
import {
  extractCarManual,
  importedCarPlanRows,
} from "../../lib/carManualImport";
import { carQueryKey } from "../../hooks/useCarMaintenance";

export default function CarManualImport({
  userId,
  car,
  plans = [],
  onClose,
  onSaved,
}) {
  const { t, i18n } = useTranslation();
  const [documentId, setDocumentId] = useState(""),
    [file, setFile] = useState(null),
    [mode, setMode] = useState("normal"),
    [confirmed, setConfirmed] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [page, setPage] = useState(0),
    [preview, setPreview] = useState(null),
    [rows, setRows] = useState([]),
    [busy, setBusy] = useState(false),
    [validating, setValidating] = useState(false),
    [error, setError] = useState(null);
  const flight = useRef(false),
    fileEpoch = useRef(0),
    controller = useRef(null),
    uploaded = useRef(null),
    alive = useRef(true),
    requestId = useRef(crypto.randomUUID());
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  const q = useQuery({
    queryKey: [...carQueryKey(userId, car.id), "manual-import-documents", page],
    queryFn: ({ signal }) =>
      listCarDocuments(userId, car.id, null, page, signal),
    enabled: Boolean(userId && car.id && !preview),
    staleTime: 60000,
    gcTime: 0,
    retry: 1,
  });
  const known = new Set(plans.map((p) => p.description.trim().toLowerCase()));
  const selected = rows.filter((row) => row.selected).length;
  const patch = (id, values) =>
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...values } : row)),
    );
  return (
    <AppModal
      title={t("carCare.import_manual_plan")}
      closeLabel={t("common.close")}
      onClose={() => !busy && onClose()}
      className="car-care-modal"
    >
      <form
        className="car-care-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            flight.current ||
            validating ||
            (!preview && !confirmed) ||
            (preview && !reviewed)
          )
            return;
          flight.current = true;
          setBusy(true);
          setError(null);
          controller.current = new AbortController();
          try {
            if (!preview) {
              let id = documentId;
              if (file) {
                if (!uploaded.current)
                  uploaded.current = await uploadCarDocument(
                    userId,
                    car.id,
                    file,
                    { kind: "manual" },
                  );
                id = uploaded.current;
              }
              const language = ["pt", "en", "es"].includes(
                i18n.language?.slice(0, 2),
              )
                ? i18n.language.slice(0, 2)
                : "en";
              const result = await extractCarManual(
                userId,
                car.id,
                id,
                mode,
                language,
                requestId.current,
                controller.current.signal,
              );
              if (!alive.current) return;
              setPreview({ ...result, documentId: id });
              setReviewed(false);
              setRows(
                result.items.map((item) => ({
                  ...item,
                  id: crypto.randomUUID(),
                  selected: false,
                  interval_km: item.interval_km ?? "",
                  interval_months: item.interval_months ?? "",
                })),
              );
            } else {
              const items = importedCarPlanRows(
                rows,
                plans,
                car.id,
                preview.documentId,
                mode,
              );
              await saveCarPlan(userId, car.id, items);
              if (alive.current) onSaved();
            }
          } catch (err) {
            if (alive.current) {
              setError(err);
              if (!preview) requestId.current = crypto.randomUUID();
            }
          } finally {
            flight.current = false;
            if (alive.current) setBusy(false);
          }
        }}
      >
        {!preview ? (
          <fieldset disabled={busy} className="car-care-stack">
            <p className="car-care-muted">{t("carCare.manual_import_hint")}</p>
            <p>
              {[
                car.manufacturer,
                car.model || car.name,
                car.model_year,
                car.engine,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <label className="car-care-check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {t("carCare.manual_confirm_vehicle")}
            </label>
            <CarField label={t("carCare.manual_usage")}>
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="normal">{t("carCare.usage_normal")}</option>
                <option value="severe">{t("carCare.usage_severe")}</option>
              </select>
            </CarField>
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
                <CarField label={t("carCare.manual_choose_pdf")}>
                  <select
                    disabled={Boolean(file)}
                    value={documentId}
                    onChange={(e) => setDocumentId(e.target.value)}
                  >
                    <option value="">{t("carCare.manual_select_pdf")}</option>
                    {q.data.rows.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.file_name}
                      </option>
                    ))}
                  </select>
                </CarField>
                {(page > 0 || q.data.hasMore) && (
                  <div className="car-care-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!page}
                      onClick={() => {
                        setDocumentId("");
                        setPage(page - 1);
                      }}
                    >
                      {t("carCare.previous")}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!q.data.hasMore}
                      onClick={() => {
                        setDocumentId("");
                        setPage(page + 1);
                      }}
                    >
                      {t("carCare.next")}
                    </button>
                  </div>
                )}
              </>
            )}
            <CarField label={t("carCare.upload_manual")}>
              <input
                type="file"
                accept="application/pdf"
                onChange={async (e) => {
                  const chosen = e.target.files?.[0],
                    epoch = ++fileEpoch.current;
                  setValidating(Boolean(chosen));
                  setError(null);
                  uploaded.current = null;
                  setFile(null);
                  if (!chosen) return;
                  setDocumentId("");
                  try {
                    await validateCarFile(chosen, "manual");
                    if (alive.current && fileEpoch.current === epoch)
                      setFile(chosen);
                  } catch (err) {
                    if (alive.current && fileEpoch.current === epoch)
                      setError(err);
                  } finally {
                    if (alive.current && fileEpoch.current === epoch)
                      setValidating(false);
                  }
                }}
              />
            </CarField>
            {file && <p>{file.name}</p>}
            {car.manual_url && (
              <a
                className="car-care-link"
                href={car.manual_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("carCare.manual_link_download")}
              </a>
            )}
          </fieldset>
        ) : (
          <fieldset disabled={busy} className="car-care-stack">
            <p>{t("carCare.manual_import_review")}</p>
            {!preview.vehicle_match && (
              <p role="alert" className="car-care-error">
                {t("carCare.manual_variant_warning")}
              </p>
            )}
            {preview.vehicle_note && <p>{preview.vehicle_note}</p>}
            {!rows.length && <p>{t("carCare.manual_no_candidates")}</p>}
            {rows.map((row) => {
              const exists = known.has(row.description.trim().toLowerCase());
              return (
                <article className="car-care-plan-edit" key={row.id}>
                  <label className="car-care-check">
                    <input
                      type="checkbox"
                      checked={row.selected}
                      disabled={
                        exists ||
                        (!row.selected && selected >= 100 - plans.length)
                      }
                      onChange={(e) =>
                        patch(row.id, { selected: e.target.checked })
                      }
                    />
                    <strong>{row.description}</strong>
                  </label>
                  <p className="car-care-muted">
                    {t("carCare.manual_interval_summary", {
                      km: row.interval_km
                        ? new Intl.NumberFormat(i18n.language).format(
                            row.interval_km,
                          )
                        : t("carCare.manual_interval_unknown"),
                      months: row.interval_months
                        ? new Intl.NumberFormat(i18n.language).format(
                            row.interval_months,
                          )
                        : t("carCare.manual_interval_unknown"),
                    })}
                  </p>
                  {exists && <p>{t("carCare.manual_existing_service")}</p>}
                  <details>
                    <summary>{t("carCare.manual_candidate_details")}</summary>
                    <p className="car-care-note">{row.evidence}</p>
                    <CarField label={t("carCare.service")}>
                      <input
                        required={row.selected}
                        maxLength={160}
                        value={row.description}
                        onChange={(e) =>
                          patch(row.id, {
                            description: e.target.value,
                            selected: false,
                          })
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
                    <CarField label={t("carCare.source_page")}>
                      <input
                        required={row.selected}
                        type="number"
                        min="1"
                        max="10000"
                        value={row.source_page}
                        onChange={(e) =>
                          patch(row.id, { source_page: e.target.value })
                        }
                      />
                    </CarField>
                  </details>
                  <small>
                    {t("carCare.source_page_value", { page: row.source_page })}{" "}
                    · {t(`carCare.usage_${mode}`)}
                  </small>
                </article>
              );
            })}
            <label className="car-care-check">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              {t("carCare.manual_confirm_review")}
            </label>
          </fieldset>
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
          {preview ? (
            <button
              className="btn-primary"
              disabled={busy || !reviewed || !selected}
            >
              {t(busy ? "common.saving" : "carCare.manual_import_selected")}
            </button>
          ) : (
            <button
              className="btn-primary"
              disabled={
                busy || validating || !confirmed || (!file && !documentId)
              }
            >
              {t(busy ? "carCare.manual_extracting" : "carCare.manual_extract")}
            </button>
          )}
        </ActionBar>
      </form>
    </AppModal>
  );
}
