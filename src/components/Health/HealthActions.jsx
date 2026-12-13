import React from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// Native disclosure keeps secondary actions keyboard accessible without a portal
// or another dependency. It never loads data merely by opening the menu.
export default function HealthActions({ children }) {
  const { t } = useTranslation();
  return (
    <details className="health-secondary-actions" onKeyDown={(event) => {
      if (event.key === 'Escape') {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary').focus();
      }
    }}>
      <summary aria-label={t('health.more_actions')}><MoreHorizontal size={22} /></summary>
      <div className="health-secondary-menu" onClick={(event) => {
        if (event.target.closest('button:not(:disabled)')) {
          event.currentTarget.closest('details').open = false;
        }
      }}>{children}</div>
    </details>
  );
}
