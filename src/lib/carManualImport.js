import { supabase } from "./supabase";
import { offlineIdentity } from "./offline/owner";
import { carPlanPayload, carInteger } from "./carMaintenance";
const identity = async (userId) => {
  if (!userId || (await offlineIdentity()) !== userId)
    throw new Error("carCare.auth_required");
};
export async function extractCarManual(
  userId,
  carId,
  documentId,
  mode,
  language,
  requestId,
  signal,
) {
  await identity(userId);
  if (
    !carId ||
    !documentId ||
    !requestId ||
    !["normal", "severe"].includes(mode) ||
    !["pt", "en", "es"].includes(language)
  )
    throw new Error("carCare.invalid_text");
  const { data, error } = await supabase.functions.invoke(
    "car-manual-extract",
    {
      body: {
        car_id: carId,
        document_id: documentId,
        mode,
        language,
        request_id: requestId,
      },
      signal,
    },
  );
  await identity(userId);
  if (error) {
    let code;
    try {
      code = (await error.context?.json())?.code;
    } catch {
      /* Controlled UI errors only. */
    }
    throw new Error(
      `carCare.${["manual_import_limit", "manual_processing", "manual_unavailable", "manual_timeout", "manual_provider_error", "manual_invalid_result", "manual_file_invalid"].includes(code) ? code : code === "auth_required" || code === "not_authorized" ? "auth_required" : "manual_extract_error"}`,
    );
  }
  if (
    !data?.result ||
    !Array.isArray(data.result.items) ||
    data.result.items.length > 60
  )
    throw new Error("carCare.manual_extract_error");
  return data.result;
}
export function importedCarPlanRows(rows, existing, carId, documentId, mode) {
  if (!carId || !documentId || !["normal", "severe"].includes(mode))
    throw new Error("carCare.invalid_text");
  const selected = rows.filter((row) => row.selected);
  if (!selected.length) throw new Error("carCare.choose_services");
  if (selected.length + existing.length > 100)
    throw new Error("carCare.plan_limit");
  const names = new Set(
    existing.map((row) => row.description.trim().toLowerCase()),
  );
  if (selected.some((row) => names.has(row.description.trim().toLowerCase())))
    throw new Error("carCare.manual_existing_service");
  const proposed = selected.map((row) => ({
    ...row,
    car_id: carId,
    source_document_id: documentId,
    source_page: carInteger(row.source_page, 10000, 1),
    usage_mode: mode,
    enabled: true,
    reminders_enabled: true,
    reference_km: "",
    reference_date: "",
  }));
  carPlanPayload(proposed);
  return proposed;
}
