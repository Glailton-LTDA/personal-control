import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudCheck, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useSyncCenter } from '../hooks/useSyncCenter';
import ActionBar from './ui/ActionBar';
import './SyncCenter.css';

const pageSize = 20;
export default function SyncCenter({ user }) {
  const { t, i18n } = useTranslation();
  const { snapshot, online, busy, error, retry, refresh } = useSyncCenter(
    user?.id
  );
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const formatDate = (value) =>
    value && Number.isFinite(Date.parse(value))
      ? new Intl.DateTimeFormat(i18n.language, {
          dateStyle: 'short',
          timeStyle: 'short',
        }).format(new Date(value))
      : t('syncCenter.never');
  if (!user?.id) return null;
  const items = snapshot?.items || [];
  const failed = items.filter((item) => item.attempts > 0).length;
  const filtered = items.filter(
    (item) => filter === 'all' || item.module === filter
  );
  const safePage = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
  );
  const visible = filtered.slice(
    safePage * pageSize,
    (safePage + 1) * pageSize
  );
  return (
    <section
      className="sync-center"
      data-testid="sync-center"
      aria-labelledby="sync-center-title"
    >
      <header className="sync-center-heading">
        <CloudCheck aria-hidden="true" />
        <h2 id="sync-center-title">{t('syncCenter.title')}</h2>
      </header>
      <p>{t('syncCenter.scope')}</p>
      <div className="sync-center-summary" aria-live="polite">
        <div className="glass-card">
          <span>{t('syncCenter.connection')}</span>
          <strong>
            {online ? (
              <Wifi aria-hidden="true" />
            ) : (
              <WifiOff aria-hidden="true" />
            )}
            {t(online ? 'syncCenter.online' : 'syncCenter.offline')}
          </strong>
        </div>
        <div className="glass-card">
          <span>{t('syncCenter.pending')}</span>
          <strong>{snapshot ? items.length : '—'}</strong>
        </div>
        <div className="glass-card">
          <span>{t('syncCenter.failures')}</span>
          <strong>{snapshot ? failed : '—'}</strong>
        </div>
        <div className="glass-card">
          <span>{t('syncCenter.lastSuccess')}</span>
          <strong className="sync-center-date">
            {formatDate(snapshot?.last_success_at)}
          </strong>
        </div>
      </div>
      {!online && <p role="status">{t('syncCenter.offlineHint')}</p>}
      {snapshot?.legacy && <p role="status">{t('syncCenter.legacy')}</p>}
      {error && (
        <div role="alert">
          <p>{t('syncCenter.error')}</p>
          <button type="button" className="btn-secondary" onClick={refresh}>
            {t('syncCenter.refresh')}
          </button>
        </div>
      )}
      {!snapshot && !error && <p role="status">{t('syncCenter.loading')}</p>}
      {snapshot && (
        <>
          <label className="sync-center-filter">
            {t('syncCenter.filter')}
            <select
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setPage(0);
              }}
            >
              {['all', 'mf', 'trips', 'music', 'other'].map((value) => (
                <option key={value} value={value}>
                  {t(`syncCenter.modules.${value}`)}
                </option>
              ))}
            </select>
          </label>
          {items.length === 0 && <p role="status">{t('syncCenter.empty')}</p>}
          {items.length > 0 && filtered.length === 0 && (
            <p role="status">{t('syncCenter.noResults')}</p>
          )}
          <ul className="sync-center-items">
            {visible.map((item) => (
              <li key={item.id} className="glass-card">
                <div>
                  <strong>{t(`syncCenter.modules.${item.module}`)}</strong>
                  <p>
                    {t(
                      `syncCenter.actions.${['insert', 'update', 'delete', 'rpc'].includes(item.action) ? item.action : 'other'}`
                    )}
                  </p>
                  <time>{formatDate(item.created_at)}</time>
                </div>
                <div>
                  <span className="badge">
                    {t(
                      item.attempts >= 5
                        ? 'syncCenter.blocked'
                        : item.attempts > 0
                          ? 'syncCenter.failed'
                          : 'syncCenter.waiting'
                    )}
                  </span>
                  {item.attempts > 0 && (
                    <p>
                      {t(
                        `syncCenter.reasons.${['permission', 'conflict', 'unsupported', 'dependency'].includes(item.failure) ? item.failure : 'unknown'}`
                      )}
                    </p>
                  )}
                  {item.last_attempt_at && (
                    <p>
                      {t('syncCenter.lastAttempt', {
                        date: formatDate(item.last_attempt_at),
                      })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!online || busy}
                  onClick={() => retry([item.id])}
                >
                  {t('syncCenter.retry')}
                </button>
              </li>
            ))}
          </ul>
          {filtered.length > pageSize && (
            <nav
              className="sync-center-pagination"
              aria-label={t('syncCenter.pagination')}
            >
              <button
                type="button"
                className="btn-secondary"
                disabled={safePage === 0}
                onClick={() => setPage(safePage - 1)}
              >
                {t('syncCenter.previous')}
              </button>
              <span>
                {t('syncCenter.page', {
                  current: safePage + 1,
                  total: Math.ceil(filtered.length / pageSize),
                })}
              </span>
              <button
                type="button"
                className="btn-secondary"
                disabled={(safePage + 1) * pageSize >= filtered.length}
                onClick={() => setPage(safePage + 1)}
              >
                {t('syncCenter.next')}
              </button>
            </nav>
          )}
        </>
      )}
      <ActionBar context="page" busy={busy}>
        <button
          type="button"
          className="btn-primary"
          disabled={!online || busy || !items.length || error}
          onClick={() => retry(items.slice(-100).map((item) => item.id))}
        >
          <RefreshCw size={18} aria-hidden="true" />
          {t(busy ? 'syncCenter.sending' : 'syncCenter.send')}
        </button>
      </ActionBar>
    </section>
  );
}
