import React from 'react';
import { beforeEach, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  loadInvestmentRecords,
  useInvestmentRecords,
  INVESTMENT_HISTORY_FIELDS,
} from './useInvestmentRecords';
import { createQueryServer } from '../tests/queryServer';
import { supabase } from '../lib/supabase';
vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn() } }));
let server;
beforeEach(() => {
  server = createQueryServer();
  server.respectRange = true;
  supabase.from.mockImplementation(server.from);
});
it('reads a complete owner-scoped history with stable bounded pages and explicit columns', async () => {
  server.tables.investment_records = Array.from({ length: 620 }, (_, i) => ({
    id: i,
    user_id: i === 2 ? 'B' : 'A',
  }));
  expect(await loadInvestmentRecords('A')).toHaveLength(619);
  expect(
    server.calls.filter((c) => c[1] === 'range').map((c) => c.slice(2))
  ).toEqual([
    [0, 499],
    [500, 999],
    [619, 1118],
  ]);
  expect(
    server.calls
      .filter((c) => c[1] === 'select')
      .every((c) => c[2] === INVESTMENT_HISTORY_FIELDS)
  ).toBe(true);
  expect(INVESTMENT_HISTORY_FIELDS).not.toContain('*');
});
it('does not read without an owner and stops on cancellation or server errors', async () => {
  expect(await loadInvestmentRecords(null)).toEqual([]);
  expect(supabase.from).not.toHaveBeenCalled();
  const controller = new AbortController();
  controller.abort();
  await expect(
    loadInvestmentRecords('A', controller.signal)
  ).rejects.toMatchObject({ name: 'AbortError' });
  server.failures['investment_records:select'] = 'denied';
  await expect(loadInvestmentRecords('A')).rejects.toThrow('denied');
});
it('rejects a server that ignores Range rather than looping or silently truncating', async () => {
  server.respectRange = false;
  server.tables.investment_records = [{ id: 1, user_id: 'A' }];
  await expect(loadInvestmentRecords('A')).rejects.toThrow(
    'investment_pagination_invalid'
  );
});
it('keeps period changes out of the network cache key and scopes it to the owner', async () => {
  server.tables.investment_records = [
    { id: 1, user_id: 'A' },
    { id: 2, user_id: 'B' },
  ];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(
    ({ owner }) => useInvestmentRecords(owner),
    { wrapper, initialProps: { owner: 'A' } }
  );
  await waitFor(() =>
    expect(result.current.data?.map((r) => r.id)).toEqual([1])
  );
  const count = server.calls.length;
  rerender({ owner: 'A' });
  expect(server.calls).toHaveLength(count);
  rerender({ owner: 'B' });
  await waitFor(() =>
    expect(result.current.data?.map((r) => r.id)).toEqual([2])
  );
});
