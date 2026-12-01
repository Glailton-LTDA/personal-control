import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useTranslation } from 'react-i18next';
import { db } from '../../lib/offline/db';
import { queueOwner } from '../../lib/offline/owner';

export default function MFOfflineQueueNotice({ userId }) {
  const { t } = useTranslation();
  const [state, setState] = useState({ unknown: false, failed: false });
  useEffect(() => {
    if (!userId) return undefined;
    const subscription = liveQuery(() => db.sync_queue.toArray()).subscribe(
      (rows) => {
        const mf = rows.filter((row) => row.table_name?.startsWith('mf_'));
        setState({
          owner: userId,
          unknown: mf.some((row) => !queueOwner(row)),
          failed: mf.some(
            (row) => queueOwner(row) === userId && (row.attempts || 0) >= 5
          ),
        });
      }
    );
    return () => subscription.unsubscribe();
  }, [userId]);
  if (!userId || state.owner !== userId || (!state.unknown && !state.failed))
    return null;
  return (
    <div
      role="status"
      data-testid="mf-offline-queue-notice"
      style={{
        padding: '0.75rem',
        color: 'var(--text-main)',
        background: 'var(--bg-secondary)',
        border: '1px solid var(--glass-border)',
        borderRadius: 10,
        marginBottom: '0.5rem',
      }}
    >
      {state.unknown && <p>{t('minhasfinancas.offline_legacy_queue')}</p>}
      {state.failed && (
        <>
          <p>{t('minhasfinancas.offline_failed_queue')}</p>
          <a className="btn-secondary" href="/settings/sync">
            {t('syncCenter.open')}
          </a>
        </>
      )}
    </div>
  );
}
