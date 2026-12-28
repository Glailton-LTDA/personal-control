// Pure validation and scheduling shared by forms and the notification feed.
export const CAR_MAX_INTERVAL_MONTHS = 360;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export function carDate(value) {
  if (!datePattern.test(value || "")) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return (
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === value &&
    value >= "1900-01-01" &&
    value <= "2200-01-01"
  );
}
export function carToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
export function carInteger(value, max = 5000000, min = 0) {
  const s = String(value ?? "");
  if (
    !/^\d+$/.test(s) ||
    !Number.isSafeInteger(Number(s)) ||
    Number(s) < min ||
    Number(s) > max
  )
    throw new Error("carCare.invalid_number");
  return Number(s);
}
export function carMoney(value) {
  let s = String(value ?? "").trim();
  if (!s) return "0.00";
  if (!/^\d+(?:[.,]\d+)*$/.test(s)) throw new Error("carCare.invalid_amount");
  if (s.includes(",") && s.includes(".")) {
    const commaDecimal = s.lastIndexOf(",") > s.lastIndexOf(".");
    if (
      !(
        commaDecimal
          ? /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/
          : /^\d{1,3}(?:,\d{3})+\.\d{1,2}$/
      ).test(s)
    )
      throw new Error("carCare.invalid_amount");
    s = commaDecimal
      ? s.replaceAll(".", "").replace(",", ".")
      : s.replaceAll(",", "");
  } else s = s.replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(s))
    throw new Error("carCare.invalid_amount");
  const [whole, fraction = ""] = s.split(".");
  return `${Number(whole)}.${fraction.padEnd(2, "0")}`;
}
export function carManualUrl(value) {
  const s = (value || "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      s.length <= 2000
    )
      return u.href;
  } catch {
    /* controlled validation below */
  }
  throw new Error("carCare.invalid_url");
}
export function carServicePayload(
  form,
  items,
  { allowEmptyRevision = false } = {},
) {
  const selected = items.filter((item) => item.selected);
  if (
    (!selected.length && !(allowEmptyRevision && form.kind === "revision")) ||
    new Set(selected.map((item) => item.description.trim().toLocaleLowerCase()))
      .size !== selected.length
  )
    throw new Error("carCare.choose_services");
  if (!carDate(form.date)) throw new Error("carCare.invalid_date");
  if ((form.notes || "").length > 4000 || (form.workshop || "").length > 200)
    throw new Error("carCare.invalid_text");
  const payload = {
    ...(form.edit
      ? { edit: true, expected_updated_at: form.expected_updated_at }
      : {}),
    kind: form.kind,
    description: form.description,
    date: form.date,
    km: carInteger(form.km),
    amount: carMoney(form.amount),
    workshop: form.workshop.trim(),
    notes: form.notes.trim(),
    items: selected.map((item) => {
      const description = item.description.trim();
      if (
        !description ||
        description.length > 160 ||
        (item.notes || "").length > 4000
      )
        throw new Error("carCare.invalid_text");
      const result = {
        description,
        notes: (item.notes || "").trim(),
        plan_id: item.plan_id || null,
      };
      if (item.match_plan === true) result.match_plan = true;
      if (item.include_plan && !result.plan_id) {
        const km = item.interval_km
          ? carInteger(item.interval_km, 1000000, 1)
          : null;
        const months = item.interval_months
          ? carInteger(item.interval_months, CAR_MAX_INTERVAL_MONTHS, 1)
          : null;
        if (!km && !months) throw new Error("carCare.interval_required");
        Object.assign(result, {
          include_plan: true,
          interval_km: km,
          interval_months: months,
        });
      }
      return result;
    }),
  };
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 65536)
    throw new Error("carCare.revision_limit");
  return payload;
}
export function carPlanPayload(items) {
  if (!items.length || items.length > 100)
    throw new Error("carCare.plan_limit");
  const names = new Set();
  return items.map((item) => {
    const description = item.description.trim();
    if (
      !description ||
      description.length > 160 ||
      names.has(description.toLocaleLowerCase())
    )
      throw new Error("carCare.invalid_text");
    names.add(description.toLocaleLowerCase());
    const interval_km = item.interval_km
      ? carInteger(item.interval_km, 1000000, 1)
      : null;
    const interval_months = item.interval_months
      ? carInteger(item.interval_months, CAR_MAX_INTERVAL_MONTHS, 1)
      : null;
    if (!interval_km && !interval_months)
      throw new Error("carCare.interval_required");
    if (item.reference_date && !carDate(item.reference_date))
      throw new Error("carCare.invalid_date");
    return {
      id: item.id,
      car_id: item.car_id,
      description,
      interval_km,
      interval_months,
      reference_date: item.reference_date || null,
      reference_km:
        item.reference_km === "" || item.reference_km == null
          ? null
          : carInteger(item.reference_km),
      source_page: item.source_page
        ? carInteger(item.source_page, 10000, 1)
        : null,
      ...(Object.hasOwn(item, "source_document_id")
        ? { source_document_id: item.source_document_id || null }
        : {}),
      ...(Object.hasOwn(item, "usage_mode")
        ? { usage_mode: item.usage_mode || null }
        : {}),
      enabled: item.enabled !== false,
      reminders_enabled: item.reminders_enabled !== false,
      updated_at: new Date().toISOString(),
    };
  });
}
export function carPlanState(plan, today = carToday()) {
  const remaining =
    plan.next_km == null
      ? null
      : Number(plan.next_km) - Number(plan.current_km);
  const days = plan.next_date
    ? Math.round(
        (Date.parse(`${plan.next_date}T12:00:00Z`) -
          Date.parse(`${today}T12:00:00Z`)) /
          86400000,
      )
    : null;
  const status =
    remaining == null && days == null
      ? "unknown"
      : (remaining != null && remaining < 0) || (days != null && days < 0)
        ? "overdue"
        : (remaining != null && remaining <= 500) ||
            (days != null && days <= 14)
          ? "soon"
          : (plan.interval_km && remaining == null) ||
              (plan.interval_months && days == null)
            ? "unknown"
            : "ok";
  return { remaining, days, status };
}
export function carErrorKey(error) {
  return typeof error?.message === "string" &&
    /^carCare\.(catalog_error|manual_import_limit|manual_processing|manual_unavailable|manual_timeout|manual_provider_error|manual_invalid_result|manual_file_invalid|manual_extract_error|manual_existing_service|duplicate_service|revision_limit|invalid_history_filter|invalid_number|invalid_amount|invalid_url|choose_services|invalid_date|invalid_text|interval_required|plan_limit|file_invalid|file_large|attachment_retry|auth_required|conflict)$/.test(
      error.message,
    )
    ? error.message
    : "carCare.error";
}

// View model for one saved parent, including newly-created revisions without services.
export function carRevisionSummary(row, fallback = {}) {
  const kind = row.entry_kind || fallback.kind || "revision";
  const items = row.service_items || [];
  const count = kind === "revision" ? items.length : Math.max(items.length, 1);
  return {
    ...fallback,
    group_key: `service:${row.id}`,
    source: "service",
    service_id: row.id,
    km: row.km_at_service ?? fallback.km,
    kind,
    description: row.description,
    service_date: row.service_date ?? fallback.service_date,
    first_date: row.service_date ?? fallback.first_date,
    workshop: row.workshop || null,
    total_amount: String(row.amount ?? fallback.total_amount ?? 0),
    item_count: count,
    done_count: count,
    pending_count: 0,
    skipped_count: 0,
    preview: items.length
      ? items.slice(0, 3).map((item) => item.description)
      : kind === "service"
        ? [row.description]
        : [],
    has_notes: Boolean(row.notes || items.some((item) => item.notes)),
  };
}
