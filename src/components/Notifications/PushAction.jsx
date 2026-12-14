import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { readNotificationIntent, runHealthNotificationAction } from '../../lib/notifications/healthActions';
import { consumePushProof } from '../../lib/notifications/pushProof';
import './NotificationCenter.css';

export default function PushAction({ userId }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [intent] = useState(() => readNotificationIntent(window.location.hash));
  const [state, setState] = useState('processing');
  const [hidden, setHidden] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const command = useRef(null);
  const verified = useRef(false);
  useEffect(() => {
    if (!intent) return;
    // Remove identifiers from the URL after login; keep retries only in memory.
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    let active = true;
    // StrictMode must not execute the same command twice.
    if (!command.current || command.current.attempt !== attempt) {
      command.current = { attempt, promise: (async () => {
        if (!userId || intent.ownerId !== userId) throw new Error('notification_wrong_account');
        // A retry of a verified click reuses the proof and exact command in memory.
        if (!verified.current) {
          if (!await consumePushProof(userId, intent)) throw new Error('notification_action_expired');
          verified.current = true;
        }
        return runHealthNotificationAction(userId, intent);
      })() };
    }
    command.current.promise.then(result => {
      if (!active) return;
      setState(result);
      for (const key of [['health', userId, 'notification-feed'], ['health', userId, 'reminders'], ['health', userId, 'doses'], ['treatments', userId], ['my-day', userId]]) {
        client.invalidateQueries({ queryKey: key });
      }
    }, error => {
      if (active) setState(['notification_wrong_account', 'notification_action_expired'].includes(error.message) ? error.message : 'action_error');
    });
    return () => { active = false; };
  }, [intent, userId, attempt, client]);
  if (!intent || hidden) return null;
  return <aside className="notification-action-banner" role={state === 'action_error' ? 'alert' : 'status'}>
    <p>{t(`notifications.${state}`)}</p>
    <button className="btn-secondary" onClick={() => setHidden(true)}>{t("notifications.close")}</button>
    {state === 'action_error' && <button className="btn-secondary" onClick={() => { setState('processing'); setAttempt(value => value + 1); }}>{t('notifications.retry')}</button>}
  </aside>;
}
