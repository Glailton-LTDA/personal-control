// Only transient private UI state is cleared. IndexedDB queues remain owned and
// inaccessible after logout; deleting them here would lose unsent work.
const OWNER_KEY = 'pc-browser-owner';
const privateLocalKeys = new Set([
  'music-session-state', 'mf_active_profile', 'mf_detail_drill',
  'mf_dashboard_widgets', 'mf_default_transfer_account',
  'pc_selected_trip_v1', 'notes_active_collection_id',
]);
const privateKey = (key) => key?.startsWith('draft_') ||
  key?.startsWith('mf_invoice_sel_') || key?.startsWith('pc_itinerary_active_day_') ||
  key?.startsWith('pc_trip_') || privateLocalKeys.has(key);

function clearPrivate(storage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  keys.filter(privateKey).forEach((key) => storage.removeItem(key));
}

export function activateBrowserOwner(owner) {
  let previous = null;
  try { previous = sessionStorage.getItem(OWNER_KEY); } catch { /* unavailable */ }
  if (!owner || previous !== owner) {
    // One unavailable storage must not prevent clearing the other.
    for (const getStorage of [() => sessionStorage, () => localStorage]) {
      try { clearPrivate(getStorage()); } catch { /* private mode / quota */ }
    }
  }
  try {
    if (owner) sessionStorage.setItem(OWNER_KEY, owner);
    else sessionStorage.removeItem(OWNER_KEY);
  } catch { /* unavailable; never delete the offline queue as a fallback */ }
}
