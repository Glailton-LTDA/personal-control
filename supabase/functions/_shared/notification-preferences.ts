import config from "./notification-preferences.json" with { type: "json" };
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.119.0";
export const preferenceFields = Object.values(config.categories).join(",") +
  ",finance_reminder_days,show_medication_details";
export function pushCategoryEnabled(
  value: Record<string, unknown>,
  category: string,
): boolean {
  if (!Object.hasOwn(config.categories, category)) return false;
  const field = config.categories[category as keyof typeof config.categories];
  return value[field] !== false;
}
export async function readPushPreferences(db: SupabaseClient, userId: string) {
  const { data, error } = await db.from("notification_settings").select(
    preferenceFields,
  ).eq("user_id", userId).maybeSingle<
    typeof config.defaults & { show_medication_details: boolean }
  >();
  if (error) throw new Error("notification_preferences_unavailable");
  return { ...config.defaults, show_medication_details: false, ...data };
}
