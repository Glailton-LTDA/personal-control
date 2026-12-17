import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import AppModal from "../AppModal";
import ActionBar from "../ui/ActionBar";
import {
  saveCarManualLink,
  uploadCarDocument,
  validateCarFile,
} from "../../lib/carData";
import { CarDocuments, CarError, CarField } from "./CarCareUI";
export default function CarManualForm({
  userId,
  car,
  isOwner,
  canWrite = true,
  onClose,
  onSaved,
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState(() => ({
    manufacturer: car.manufacturer || "",
    model: car.model || "",
    model_year: car.model_year || "",
    engine: car.engine || "",
    manual_url: car.manual_url || "",
  }));
  const [file, setFile] = useState(null),
    [error, setError] = useState(null),
    [busy, setBusy] = useState(false);
  const flight = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const patch = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const query = [
    form.manufacturer,
    form.model,
    form.model_year,
    form.engine,
    t("carCare.manual_search_terms"),
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <AppModal
      title={t("carCare.add_manual")}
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
            if (isOwner) await saveCarManualLink(userId, car.id, form);
            if (!alive.current) return;
            if (file)
              await uploadCarDocument(userId, car.id, file, { kind: "manual" });
            if (alive.current) onSaved();
          } catch (err) {
            setError(err);
          } finally {
            flight.current = false;
            setBusy(false);
          }
        }}
      >
        <p>{t("carCare.manual_hint")}</p>
        <fieldset disabled={busy || !isOwner} className="car-care-two">
          {["manufacturer", "model", "model_year", "engine"].map((field) => (
            <CarField label={t(`carCare.${field}`)} key={field}>
              <input
                type={field === "model_year" ? "number" : "text"}
                min={field === "model_year" ? 1900 : undefined}
                max={field === "model_year" ? 2200 : undefined}
                maxLength={field === "model" ? 120 : 80}
                value={form[field]}
                onChange={(e) => patch(field, e.target.value)}
              />
            </CarField>
          ))}
        </fieldset>
        {form.manufacturer && form.model && (
          <a
            className="btn-secondary car-care-search-link"
            href={`https://www.google.com/search?q=${encodeURIComponent(query)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("carCare.search_manual_online")}
          </a>
        )}
        <CarField label={t("carCare.manual_url")}>
          <input
            type="url"
            placeholder={t("carCare.manual_url_placeholder")}
            maxLength={2000}
            value={form.manual_url}
            disabled={busy || !isOwner}
            onChange={(e) => patch("manual_url", e.target.value)}
          />
        </CarField>
        {!isOwner && (
          <p className="car-care-muted">{t("carCare.manual_owner")}</p>
        )}
        <CarField label={t("carCare.upload_manual")}>
          <input
            type="file"
            accept="application/pdf"
            disabled={busy || !canWrite}
            onChange={async (e) => {
              const chosen = e.target.files?.[0];
              try {
                await validateCarFile(chosen, "manual");
                setFile(chosen);
                setError(null);
              } catch (err) {
                setFile(null);
                setError(err);
              }
            }}
          />
        </CarField>
        {file && <p>{file.name}</p>}
        <CarDocuments userId={userId} carId={car.id} />
        <p className="car-care-muted">{t("carCare.manual_review")}</p>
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
          <button
            className="btn-primary"
            disabled={busy || !canWrite || (!isOwner && !file)}
          >
            {t(busy ? "common.saving" : "carCare.use_manual")}
          </button>
        </ActionBar>
      </form>
    </AppModal>
  );
}
