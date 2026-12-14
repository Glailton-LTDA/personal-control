import config from "../../supabase/functions/_shared/notification-preferences.json";
import { supabase } from "./supabase";
export const NOTIFICATION_TYPES = config.categories;
export const NOTIFICATION_DEFAULTS = config.defaults;
export const NOTIFICATION_PREFERENCE_FIELDS = Object.keys(NOTIFICATION_DEFAULTS)
  .join(",");
export const notificationPreferencesKey = (
  userId,
) => ["notification-preferences", userId];
const offsets = (values) =>
  Array.isArray(values) && values.length >= 1 && values.length <= 4 &&
  new Set(values).size === values.length && values.every((n) =>
    Number.isInteger(n) && n >= 0 && n <= 10080
  );
const integer = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
export function normalizeNotificationPreferences(value) {
  return Object.fromEntries(
    Object.entries(NOTIFICATION_DEFAULTS).map(([key, fallback]) => {
      const data = value?.[key];
      const valid = typeof fallback === "boolean"
        ? typeof data === "boolean"
        : Array.isArray(fallback)
        ? offsets(data)
        : integer(data, key === "finance_reminder_days" ? 30 : 1440);
      return [
        key,
        Array.isArray(fallback)
          ? [...(valid ? data : fallback)]
          : valid
          ? data
          : fallback,
      ];
    }),
  );
}
export async function readNotificationPreferences(userId) {
  if (!userId) throw new Error("auth_required");
  const { data, error } = await supabase.from("notification_settings").select(
    NOTIFICATION_PREFERENCE_FIELDS,
  ).eq("user_id", userId).maybeSingle();
  if (error) throw new Error("notification_preferences_read");
  return normalizeNotificationPreferences(data);
}
export async function saveNotificationPreferences(userId, values) {
  if (!userId) throw new Error("auth_required");
  const keys = Object.keys(values || {});
  const normalized = normalizeNotificationPreferences(values);
  if (
    !keys.length ||
    keys.some((key) =>
      !Object.hasOwn(NOTIFICATION_DEFAULTS, key) ||
      JSON.stringify(normalized[key]) !== JSON.stringify(values[key])
    )
  ) {
    throw new Error("notification_preferences_invalid");
  }
  const patch = Object.fromEntries(keys.map((key) => [key, normalized[key]]));
  const { data, error } = await supabase.from("notification_settings")
    .upsert({ user_id: userId, ...patch }, { onConflict: "user_id" })
    .select(NOTIFICATION_PREFERENCE_FIELDS).single();
  if (
    error || !data ||
    keys.some((key) =>
      JSON.stringify(data[key]) !== JSON.stringify(normalized[key])
    )
  ) {
    throw new Error("notification_preferences_save");
  }
  return normalizeNotificationPreferences(data);
}

export function notificationOffsetLabel(t, minutes) {
  if (minutes === 0) return t("pushPrefs.at_time");
  const unit = minutes % 1440 === 0
    ? "days"
    : minutes % 60 === 0
    ? "hours"
    : "minutes";
  return t(`pushPrefs.${unit}`, {
    count: minutes / (unit === "days" ? 1440 : unit === "hours" ? 60 : 1),
  });
}
