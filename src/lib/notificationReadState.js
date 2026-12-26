import { supabase } from "./supabase";
import { offlineIdentity } from "./offline/owner";
export const EMPTY_NOTIFICATION_READS = { watermarks: {}, receipts: [] };
export const notificationReadsKey = (userId) => ["notification-reads", userId];
async function owner(userId) {
  if (!userId || (await offlineIdentity()) !== userId)
    throw new Error("notifications.auth_required");
}
function checked(data, error) {
  if (
    error ||
    !data ||
    !data.watermarks ||
    typeof data.watermarks !== "object" ||
    Array.isArray(data.watermarks) ||
    !Array.isArray(data.receipts)
  )
    throw new Error(
      error?.message === "notification_read_limit"
        ? "notifications.read_limit"
        : "notifications.read_error",
    );
  return data;
}
export async function loadNotificationReads(userId) {
  await owner(userId);
  const { data, error } = await supabase.rpc("notification_read_state");
  await owner(userId);
  return checked(data, error);
}
export async function markNotificationsRead(userId, { sources, items } = {}) {
  await owner(userId);
  if (
    sources
      ? !Array.isArray(sources) ||
        !sources.length ||
        sources.length > 32 ||
        items
      : !Array.isArray(items) || !items.length || items.length > 100
  )
    throw new Error("notifications.read_error");
  const { data, error } = await supabase.rpc("notification_mark_read", {
    p_sources: sources || null,
    p_items: items || [],
  });
  await owner(userId);
  return checked(data, error);
}
const receiptIndexes = new WeakMap();
export function notificationTimestamp(value) {
  const ms = Date.parse(value);
  const fraction = typeof value === "string" ? value.match(/\.(\d+)/)?.[1] : "";
  return ms * 1000 + Number((fraction || "").slice(3, 6).padEnd(3, "0"));
}
export function notificationIsRead(state, source, key, eventAt) {
  const stamp = notificationTimestamp(eventAt);
  if (!Number.isFinite(stamp)) return false;
  if (notificationTimestamp(state?.watermarks?.[source]) >= stamp) return true;
  if (!state || typeof state !== "object") return false;
  if (!receiptIndexes.has(state))
    receiptIndexes.set(
      state,
      new Map(
        (state.receipts || []).map((row) => [
          `${row.source}\0${row.key}`,
          notificationTimestamp(row.event_at),
        ]),
      ),
    );
  return receiptIndexes.get(state).get(`${source}\0${key}`) >= stamp;
}
export const notificationDayStart = (today) =>
  new Date(`${today}T00:00:00`).toISOString();
export function notificationEventAt(today, updatedAt) {
  const day = notificationDayStart(today);
  return Date.parse(updatedAt) > Date.parse(day) ? updatedAt : day;
}

export function notificationReadVersion(state, source) {
  return JSON.stringify([
    state?.watermarks?.[source] || "",
    (state?.receipts || [])
      .filter((row) => row.source === source)
      .map((row) => [row.key, row.event_at]),
  ]);
}
