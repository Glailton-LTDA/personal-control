import { supabase } from "./supabase";
import { offlineIdentity } from "./offline/owner";

export const CAR_CATALOG_FIELDS =
  "id,user_id,description,labels,category,source_file,source_page";
export const carCatalogKey = (userId) => ["car-service-catalog", userId];
async function owner(userId) {
  if (!userId || (await offlineIdentity()) !== userId)
    throw new Error("carCare.auth_required");
}
export async function listCarServiceCatalog(userId, signal) {
  await owner(userId);
  const { data, error } = await supabase
    .from("car_service_catalog")
    .select(CAR_CATALOG_FIELDS)
    .or(`user_id.is.null,user_id.eq.${userId}`)
    .order("description")
    .order("id")
    .limit(501)
    .abortSignal(signal);
  await owner(userId);
  if (error || data?.length > 500) throw new Error("carCare.catalog_error");
  return data || [];
}
export async function createCarCatalogService(userId, description) {
  await owner(userId);
  if (typeof description !== "string") throw new Error("carCare.invalid_text");
  const value = description.trim();
  if (!value || value.length > 160) throw new Error("carCare.invalid_text");
  const { data, error } = await supabase
    .from("car_service_catalog")
    .insert({ user_id: userId, description: value, category: "custom" })
    .select(CAR_CATALOG_FIELDS)
    .single();
  await owner(userId);
  if (error)
    throw new Error(
      error.code === "23505"
        ? "carCare.duplicate_service"
        : "carCare.catalog_error",
    );
  return data;
}
export function carCatalogName(row, language) {
  return row.labels?.[language?.slice(0, 2)] || row.description;
}
