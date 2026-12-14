import { supabase } from '../supabase';
import { recordDose } from '../treatments';

export const NOTIFICATION_FRAGMENT = '#pc-notification=';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
export function validNotificationIntent(value) {
  return !!value && ['take', 'snooze'].includes(value.action) &&
    uuid(value.ownerId) && uuid(value.reminderId) && uuid(value.requestId) &&
    instant(value.remindAt) && instant(value.createdAt);
}
export function readNotificationIntent(hash) {
  if (!hash.startsWith(NOTIFICATION_FRAGMENT) || hash.length > 2048) return null;
  try {
    const value = JSON.parse(decodeURIComponent(hash.slice(NOTIFICATION_FRAGMENT.length)));
    return validNotificationIntent(value) ? value : null;
  } catch { return null; }
}
export function createNotificationIntent(userId, row, action) {
  return { ownerId: userId, reminderId: row.id, remindAt: row.remind_at,
    action, createdAt: new Date().toISOString(), requestId: crypto.randomUUID() };
}
const checked = result => {
  if (result.error) throw new Error('notification_action_failed');
  return result.data;
};

// Only called after a user action. No background polling, offline writes or
// credentials in the worker. The authenticated server remains authoritative.
export async function runHealthNotificationAction(userId, intent) {
  if (!userId || !validNotificationIntent(intent) || intent.ownerId !== userId)
    throw new Error('notification_wrong_account');
  const age = Date.now() - Date.parse(intent.createdAt);
  if (age < -5000 || age > 15 * 60000) throw new Error('notification_action_expired');
  const auth = await supabase.auth.getUser();
  if (auth.error) throw new Error('notification_action_failed');
  if (auth.data?.user?.id !== userId) throw new Error('notification_wrong_account');
  const row = checked(await supabase.from('health_reminders')
    .select('id,medication_id,scheduled_at,remind_at,dismissed_at')
    .eq('user_id', userId).eq('id', intent.reminderId).maybeSingle());
  if (!row || row.dismissed_at || Date.parse(row.remind_at) !== Date.parse(intent.remindAt)) return 'already_handled';
  if (Date.parse(row.remind_at) > Date.now()) throw new Error('notification_action_unavailable');
  if (intent.action === 'snooze') {
    // Compare-and-set prevents another click/device from postponing it twice.
    // Existing reset_delivery trigger clears delivery and claim timestamps.
    const updated = checked(await supabase.from('health_reminders')
      .update({ remind_at: new Date(Date.parse(intent.createdAt) + 10 * 60000).toISOString() })
      .eq('user_id', userId).eq('id', row.id).eq('remind_at', row.remind_at)
      .is('dismissed_at', null).select('id').maybeSingle());
    return updated ? 'snoozed' : 'already_handled';
  }
  if (!row.medication_id || Date.parse(row.scheduled_at) > Date.now()) throw new Error('notification_action_unavailable');
  const dose = checked(await supabase.from('health_doses').select('id')
    .eq('user_id', userId).eq('medication_id', row.medication_id)
    .eq('scheduled_at', row.scheduled_at).maybeSingle());
  // Never overwrite a dose another device has recorded or explicitly skipped.
  if (dose) return 'already_handled';
  const schedule = checked(await supabase.from('health_medication_schedules')
    .select('dose_text_snapshot,effective_until').eq('user_id', userId)
    .eq('medication_id', row.medication_id).lte('effective_from', row.scheduled_at)
    .order('effective_from', { ascending: false }).order('revision', { ascending: false })
    .limit(1).maybeSingle());
  if (!schedule || (schedule.effective_until && Date.parse(schedule.effective_until) <= Date.parse(row.scheduled_at)))
    throw new Error('notification_action_unavailable');
  const result = await recordDose(userId, row.medication_id, row.scheduled_at, 'taken', {
    takenAt: intent.createdAt, amount: schedule.dose_text_snapshot,
    expectedVersion: 0, p_request_id: intent.requestId,
  });
  if (result.error) throw new Error('notification_action_failed');
  return 'taken';
}
