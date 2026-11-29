import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ActionBar from './ActionBar';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--page-actions-height');
});

it('keeps dialog submit actions inside their native form with accessible busy state', () => {
  const { container, rerender } = render(
    <form id="record">
      <ActionBar busy>
        <button type="submit">Save</button>
      </ActionBar>
    </form>
  );
  const actions = screen.getByRole('group', { name: 'common.actions' });
  expect(container).toContainElement(actions);
  expect(screen.getByRole('button').form.id).toBe('record');
  expect(actions).toHaveAttribute('aria-busy', 'true');
  rerender(
    <ActionBar>
      <button>Save</button>
    </ActionBar>
  );
  expect(screen.getByRole('group')).toHaveAttribute('aria-busy', 'false');
});

it('docks page actions outside transformed ancestors and reserves changing height', () => {
  const disconnect = vi.fn();
  let resize;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb) {
        resize = cb;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  let height = 80;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ height })
  );
  document.documentElement.style.setProperty('--page-actions-height', '40px');
  const { container, unmount } = render(
    <div style={{ transform: 'translateY(0)' }}>
      <ActionBar context="page">
        <button form="outside">Save</button>
      </ActionBar>
      <form id="outside" />
    </div>
  );
  expect(container).not.toContainElement(screen.getByRole('group'));
  expect(screen.getByRole('button').form.id).toBe('outside');
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('104px');
  height = 144;
  resize();
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('168px');
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
  resize();
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('40px');
});

it('removes its reservation when no previous page dock existed', () => {
  const { unmount } = render(
    <ActionBar context="page">
      <button>Save</button>
    </ActionBar>
  );
  unmount();
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('');
});

it('reserves space with the window resize fallback when ResizeObserver is unavailable', () => {
  vi.stubGlobal('ResizeObserver', undefined);
  let height = 40;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ height })
  );
  const { unmount } = render(
    <ActionBar context="page">
      <button>Save</button>
    </ActionBar>
  );
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('64px');
  height = 120;
  window.dispatchEvent(new Event('resize'));
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('144px');
  unmount();
  window.dispatchEvent(new Event('resize'));
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('');
});

it('reserves the actual dialog footer height as its buttons wrap', () => {
  let resize;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb) {
        resize = cb;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  let height = 70;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ height })
  );
  const { container, unmount } = render(
    <div className="modal-content">
      <form>
        <ActionBar>
          <button>Save</button>
        </ActionBar>
      </form>
    </div>
  );
  const dialog = container.firstChild;
  expect(dialog.style.getPropertyValue('--dialog-actions-height')).toBe('94px');
  height = 150;
  resize();
  expect(dialog.style.getPropertyValue('--dialog-actions-height')).toBe(
    '174px'
  );
  expect(
    document.documentElement.style.getPropertyValue('--page-actions-height')
  ).toBe('');
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});
