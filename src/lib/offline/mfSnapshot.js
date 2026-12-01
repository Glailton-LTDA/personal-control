import { db } from './db';
import { offlineIdentity } from './owner';
import { withQueueLock } from './syncMonitor';

export const MF_SNAPSHOT_TTL = 600000;
const version = 1;
const key = (owner) => `mf-snapshot:${owner}`;

// Bulk server operations expire freshness without discarding the usable cache.
export async function expireMfSnapshot(owner) {
  if (!owner) return;
  await withQueueLock(`mf-snapshot:${owner}`, () => db.cache_meta.delete(key(owner)));
}

// IndexedDB metadata disappears with the cache, unlike localStorage markers.
export async function withMfSnapshot(owner, pull) {
  return withQueueLock(`mf-snapshot:${owner}`, async () => {
    if (!owner || (await offlineIdentity()) !== owner) return {};
    const cached = await db.cache_meta.get(key(owner));
    const age = Date.now() - cached?.completed_at;
    if (cached?.version === version && age >= 0 && age < MF_SNAPSHOT_TTL)
      return {};
    const result = await pull();
    if ((await offlineIdentity()) !== owner) return {};
    if (result.complete) {
      await db.cache_meta.put({
        key: key(owner),
        owner_id: owner,
        completed_at: Date.now(),
        version,
      });
    }
    return result.rows;
  });
}

// Canonical columns retained for full offline calculation, explicitly projected.
export const MF_SNAPSHOT_COLUMNS = {
  mf_account_groups:
    'id,user_id,parent_id,name,icon,color,show_in_summary,sum_totals,sort_order,created_at,updated_at',
  mf_account_types: 'id,user_id,name,icon,created_at,updated_at',
  mf_accounts:
    'id,user_id,name,account_type,initial_balance,color,icon,image_url,closing_day,due_day,credit_limit,sort_order,is_active,created_at,updated_at,currency,linked_account_id,profile_id,archived_at,card_brand,group_id,ignore_in_totals,closing_dynamic,due_business_days',
  mf_budgets:
    'id,user_id,name,category_id,tag_id,account_id,period_start,period_end,mode,amount,percent_of_income,created_at,updated_at',
  mf_card_settings:
    'id,card_id,user_id,effective_from,closing_day,due_day,closing_dynamic,due_business_days,credit_limit,linked_account_id,created_at',
  mf_categories:
    'id,user_id,name,type,parent_id,color,icon,sort_order,is_archived,created_at,updated_at',
  mf_goal_contributions:
    'id,user_id,goal_id,kind,amount,contribution_date,notes,created_at,transaction_id,updated_at',
  mf_goals:
    'id,user_id,name,target_amount,initial_amount,target_date,account_id,color,icon,status,created_at,updated_at,account_ids',
  mf_invoices:
    'id,user_id,card_id,close_date,due_date,total,total_source,paid_total,status,paid_at,notes,created_at,updated_at',
  mf_profiles: 'id,user_id,name,color,sort_order,created_at',
  mf_responsibles:
    'id,user_id,name,email,color,is_main,is_archived,created_at,updated_at',
  mf_saved_reports: 'id,user_id,name,filters,created_at,updated_at',
  mf_tags: 'id,user_id,name,color,created_at,updated_at',
  mf_transaction_tags: 'transaction_id,tag_id,user_id,created_at',
  mf_transactions:
    'id,user_id,account_id,transfer_account_id,type,description,amount,payment_date,due_date,effective_date,status,category_id,responsible_id,notes,attachment_path,recurrence,installments_current,installments_total,parent_transaction_id,created_at,updated_at,invoice_close,is_fixed,email_sent,auto_settle',
};
