import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { offlineIdentity } from '../lib/offline/owner';
import { assertNoPendingMfWrites, isOffline } from '../lib/offline/mfOffline';
import { expireMfSnapshot } from '../lib/offline/mfSnapshot';
import { withQueueLock } from '../lib/offline/syncMonitor';

// New key intentionally ignores the legacy global timestamp, including on upgrades.
export const fixedTransferKey = (owner) => `mf-fixed-transfers:v1:${owner}`;

export function useFixedTransferRecurrence(user) {
  const client = useQueryClient();
  const month = new Date().toISOString().slice(0, 7);
  useEffect(() => {
    if (!user?.id) return undefined;
    const owner = user.id;
    let cancelled = false;
    const active = async () => {
      if (cancelled || isOffline()) return false;
      const identity = await offlineIdentity();
      return !cancelled && !isOffline() && identity === owner;
    };
    const run = () => withQueueLock(fixedTransferKey(owner), async () => {
      if (!(await active())) return;
      let previous;
      try { previous = JSON.parse(localStorage.getItem(fixedTransferKey(owner))); } catch { /* optional storage */ }
      const age = Date.now() - previous?.at;
      if (previous?.month === month && age >= 0 && age < 86400000) return;
      await assertNoPendingMfWrites();
      if (!(await active())) return;
      const { data, error } = await supabase.rpc('mf_extend_fixed_transfers');
      if (error || !(await active())) return;
      if (Number(data) > 0) {
        await expireMfSnapshot(owner);
        if (!(await active())) return;
        client.invalidateQueries({ predicate: (query) => String(query.queryKey[0]).startsWith('mf-') });
      }
      try {
        localStorage.setItem(fixedTransferKey(owner), JSON.stringify({ month, at: Date.now() }));
      } catch { /* RPC remains idempotent when storage is unavailable. */ }
    }).catch(() => { /* Retry on a later entry/online event; no success marker on failure. */ });
    run();
    window.addEventListener('online', run);
    return () => {
      cancelled = true;
      window.removeEventListener('online', run);
    };
  }, [user?.id, month, client]);
}
