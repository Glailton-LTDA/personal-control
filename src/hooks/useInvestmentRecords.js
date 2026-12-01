import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

export const INVESTMENT_HISTORY_FIELDS =
  'id,user_id,account_id,record_date,yield,final_balance,investment_accounts(id,institution:investment_institutions(name),type:investment_account_types(name))';

export async function loadInvestmentRecords(owner, signal) {
  if (!owner) return [];
  const rows = [];
  let offset = 0;
  const seen = new Set();
  while (true) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let query = supabase
      .from('investment_records')
      .select(INVESTMENT_HISTORY_FIELDS)
      .eq('user_id', owner)
      .order('record_date')
      .order('id')
      .range(offset, offset + 499);
    if (typeof query.abortSignal === 'function')
      query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) return rows;
    const fresh = data.filter((row) => !seen.has(row.id));
    if (!fresh.length || offset > 500000)
      throw new Error('investment_pagination_invalid');
    fresh.forEach((row) => seen.add(row.id));
    rows.push(...fresh);
    offset += data.length;
  }
}

export function useInvestmentRecords(owner) {
  return useQuery({
    queryKey: ['investment-history', owner],
    queryFn: ({ signal }) => loadInvestmentRecords(owner, signal),
    enabled: Boolean(owner),
    staleTime: 0,
  });
}
