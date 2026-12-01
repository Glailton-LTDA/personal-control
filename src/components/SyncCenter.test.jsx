import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import SyncCenter from './SyncCenter';
import { useSyncCenter } from '../hooks/useSyncCenter';
import pt from '../locales/sync-center-pt.json';
import en from '../locales/sync-center-en.json';
import es from '../locales/sync-center-es.json';
vi.mock('../hooks/useSyncCenter', () => ({ useSyncCenter: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'pt-BR' },
    t: (key, values = {}) => {
      const text =
        key.split('.').reduce((value, part) => value?.[part], pt) || key;
      return Object.entries(values).reduce(
        (value, [name, replacement]) =>
          value.replace(`{{${name}}}`, replacement),
        text
      );
    },
  }),
}));
let state;
const row = (id, extra = {}) => ({
  id,
  module: 'mf',
  action: 'update',
  created_at: '2026-11-28T12:00:00Z',
  attempts: 0,
  ...extra,
});
beforeEach(() => {
  state = {
    snapshot: { items: [], legacy: false },
    online: true,
    busy: false,
    error: false,
    retry: vi.fn(),
    refresh: vi.fn(),
  };
  useSyncCenter.mockImplementation(() => state);
});
describe('sync center', () => {
  it('shows a scoped empty state and does not allow an empty send', () => {
    render(<SyncCenter user={{ id: 'A' }} />);
    expect(screen.getByText(pt.syncCenter.scope)).toBeVisible();
    expect(screen.getByText(pt.syncCenter.empty)).toBeVisible();
    expect(
      screen.getByRole('button', { name: pt.syncCenter.send })
    ).toBeDisabled();
    expect(useSyncCenter).toHaveBeenCalledWith('A');
  });
  it('renders nothing without authentication', () => {
    const { container } = render(<SyncCenter user={null} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('shows loading and recoverable error without discarding queued data', () => {
    state.snapshot = null;
    const { rerender } = render(<SyncCenter user={{ id: 'A' }} />);
    expect(screen.getByText(pt.syncCenter.loading)).toBeVisible();
    state.error = true;
    rerender(<SyncCenter user={{ id: 'A' }} />);
    expect(screen.getByRole('alert')).toBeVisible();
    fireEvent.click(screen.getByText(pt.syncCenter.refresh));
    expect(state.refresh).toHaveBeenCalledOnce();
  });
  it('supports offline, busy, failed, blocked and legacy states with text', () => {
    state.online = false;
    state.snapshot.legacy = true;
    state.snapshot.items = [
      row(1, {
        attempts: 5,
        failure: 'permission',
        last_attempt_at: '2026-11-28T13:00:00Z',
      }),
      row(2, { attempts: 1, failure: 'conflict' }),
      row(3, { attempts: 1, failure: 'unsupported' }),
      row(4, { attempts: 1, failure: 'raw secret' }),
      row(5, { attempts: 1, failure: 'dependency' }),
    ];
    const { rerender } = render(<SyncCenter user={{ id: 'A' }} />);
    expect(screen.getByText(pt.syncCenter.offlineHint)).toBeVisible();
    expect(screen.getByText(pt.syncCenter.legacy)).toBeVisible();
    expect(screen.getByText(pt.syncCenter.blocked)).toBeVisible();
    for (const reason of Object.values(pt.syncCenter.reasons))
      expect(screen.getByText(reason)).toBeVisible();
    expect(screen.queryByText('raw secret')).toBeNull();
    expect(
      screen
        .getAllByRole('button', { name: pt.syncCenter.retry })
        .every((b) => b.disabled)
    ).toBe(true);
    state.online = true;
    state.busy = true;
    rerender(<SyncCenter user={{ id: 'A' }} />);
    expect(
      screen.getByRole('button', { name: pt.syncCenter.sending })
    ).toBeDisabled();
  });
  it('retries a selected operation and caps bulk uploads at 100', () => {
    state.snapshot.items = Array.from({ length: 101 }, (_, id) => row(id));
    render(<SyncCenter user={{ id: 'A' }} />);
    fireEvent.click(
      screen.getAllByRole('button', { name: pt.syncCenter.retry })[0]
    );
    expect(state.retry).toHaveBeenLastCalledWith([0]);
    fireEvent.click(screen.getByRole('button', { name: pt.syncCenter.send }));
    expect(state.retry.mock.calls.at(-1)[0]).toHaveLength(100);
  });
  it('filters and paginates locally, clamping the page when the queue shrinks', () => {
    state.snapshot.items = [
      ...Array.from({ length: 21 }, (_, id) => row(id)),
      row(22, { module: 'trips', action: 'insert' }),
      row(23, { module: 'music', action: 'delete' }),
      row(24, { module: 'other', action: 'rpc', created_at: 'invalid' }),
      row(25, { module: 'other', action: 'invalid' }),
    ];
    const { rerender } = render(<SyncCenter user={{ id: 'A' }} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    fireEvent.click(screen.getByText(pt.syncCenter.next));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(screen.getByText(pt.syncCenter.previous));
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'trips' },
    });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'all' },
    });
    fireEvent.click(screen.getByText(pt.syncCenter.next));
    state.snapshot.items = [row(0)];
    rerender(<SyncCenter user={{ id: 'A' }} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'music' },
    });
    expect(screen.getByText(pt.syncCenter.noResults)).toBeVisible();
    expect(state.retry).not.toHaveBeenCalled();
  });
  it('contains the same translation keys in all supported languages', () => {
    const keys = (obj, prefix = '') =>
      Object.entries(obj).flatMap(([key, value]) =>
        typeof value === 'object'
          ? keys(value, `${prefix}${key}.`)
          : `${prefix}${key}`
      );
    expect(keys(pt)).toEqual(keys(en));
    expect(keys(pt)).toEqual(keys(es));
  });
});
