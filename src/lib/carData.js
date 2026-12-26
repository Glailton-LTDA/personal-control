import { supabase } from "./supabase";
import { offlineIdentity } from "./offline/owner";
import {
  carDate,
  carMoney,
  carPlanPayload,
  carServicePayload,
  carManualUrl,
} from "./carMaintenance";
export const CAR_DOCUMENT_FIELDS =
  "id,car_id,service_id,kind,file_name,content_type,size_bytes,storage_path,ready,created_at";
export const CAR_SERVICE_FIELDS =
  "id,car_id,service_date,description,km_at_service,amount,notes,entry_kind,workshop,service_items,created_at,updated_at";
const bucket = "car-documents";
const auth = async (id) => {
  if (!id || (await offlineIdentity()) !== id)
    throw new Error("carCare.auth_required");
};
const checked = ({ data, error }) => {
  if (error)
    throw new Error(
      error.code === "23505" &&
        error.message?.includes("car_plan_items_name_unique")
        ? "carCare.manual_existing_service"
        : error.message === "duplicate_service"
          ? "carCare.duplicate_service"
          : error.message === "request_conflict"
            ? "carCare.conflict"
            : error.message === "car_plan_limit"
              ? "carCare.plan_limit"
              : "carCare.error",
    );
  return data;
};
export async function loadCarOverview(userId, carId) {
  await auth(userId);
  if (!carId) throw new Error("carCare.error");
  return checked(
    await supabase.rpc("car_maintenance_overview", { p_car_id: carId }),
  );
}
export async function saveCarPlan(userId, carId, items) {
  await auth(userId);
  const rows = carPlanPayload(
    items.map((item) => ({ ...item, car_id: carId })),
  );
  checked(
    await supabase
      .from("car_plan_items")
      .upsert(rows, { onConflict: "id" })
      .select("id"),
  );
  await auth(userId);
}
export async function recordCarService(userId, carId, requestId, form, items) {
  await auth(userId);
  const payload = carServicePayload(form, items);
  return checked(
    await supabase.rpc("car_record_service", {
      p_car_id: carId,
      p_request_id: requestId,
      p_payload: payload,
    }),
  );
}
export async function recordCarRevision(
  userId,
  carId,
  requestId,
  form,
  items = [],
) {
  await auth(userId);
  if (!carId || !requestId || form.kind !== "revision")
    throw new Error("carCare.invalid_text");
  const payload = carServicePayload(form, items, { allowEmptyRevision: true });
  const result = checked(
    await supabase.rpc("car_record_service", {
      p_car_id: carId,
      p_request_id: requestId,
      p_payload: payload,
    }),
  );
  await auth(userId);
  return result;
}
// A revision is edited atomically using its current version; its identity and total remain unchanged.
export async function saveCarRevisionServices(
  userId,
  carId,
  entry,
  additions,
  editIndex = null,
) {
  await auth(userId);
  if (
    entry?.car_id !== carId ||
    entry?.entry_kind !== "revision" ||
    !Array.isArray(additions) ||
    !additions.length
  )
    throw new Error("carCare.invalid_text");
  const old = entry.service_items || [];
  if (
    editIndex !== null &&
    (!Number.isInteger(editIndex) ||
      editIndex < 0 ||
      editIndex >= old.length ||
      additions.length !== 1)
  )
    throw new Error("carCare.invalid_text");
  const added = additions.map((row) => ({
    ...row,
    match_plan:
      editIndex === null ||
      row.description.trim().toLowerCase() !==
        old[editIndex].description.trim().toLowerCase(),
  }));
  const items = (
    editIndex === null
      ? [...old, ...added]
      : old.map((row, i) => (i === editIndex ? added[0] : row))
  ).map((row) => ({ ...row, selected: true }));
  if (items.length > 30) throw new Error("carCare.revision_limit");
  if (
    new Set(items.map((row) => row.description.trim().toLowerCase())).size !==
    items.length
  )
    throw new Error("carCare.duplicate_service");
  return recordCarRevision(
    userId,
    carId,
    entry.id,
    {
      kind: "revision",
      edit: true,
      expected_updated_at: entry.updated_at,
      date: entry.service_date,
      km: entry.km_at_service,
      amount: entry.amount,
      description: entry.description,
      workshop: entry.workshop || "",
      notes: entry.notes || "",
    },
    items,
  );
}
export async function addLegacyRevisionServices(
  userId,
  carId,
  km,
  date,
  additions,
) {
  await auth(userId);
  if (!carId || !Array.isArray(additions) || !additions.length)
    throw new Error("carCare.choose_services");
  const payload = carServicePayload(
    {
      kind: "revision",
      date,
      km,
      amount: "0",
      description: "legacy",
      workshop: "",
      notes: "",
    },
    additions.map((row) => ({ ...row, selected: true })),
  );
  if (additions.some((row) => !row.id)) throw new Error("carCare.invalid_text");
  const result = checked(
    await supabase.rpc("car_legacy_revision_add_services", {
      p_car_id: carId,
      p_km: payload.km,
      p_date: payload.date,
      p_items: payload.items.map((row, i) => ({
        id: additions[i].id,
        description: row.description,
        notes: row.notes,
      })),
    }),
  );
  await auth(userId);
  return result;
}
export async function listRevisionServiceCandidates(
  userId,
  carId,
  source,
  page = 0,
  signal,
) {
  await auth(userId);
  if (
    !carId ||
    !["legacy", "service"].includes(source?.source) ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 100000 ||
    (source.source === "service" && !source.service_id) ||
    (source.source === "legacy" &&
      (!Number.isInteger(source.km) || source.km < 0 || source.km > 5000000))
  )
    throw new Error("carCare.invalid_history_filter");
  let query = supabase.rpc("car_revision_service_candidates", {
    p_car_id: carId,
    p_source: source.source,
    p_service_id: source.service_id || null,
    p_km: source.source === "legacy" ? source.km : null,
    p_page: page,
  });
  if (signal) query = query.abortSignal(signal);
  const rows = checked(await query) || [];
  await auth(userId);
  return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
}
export async function listCarServices(userId, carId, page = 0) {
  await auth(userId);
  const rows =
    checked(
      await supabase
        .from("car_services")
        .select(CAR_SERVICE_FIELDS)
        .eq("car_id", carId)
        .eq("entry_kind", "service")
        .order("service_date", { ascending: false })
        .order("id", { ascending: false })
        .range(page * 20, page * 20 + 20),
    ) || [];
  return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
}
// Group pagination is performed on the server, never on a page of raw services.
export async function listCarRevisions(
  userId,
  carId,
  page = 0,
  filters = {},
  signal,
) {
  await auth(userId);
  const search = (filters.search || "").trim();
  const kind = filters.kind || "all";
  const km =
    filters.km === "" || filters.km == null ? null : Number(filters.km);
  if (
    !carId ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 100000 ||
    search.length > 100 ||
    !["all", "revision", "service"].includes(kind) ||
    (km !== null && (!Number.isInteger(km) || km < 0 || km > 5000000))
  )
    throw new Error("carCare.invalid_history_filter");
  let q = supabase.rpc("car_revision_history", {
    p_car_id: carId,
    p_page: page,
    p_search: search,
    p_kind: kind,
    p_km: km,
  });
  if (signal) q = q.abortSignal(signal);
  const rows = checked(await q) || [];
  await auth(userId);
  return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
}
export async function loadCarService(userId, carId, serviceId, signal) {
  await auth(userId);
  if (!carId || !serviceId) throw new Error("carCare.error");
  let q = supabase
    .from("car_services")
    .select(CAR_SERVICE_FIELDS)
    .eq("car_id", carId)
    .eq("id", serviceId)
    .single();
  if (signal) q = q.abortSignal(signal);
  const row = checked(await q);
  await auth(userId);
  if (!row) throw new Error("carCare.error");
  return row;
}
export async function listCarRevisionItems(
  userId,
  carId,
  km,
  page = 0,
  signal,
) {
  await auth(userId);
  if (!carId || !Number.isInteger(km) || !Number.isInteger(page) || page < 0)
    throw new Error("carCare.invalid_history_filter");
  let q = supabase.rpc("car_legacy_revision_items", {
    p_car_id: carId,
    p_km: km,
    p_page: page,
  });
  if (signal) q = q.abortSignal(signal);
  const rows = checked(await q) || [];
  await auth(userId);
  return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
}
export async function removeCarRevisionService(userId, carId, entry, index) {
  await auth(userId);
  if (
    entry?.car_id !== carId ||
    entry.entry_kind !== "revision" ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= (entry.service_items?.length || 0)
  )
    throw new Error("carCare.invalid_text");
  return recordCarRevision(
    userId,
    carId,
    entry.id,
    {
      kind: "revision",
      edit: true,
      expected_updated_at: entry.updated_at,
      date: entry.service_date,
      km: entry.km_at_service,
      amount: entry.amount,
      description: entry.description,
      workshop: entry.workshop || "",
      notes: entry.notes || "",
    },
    entry.service_items
      .filter((_, i) => i !== index)
      .map((row) => ({ ...row, selected: true })),
  );
}
export async function removeLegacyRevisionService(userId, carId, km, item) {
  await auth(userId);
  if (
    !carId ||
    !item?.id ||
    !Object.hasOwn(item, "updated_at") ||
    !Number.isInteger(km)
  )
    throw new Error("carCare.invalid_text");
  checked(
    await supabase.rpc("car_legacy_revision_remove_service", {
      p_car_id: carId,
      p_km: km,
      p_item_id: item.id,
      p_expected_updated_at: item.updated_at,
    }),
  );
  await auth(userId);
}
export async function loadLegacyRevisionFinancials(userId, carId, km, signal) {
  await auth(userId);
  if (!carId || !Number.isInteger(km)) throw new Error("carCare.invalid_text");
  let q = supabase.rpc("car_legacy_revision_financials", {
    p_car_id: carId,
    p_km: km,
  });
  if (signal) q = q.abortSignal(signal);
  const result = checked(await q);
  await auth(userId);
  return result;
}
export async function saveLegacyRevisionTotal(
  userId,
  carId,
  km,
  amount,
  version,
) {
  await auth(userId);
  if (!carId || !Number.isInteger(km) || !version)
    throw new Error("carCare.invalid_text");
  checked(
    await supabase.rpc("car_legacy_revision_set_total", {
      p_car_id: carId,
      p_km: km,
      p_amount: carMoney(amount),
      p_expected_version: version,
    }),
  );
  await auth(userId);
}
export async function updateCarRevisionItem(userId, carId, rowId, patch) {
  await auth(userId);
  const values = {};
  if (typeof patch.notes === "string" && patch.notes.length <= 4000)
    values.notes = patch.notes;
  if (["DONE", "PENDING", "SKIPPED"].includes(patch.status)) {
    values.status = patch.status;
    values.completed = patch.status === "DONE";
  }
  if (Object.hasOwn(patch, "service_date")) {
    if (!carDate(patch.service_date)) throw new Error("carCare.invalid_date");
    values.service_date = patch.service_date;
  }
  if (!carId || !rowId || !Object.keys(values).length)
    throw new Error("carCare.invalid_text");
  const rows = checked(
    await supabase
      .from("car_maintenance")
      .update({ ...values, updated_at: new Date().toISOString() })
      .eq("car_id", carId)
      .eq("id", rowId)
      .select("id"),
  );
  await auth(userId);
  if (!rows?.length) throw new Error("carCare.error");
}
export async function listCarDocuments(
  userId,
  carId,
  serviceId = null,
  page = 0,
  signal,
) {
  await auth(userId);
  let q = supabase
    .from("car_documents")
    .select(CAR_DOCUMENT_FIELDS)
    .eq("car_id", carId)
    .eq("ready", true);
  q = serviceId ? q.eq("service_id", serviceId) : q.eq("kind", "manual");
  q = q
    .order("created_at", { ascending: false })
    .order("id")
    .range(page * 20, page * 20 + 20);
  if (signal) q = q.abortSignal(signal);
  const rows = checked(await q) || [];
  await auth(userId);
  return { rows: rows.slice(0, 20), hasMore: rows.length > 20 };
}
export async function saveCarManualLink(userId, carId, fields) {
  await auth(userId);
  const manual_url = carManualUrl(fields.manual_url);
  const values = {
    manual_url,
    manufacturer: (fields.manufacturer || "").trim().slice(0, 80) || null,
    model: (fields.model || "").trim().slice(0, 120) || null,
    engine: (fields.engine || "").trim().slice(0, 80) || null,
    model_year: fields.model_year ? Number(fields.model_year) : null,
  };
  if (
    values.model_year &&
    (!Number.isInteger(values.model_year) ||
      values.model_year < 1900 ||
      values.model_year > 2200)
  )
    throw new Error("carCare.invalid_number");
  const rows = checked(
    await supabase
      .from("cars")
      .update(values)
      .eq("id", carId)
      .eq("user_id", userId)
      .select("id"),
  );
  if (!rows?.length) throw new Error("carCare.error");
}
export async function validateCarFile(file, kind = "receipt") {
  if (!file || file.size > 10485760) throw new Error("carCare.file_large");
  const extensions = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  };
  if (
    !file.size ||
    !extensions[file.type] ||
    (kind === "manual" && file.type !== "application/pdf")
  )
    throw new Error("carCare.file_invalid");
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature =
    file.type === "application/pdf"
      ? b[0] === 37 && b[1] === 80 && b[2] === 68 && b[3] === 70
      : file.type === "image/jpeg"
        ? b[0] === 255 && b[1] === 216 && b[2] === 255
        : file.type === "image/png"
          ? b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71
          : b[0] === 82 &&
            b[1] === 73 &&
            b[2] === 70 &&
            b[3] === 70 &&
            b[8] === 87 &&
            b[9] === 69 &&
            b[10] === 66 &&
            b[11] === 80;
  if (!signature) throw new Error("carCare.file_invalid");
  return extensions[file.type];
}
export async function uploadCarDocument(
  userId,
  carId,
  file,
  { kind = "receipt", serviceId = null } = {},
) {
  await auth(userId);
  const ext = await validateCarFile(file, kind);
  await auth(userId);
  const id = crypto.randomUUID();
  const path = `${carId}/${id}.${ext}`;
  checked(
    await supabase.from("car_documents").insert({
      id,
      car_id: carId,
      service_id: serviceId,
      kind,
      file_name: file.name.slice(0, 200),
      content_type: file.type,
      size_bytes: file.size,
      storage_path: path,
    }),
  );
  try {
    await auth(userId);
    checked(
      await supabase.storage
        .from(bucket)
        .upload(path, file, { contentType: file.type, upsert: false }),
    );
    await auth(userId);
    checked(
      await supabase
        .from("car_documents")
        .update({ ready: true })
        .eq("id", id)
        .eq("car_id", carId)
        .select("id")
        .single(),
    );
  } catch {
    await auth(userId);
    // Metadata remains authorized until cleanup finishes; no orphan public file.
    const removed = await supabase.storage.from(bucket).remove([path]);
    if (!removed.error) {
      await auth(userId);
      await supabase
        .from("car_documents")
        .delete()
        .eq("id", id)
        .eq("car_id", carId);
    }
    throw new Error("carCare.attachment_retry");
  }
  return id;
}
export async function carDocumentUrl(userId, document) {
  await auth(userId);
  const data = checked(
    await supabase.storage
      .from(bucket)
      .createSignedUrl(document.storage_path, 60, {
        download: document.file_name,
      }),
  );
  await auth(userId);
  const url = carManualUrl(data?.signedUrl);
  if (!url) throw new Error("carCare.error");
  return url;
}
export async function loadCarNotifications(userId, today, readBefore) {
  await auth(userId);
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 14);
  let query = supabase.from("car_plan_status")
        .select(
          "id,car_id,car_name,description,next_km,next_date,current_km,last_service_date,last_service_km,updated_at",
        )
        .eq("user_id", userId)
        .eq("enabled", true)
        .eq("is_hidden", false)
        .eq("reminders_enabled", true)
        .or(
          `next_date.lte.${day.toISOString().slice(0, 10)},km_remaining.lte.500`,
        )
        .order("id");
  if (Date.parse(readBefore) >= Date.parse(`${today}T00:00:00`)) query = query.gt("updated_at", readBefore);
  return checked(await query.limit(51)) || [];
}

export async function listCarPreviousNotes(userId, carId, item) {
  await auth(userId);
  if (typeof item?.description !== "string" || !item.description.trim())
    throw new Error("carCare.invalid_text");
  const [recent, legacy] = await Promise.all([
    supabase
      .from("car_services")
      .select("id,service_date,km_at_service,service_items")
      .eq("car_id", carId)
      .contains("service_items", [
        item.plan_id
          ? { plan_id: item.plan_id }
          : { description: item.description },
      ])
      .order("service_date", { ascending: false })
      .order("id")
      .limit(10),
    supabase
      .from("car_maintenance")
      .select("id,service_date,km_milestone,notes")
      .eq("car_id", carId)
      .ilike("description", item.description.replace(/[\\%_]/g, "\\$&"))
      .not("notes", "is", null)
      .order("km_milestone", { ascending: false })
      .order("id")
      .limit(10),
  ]);
  checked(recent);
  checked(legacy);
  return [
    ...(recent.data || []).flatMap((row) =>
      (row.service_items || [])
        .filter(
          (part) =>
            (item.plan_id
              ? part.plan_id === item.plan_id
              : part.description === item.description) && part.notes,
        )
        .map((part) => ({
          id: row.id,
          date: row.service_date,
          km: row.km_at_service,
          notes: part.notes,
        })),
    ),
    ...(legacy.data || [])
      .filter((row) => row.notes)
      .map((row) => ({
        id: row.id,
        date: row.service_date,
        km: row.km_milestone,
        notes: row.notes,
      })),
  ];
}
