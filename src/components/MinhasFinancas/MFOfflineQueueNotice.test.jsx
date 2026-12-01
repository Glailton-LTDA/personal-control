import React from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import MFOfflineQueueNotice from './MFOfflineQueueNotice';
import { db } from '../../lib/offline/db';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
}));
beforeEach(async () => {
  await db.sync_queue.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});
it('opens the central retry flow for owned failures instead of creating a separate sender', async () => {
  await db.sync_queue.add({
    owner_id: 'A',
    table_name: 'mf_accounts',
    attempts: 5,
  });
  const { rerender } = render(<MFOfflineQueueNotice userId="A" />);
  expect(await screen.findByRole('link')).toHaveAttribute(
    'href',
    '/settings/sync'
  );
  rerender(<MFOfflineQueueNotice userId="B" />);
  expect(screen.queryByRole('status')).toBeNull();
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  rerender(<MFOfflineQueueNotice userId={null} />);
  expect(screen.queryByRole('status')).toBeNull();
});
it('preserves legacy warnings without assigning them to the active account', async () => {
  await db.sync_queue.bulkAdd([
    { table_name: 'mf_accounts', attempts: 5 },
    { owner_id: 'B', table_name: 'mf_transactions', attempts: 5 },
  ]);
  render(<MFOfflineQueueNotice userId="A" />);
  expect(
    await screen.findByText('minhasfinancas.offline_legacy_queue')
  ).toBeVisible();
  expect(screen.queryByText('minhasfinancas.offline_failed_queue')).toBeNull();
});
