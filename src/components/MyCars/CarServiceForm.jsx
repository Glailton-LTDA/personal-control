import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import AppModal from "../AppModal";
import ActionBar from "../ui/ActionBar";
import {
  recordCarService,
  recordCarRevision,
  uploadCarDocument,
  validateCarFile,
} from "../../lib/carData";
import { carToday, CAR_MAX_INTERVAL_MONTHS } from "../../lib/carMaintenance";
import { CarError, CarField, CarPreviousNotes } from "./CarCareUI";

export default function CarServiceForm({
  userId,
  car,
  plans = [],
  kind = "revision",
  initialPlanId = null,
  entry = null,
  revisionOnly = false,
  catalog = [],
  onClose,
  onSaved,
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState(() => ({
    kind: entry?.entry_kind || kind,
    date: entry?.service_date || carToday(),
    km: String(entry?.km_at_service ?? car.current_km ?? 0),
    amount: entry?.amount == null ? "" : String(entry.amount),
    workshop: entry?.workshop || "",
    notes: entry?.notes || "",
    edit: Boolean(entry),
    expected_updated_at: entry?.updated_at,
  }));
  const [items, setItems] = useState(() => {
    if (entry)
      return (
        entry.entry_kind === "revision"
          ? entry.service_items || []
          : entry.service_items?.length
            ? entry.service_items
            : [{ description: entry.description, notes: "" }]
      ).map((row) => ({ ...row, selected: true }));
    if (revisionOnly) return [];
    if (kind === "service") {
      const plan = plans.find((p) => p.id === initialPlanId);
      return [
        {
          description: plan?.description || "",
          notes: "",
          selected: true,
          plan_id: plan?.id || null,
        },
      ];
    }
    return plans
      .filter((p) => p.enabled)
      .map((p) => ({
        description: p.description,
        plan_id: p.id,
        notes: "",
        selected: p.id === initialPlanId,
      }));
  });
  const [search, setSearch] = useState(""),
    [files, setFiles] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null),
    [saved, setSaved] = useState(false);
  const savedId = useRef(null);
  const requestId = useRef(entry?.id || crypto.randomUUID()),
    flight = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const patch = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const itemPatch = (index, values) =>
    setItems((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...values } : row)),
    );
  const names = [
    ...new Set([
      ...catalog,
      ...plans.filter((p) => p.enabled).map((p) => p.description),
    ]),
  ];
  const matches = search.trim()
    ? names
        .filter(
          (name) =>
            name.toLocaleLowerCase().includes(search.toLocaleLowerCase()) &&
            !items.some(
              (item) =>
                item.description.toLocaleLowerCase() ===
                name.toLocaleLowerCase(),
            ),
        )
        .slice(0, 8)
    : [];
  const add = (name) => {
    const p = plans.find((row) => row.enabled && row.description === name);
    setItems((prev) => [
      ...prev,
      {
        description: name.trim(),
        notes: "",
        plan_id: p?.id || null,
        selected: true,
      },
    ]);
    setSearch("");
  };
  const selected = items.filter((item) => item.selected);
  const submit = async (event) => {
    event.preventDefault();
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      const description = revisionOnly
        ? entry?.description || t("carCare.revision_at_km", { km: form.km })
        : form.kind === "service"
          ? selected[0]?.description
          : t("carCare.revision_description", { count: selected.length });
      const id =
        savedId.current ||
        (await (revisionOnly ? recordCarRevision : recordCarService)(
          userId,
          car.id,
          requestId.current,
          { ...form, description },
          items,
        ));
      savedId.current = id;
      if (!alive.current) return;
      setSaved(true);
      const failed = [];
      for (const file of files) {
        if (!alive.current) return;
        try {
          await uploadCarDocument(userId, car.id, file, { serviceId: id });
        } catch {
          failed.push(file);
        }
      }
      if (!alive.current) return;
      if (failed.length) {
        setFiles(failed);
        throw new Error("carCare.attachment_retry");
      }
      onSaved(id);
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <AppModal
      title={t(
        entry
          ? revisionOnly
            ? "carCare.revision_edit_data"
            : "carCare.edit_service"
          : form.kind === "service"
            ? "carCare.register_single"
            : "carCare.register_revision",
      )}
      closeLabel={t("common.close")}
      onClose={() => !busy && onClose()}
      className="car-care-modal"
    >
      <form className="car-care-form" onSubmit={submit}>
        <p className="car-care-muted">{car.name}</p>
        <fieldset
          disabled={busy || saved}
          className={revisionOnly ? "car-care-stack" : "car-care-form-columns"}
        >
          {!revisionOnly && (
            <section className="car-care-stack">
              <h3>{t("carCare.services_done")}</h3>
              {form.kind === "service" ? (
                <>
                  <CarField label={t("carCare.service")}>
                    <input
                      required
                      maxLength={160}
                      value={items[0].description}
                      list="car-care-service-names"
                      onChange={(e) =>
                        itemPatch(0, {
                          description: e.target.value,
                          plan_id: null,
                          include_plan: false,
                        })
                      }
                    />
                  </CarField>
                  <datalist id="car-care-service-names">
                    {names.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                  <CarField label={t("carCare.item_notes")}>
                    <textarea
                      maxLength={4000}
                      rows={2}
                      value={items[0].notes}
                      onChange={(e) => itemPatch(0, { notes: e.target.value })}
                    />
                  </CarField>
                  <label className="car-care-check">
                    <input
                      type="checkbox"
                      checked={!!items[0].include_plan || !!items[0].plan_id}
                      onChange={(e) =>
                        itemPatch(
                          0,
                          e.target.checked
                            ? {
                                include_plan: !plans.some(
                                  (p) =>
                                    p.enabled &&
                                    p.description.trim().toLocaleLowerCase() ===
                                      items[0].description
                                        .trim()
                                        .toLocaleLowerCase(),
                                ),
                                plan_id:
                                  plans.find(
                                    (p) =>
                                      p.enabled &&
                                      p.description
                                        .trim()
                                        .toLocaleLowerCase() ===
                                        items[0].description
                                          .trim()
                                          .toLocaleLowerCase(),
                                  )?.id || null,
                              }
                            : { include_plan: false, plan_id: null },
                        )
                      }
                    />
                    {t("carCare.include_plan")}
                  </label>
                  {items[0].include_plan && (
                    <div className="car-care-two">
                      <CarField label={t("carCare.interval_km")}>
                        <input
                          type="number"
                          min="1"
                          max="1000000"
                          value={items[0].interval_km || ""}
                          onChange={(e) =>
                            itemPatch(0, { interval_km: e.target.value })
                          }
                        />
                      </CarField>
                      <CarField label={t("carCare.interval_months")}>
                        <input
                          type="number"
                          min="1"
                          max={CAR_MAX_INTERVAL_MONTHS}
                          value={items[0].interval_months || ""}
                          onChange={(e) =>
                            itemPatch(0, { interval_months: e.target.value })
                          }
                        />
                      </CarField>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="car-care-muted">{t("carCare.select_done")}</p>
                  {items.map((item, index) => (
                    <div
                      className="car-care-service-item"
                      key={item.plan_id || index}
                    >
                      <label className="car-care-check">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            itemPatch(index, { selected: e.target.checked })
                          }
                        />
                        <span>{item.description}</span>
                      </label>
                      {item.selected && (
                        <details>
                          <summary>{t("carCare.details_notes")}</summary>
                          <CarField label={t("carCare.item_notes")}>
                            <textarea
                              rows={2}
                              maxLength={4000}
                              value={item.notes}
                              onChange={(e) =>
                                itemPatch(index, { notes: e.target.value })
                              }
                            />
                          </CarField>
                          <CarPreviousNotes
                            userId={userId}
                            carId={car.id}
                            item={item}
                          />
                        </details>
                      )}
                    </div>
                  ))}
                  <CarField label={t("carCare.add_service")}>
                    <input
                      maxLength={160}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={t("carCare.search_service")}
                    />
                  </CarField>
                  {matches.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="btn-secondary"
                      onClick={() => add(name)}
                    >
                      {name}
                    </button>
                  ))}
                  {search.trim() &&
                    !names.some(
                      (n) =>
                        n.toLocaleLowerCase() ===
                        search.trim().toLocaleLowerCase(),
                    ) &&
                    !items.some(
                      (n) =>
                        n.description.toLocaleLowerCase() ===
                        search.trim().toLocaleLowerCase(),
                    ) && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => add(search)}
                      >
                        {t("carCare.create_service", { name: search.trim() })}
                      </button>
                    )}
                </>
              )}
            </section>
          )}
          <section className="car-care-stack">
            <h3>
              {t(
                revisionOnly
                  ? "carCare.revision_parent_data"
                  : "carCare.revision_data",
              )}
            </h3>
            <div className="car-care-two">
              <CarField
                label={t(
                  revisionOnly
                    ? "carCare.revision_date"
                    : "carCare.service_date",
                )}
              >
                <input
                  required
                  type="date"
                  value={form.date}
                  onChange={(e) => patch("date", e.target.value)}
                />
              </CarField>
              <CarField label={t("carCare.km")}>
                <input
                  required
                  type="number"
                  min="0"
                  max="5000000"
                  value={form.km}
                  onChange={(e) => patch("km", e.target.value)}
                />
              </CarField>
            </div>
            <CarField label={t("carCare.workshop")}>
              <input
                maxLength={200}
                value={form.workshop}
                onChange={(e) => patch("workshop", e.target.value)}
              />
            </CarField>
            <CarField
              label={t(
                revisionOnly
                  ? "carCare.revision_total_amount"
                  : "carCare.total_amount",
              )}
            >
              <input
                inputMode="decimal"
                value={form.amount}
                onChange={(e) => patch("amount", e.target.value)}
              />
            </CarField>
            <CarField label={t("carCare.general_notes")}>
              <textarea
                maxLength={4000}
                rows={3}
                value={form.notes}
                onChange={(e) => patch("notes", e.target.value)}
              />
            </CarField>
          </section>
        </fieldset>
        <CarField label={t("carCare.attach_receipts")}>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            multiple
            disabled={busy}
            onChange={async (e) => {
              const chosen = Array.from(e.target.files || []);
              e.target.value = "";
              try {
                if (files.length + chosen.length > 5)
                  throw new Error("carCare.file_invalid");
                for (const file of chosen) await validateCarFile(file);
                setFiles((prev) => [...prev, ...chosen]);
                setError(null);
              } catch (err) {
                setError(err);
              }
            }}
          />
        </CarField>
        {files.map((file, i) => (
          <div key={`${file.name}-${i}`} className="car-care-file">
            <span>{file.name}</span>
            <button
              type="button"
              className="car-care-link"
              disabled={busy}
              onClick={() => setFiles((prev) => prev.filter((_, n) => n !== i))}
            >
              {t("carCare.remove_file")}
            </button>
          </div>
        ))}
        <p className="car-care-muted">
          {t(
            revisionOnly
              ? "carCare.revision_parent_hint"
              : form.kind === "service"
                ? "carCare.single_hint"
                : "carCare.service_hint",
          )}
        </p>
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
          <button className="btn-primary" type="submit" disabled={busy}>
            {t(
              busy
                ? "common.saving"
                : saved
                  ? "carCare.retry_attachments"
                  : "carCare.save_service",
            )}
          </button>
        </ActionBar>
      </form>
    </AppModal>
  );
}
