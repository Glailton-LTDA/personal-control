import React, { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  carCatalogKey,
  carCatalogName,
  createCarCatalogService,
  listCarServiceCatalog,
} from "../../lib/carServiceCatalog";
import AppModal from "../AppModal";
import { CarError, CarField } from "./CarCareUI";

const key = (name) => name.trim().toLocaleLowerCase();
const searchKey = (name) =>
  key(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
export function CarServiceCatalog({
  userId,
  selected = [],
  onChange,
  knownNames = [],
  limit = Infinity,
  busy = false,
  customName,
  onCustomNameChange,
  customNotes = "",
  onCustomNotesChange,
  onBusyChange,
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const [search, setSearch] = useState(""),
    [category, setCategory] = useState("all"),
    [localCustom, setLocalCustom] = useState(""),
    [creating, setCreating] = useState(false),
    [error, setError] = useState(null);
  const custom = customName ?? localCustom;
  const setCustom = onCustomNameChange || setLocalCustom;
  const alive = useRef(true),
    flight = useRef(false);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const query = useQuery({
    queryKey: carCatalogKey(userId),
    queryFn: ({ signal }) => listCarServiceCatalog(userId, signal),
    enabled: Boolean(userId),
    staleTime: 300000,
    gcTime: 300000,
    retry: 1,
  });
  const rows = useMemo(
    () =>
      (query.data || []).map((row) => ({
        ...row,
        name: carCatalogName(row, i18n.language),
      })),
    [query.data, i18n.language],
  );
  const categories = [...new Set(rows.map((row) => row.category))];
  const names = new Set(knownNames.map(key));
  const chosenItem = (row) =>
    selected.find(
      (item) =>
        item.catalog_id === row.id || key(item.description) === key(row.name),
    );
  const existingItem = (row) =>
    names.has(key(row.name)) ||
    names.has(key(row.description)) ||
    Object.values(row.labels || {}).some((name) => names.has(key(name)));
  const visible = rows.filter(
    (row) =>
      (category === "all" || category === row.category) &&
      searchKey(row.name).includes(searchKey(search)),
  );
  const missing = [
    ...new Map(
      visible
        .filter((row) => !existingItem(row) && !chosenItem(row))
        .map((row) => [key(row.name), row]),
    ).values(),
  ];
  const filtered = category !== "all" || search.trim();
  const add = (row) =>
    onChange([
      ...selected,
      {
        id: crypto.randomUUID(),
        catalog_id: row.id,
        description: row.name,
        notes: row.notes || "",
        plan_id: null,
      },
    ]);
  return (
    <div className="car-care-stack">
      <p className="car-care-muted">{t("carCare.catalog_general_hint")}</p>
      <div className="car-care-two">
        <CarField label={t("carCare.catalog_search")}>
          <input
            type="search"
            maxLength={160}
            value={search}
            disabled={busy}
            onChange={(e) => setSearch(e.target.value)}
          />
        </CarField>
        <CarField label={t("carCare.catalog_category")}>
          <select
            value={category}
            disabled={busy}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">{t("carCare.catalog_all_categories")}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {t(`carCare.catalog_group_${c}`)}
              </option>
            ))}
          </select>
        </CarField>
      </div>
      {onChange && query.isSuccess && (
        <div className="car-care-wrap">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || !missing.length || selected.length >= limit}
            onClick={() =>
              onChange([
                ...selected,
                ...missing
                  .slice(0, Math.max(0, limit - selected.length))
                  .map((row) => ({
                    id: crypto.randomUUID(),
                    catalog_id: row.id,
                    description: row.name,
                    notes: "",
                    plan_id: null,
                  })),
              ])
            }
          >
            {t(
              filtered
                ? "carCare.catalog_select_visible"
                : "carCare.catalog_select_all",
            )}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || !visible.some(chosenItem)}
            onClick={() =>
              onChange(
                selected.filter(
                  (item) => !visible.some((row) => chosenItem(row) === item),
                ),
              )
            }
          >
            {t(
              filtered
                ? "carCare.catalog_clear_visible"
                : "carCare.catalog_clear_all",
            )}
          </button>
        </div>
      )}
      {query.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : query.isError ? (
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
      ) : (
        <div className="car-catalog-options">
          {rows
            .filter(
              (row) =>
                (category === "all" || category === row.category) &&
                searchKey(row.name).includes(searchKey(search)),
            )
            .map((row) => {
              const chosen = chosenItem(row);
              const exists = existingItem(row);
              return (
                <article key={row.id} className="car-catalog-option">
                  {onChange ? (
                    <label className="car-care-check">
                      <input
                        type="checkbox"
                        checked={Boolean(chosen)}
                        disabled={
                          busy ||
                          exists ||
                          (!chosen && selected.length >= limit)
                        }
                        onChange={(e) =>
                          e.target.checked
                            ? add(row)
                            : onChange(
                                selected.filter((item) => item !== chosen),
                              )
                        }
                      />
                      <span>
                        {row.name}
                        {exists && (
                          <small>{t("carCare.revision_already_present")}</small>
                        )}
                      </span>
                    </label>
                  ) : (
                    <strong>{row.name}</strong>
                  )}
                  <small className="car-care-muted">
                    {t(
                      row.user_id
                        ? "carCare.catalog_private"
                        : "carCare.catalog_manual_source",
                      { page: row.source_page },
                    )}
                  </small>
                  {chosen && (
                    <details>
                      <summary>{t("carCare.item_notes")}</summary>
                      <textarea
                        aria-label={t("carCare.catalog_notes_for", {
                          name: row.name,
                        })}
                        maxLength={4000}
                        rows={2}
                        value={chosen.notes}
                        disabled={busy}
                        onChange={(e) =>
                          onChange(
                            selected.map((item) =>
                              item === chosen
                                ? { ...item, notes: e.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </details>
                  )}
                </article>
              );
            })}
          {!rows.some(
            (row) =>
              (category === "all" || category === row.category) &&
              searchKey(row.name).includes(searchKey(search)),
          ) && <p>{t("carCare.catalog_empty")}</p>}
        </div>
      )}
      {onChange && (
        <p role="status">
          {t("carCare.revision_copy_selected", { count: selected.length })}
        </p>
      )}
      <fieldset disabled={busy || creating} className="car-care-stack">
        <CarField
          label={t(
            onChange ? "carCare.service" : "carCare.catalog_custom_name",
          )}
        >
          <input
            maxLength={160}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
        </CarField>
        {onCustomNotesChange && custom.trim() && (
          <CarField label={t("carCare.item_notes")}>
            <textarea
              maxLength={4000}
              rows={2}
              value={customNotes}
              onChange={(e) => onCustomNotesChange(e.target.value)}
            />
          </CarField>
        )}
        <p className="car-care-muted">
          {t(
            onChange
              ? "carCare.catalog_custom_revision_hint"
              : "carCare.catalog_custom_hint",
          )}
        </p>
        <button
          type="button"
          className="btn-secondary"
          disabled={!custom.trim() || (onChange && selected.length >= limit)}
          onClick={async () => {
            if (flight.current) return;
            flight.current = true;
            setCreating(true);
            onBusyChange?.(true);
            setError(null);
            try {
              const row = await createCarCatalogService(userId, custom);
              client.setQueryData(carCatalogKey(userId), (previous) => [
                ...(previous || []),
                row,
              ]);
              if (!alive.current) return;
              if (onChange)
                add({ ...row, name: row.description, notes: customNotes });
              onCustomNotesChange?.("");
              setCustom("");
            } catch (err) {
              if (alive.current) setError(err);
            } finally {
              flight.current = false;
              if (alive.current) {
                setCreating(false);
                onBusyChange?.(false);
              }
            }
          }}
        >
          {t(creating ? "common.saving" : "carCare.catalog_create")}
        </button>
      </fieldset>
      <CarError error={error} />
    </div>
  );
}
export default function CarServiceCatalogDialog({ userId, onClose }) {
  const { t } = useTranslation();
  return (
    <AppModal
      title={t("carCare.catalog_title")}
      closeLabel={t("common.close")}
      onClose={onClose}
      className="car-care-modal"
    >
      <CarServiceCatalog userId={userId} />
    </AppModal>
  );
}
