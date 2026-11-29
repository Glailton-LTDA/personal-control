import React, { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import './ActionBar.css';

/** Keep actions in their form in dialogs; page docks escape transformed cards.
 * Native submit buttons in a page dock must explicitly name their form.
 */
export default function ActionBar({
  children,
  context = 'dialog',
  busy = false,
  className = '',
}) {
  const { t } = useTranslation();
  const bar = useRef(null);

  useLayoutEffect(() => {
    const target =
      context === 'page'
        ? document.documentElement
        : bar.current.closest('.modal-content, .app-modal');
    if (!target) return undefined;
    const root = target.style;
    const key =
      context === 'page' ? '--page-actions-height' : '--dialog-actions-height';
    const previous = root.getPropertyValue(key);
    const reserve = () => {
      if (!bar.current) return;
      root.setProperty(
        key,
        `${bar.current.getBoundingClientRect().height + 24}px`
      );
    };
    reserve();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(reserve);
    observer?.observe(bar.current);
    window.addEventListener('resize', reserve);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', reserve);
      if (previous) root.setProperty(key, previous);
      else root.removeProperty(key);
    };
  }, [context]);
  const actions = (
    <div
      ref={bar}
      className={`action-bar ${className}`}
      data-context={context}
      role="group"
      aria-label={t('common.actions')}
      aria-busy={busy}
    >
      {children}
    </div>
  );
  return context === 'page' ? createPortal(actions, document.body) : actions;
}
