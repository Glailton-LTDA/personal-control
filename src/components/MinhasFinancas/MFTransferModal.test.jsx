import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MFTransferModal from './MFTransferModal';
import { addMonthsISO, toISODate } from '../../hooks/useMinhasFinancas';
import { MF_DEFAULT_TRANSFER_KEY, writePrefsLocal } from '../../lib/mfPrefs';

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key) => key,
    i18n: {
      changeLanguage: vi.fn(),
      language: 'pt-BR',
    },
  }),
}));

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// Mock Supabase (o insert devolve ids criados a partir do payload)
vi.mock('../../lib/supabase', () => {
  const makeChain = (result) => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn((rows) =>
        makeChain(() => ({
          data: (Array.isArray(rows) ? rows : [rows]).map((row, index) => ({
            id: `created-${index}`,
            ...row,
          })),
          error: null,
        }))
      ),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      single: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      then: vi.fn((onFulfilled, onRejected) =>
        Promise.resolve(typeof result === 'function' ? result() : result).then(
          onFulfilled,
          onRejected
        )
      ),
    };
    return chain;
  };
  const ok = makeChain({ data: [], error: null });
  return {
    supabase: {
      from: vi.fn(() => ok),
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'test-user' } }, error: null }),
        signOut: vi.fn().mockResolvedValue({ error: null }),
      },
    },
    getSignedUrl: vi.fn().mockResolvedValue('https://signed.example/x'),
  };
});

const mockUser = { id: 'test-user', email: 'test@example.com' };
const accounts = [
  { id: 'acc-1', name: 'Nubank', currency: 'BRL', color: '#6366f1' },
  { id: 'acc-2', name: 'Itaú', currency: 'BRL', color: '#06b6d4' },
];

const renderModal = (overrides = {}) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MFTransferModal
        isOpen
        accounts={accounts}
        user={mockUser}
        onClose={() => {}}
        {...overrides}
      />
    </QueryClientProvider>
  );
};

const fillAmount = (value) => {
  fireEvent.change(screen.getByTestId('mf-transfer-amount'), { target: { value } });
};

describe('MFTransferModal — transferência recorrente (Fase D)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem(MF_DEFAULT_TRANSFER_KEY);
  });

  it('inverte as contas, atualiza a descrição automática e salva no sentido escolhido', async () => {
    renderModal();
    fillAmount('4500');
    fireEvent.click(screen.getByRole('button', { name: 'minhasfinancas.transfer_swap_accounts' }));
    expect(screen.getByTestId('mf-transfer-from')).toHaveTextContent('Itaú');
    expect(screen.getByTestId('mf-transfer-to')).toHaveTextContent('Nubank');
    expect(screen.getByTestId('mf-transfer-description')).toHaveValue('minhasfinancas.transfer_default Nubank');
    expect(screen.getByTestId('mf-transfer-amount')).toHaveValue('45,00');
    fireEvent.click(screen.getByTestId('mf-transfer-confirm'));
    const { supabase } = await import('../../lib/supabase');
    const chain = supabase.from('mf_transactions');
    await waitFor(() => expect(chain.insert).toHaveBeenCalledTimes(1));
    expect(chain.insert.mock.calls[0][0]).toMatchObject({
      account_id: 'acc-2', transfer_account_id: 'acc-1', amount: 45,
      description: 'minhasfinancas.transfer_default Nubank',
    });
  });

  it('inverte duas vezes sem enviar nem perder valor, data, descrição e recorrência', async () => {
    renderModal();
    fillAmount('12345');
    fireEvent.change(screen.getByTestId('mf-transfer-description'), { target: { value: 'Reserva pessoal' } });
    fireEvent.change(screen.getByTestId('mf-transfer-form').querySelector('input[type=date]'), { target: { value: '2027-02-10' } });
    fireEvent.click(screen.getByTestId('mf-transfer-auto-settle'));
    fireEvent.click(screen.getByTestId('mf-transfer-repeat-fixed'));
    const { supabase } = await import('../../lib/supabase');
    const callsBefore = supabase.from.mock.calls.length;
    const swap = screen.getByTestId('mf-transfer-swap');
    fireEvent.click(swap);
    expect(screen.getByTestId('mf-transfer-description')).toHaveValue('Reserva pessoal');
    fireEvent.click(swap);
    expect(screen.getByTestId('mf-transfer-from')).toHaveTextContent('Nubank');
    expect(screen.getByTestId('mf-transfer-to')).toHaveTextContent('Itaú');
    expect(screen.getByTestId('mf-transfer-amount')).toHaveValue('123,45');
    expect(screen.getByTestId('mf-transfer-form').querySelector('input[type=date]')).toHaveValue('2027-02-10');
    expect(screen.getByTestId('mf-transfer-auto-settle')).toBeChecked();
    expect(screen.getByTestId('mf-transfer-repeat-fixed')).toHaveAttribute('aria-pressed', 'true');
    expect(supabase.from).toHaveBeenCalledTimes(callsBefore);
  });

  it('desabilita inverter quando não há destino da mesma moeda', () => {
    renderModal({ accounts: [accounts[0], { id: 'usd', name: 'Dólares', currency: 'USD' }] });
    const swap = screen.getByTestId('mf-transfer-swap');
    expect(swap).toBeDisabled();
    fireEvent.click(swap);
    expect(screen.getByTestId('mf-transfer-from')).toHaveTextContent('Nubank');
  });

  it('avulsa continua igual (sem parcelas)', async () => {
    renderModal();
    fillAmount('300,00');
    fireEvent.click(screen.getByTestId('mf-transfer-confirm'));

    const { supabase } = await import('../../lib/supabase');
    const chain = supabase.from('mf_transactions');
    await waitFor(() => {
      expect(chain.insert).toHaveBeenCalledTimes(1);
    });
    const payload = chain.insert.mock.calls[0][0];
    expect(payload).toMatchObject({
      account_id: 'acc-1',
      transfer_account_id: 'acc-2',
      type: 'TRANSFERENCIA',
      description: 'minhasfinancas.transfer_default Itaú',
      amount: 300,
      status: 'PAGO',
      auto_settle: false, // default: nunca vira PAGO sozinha depois
    });
    expect(payload).not.toHaveProperty('installments_total');
    expect(payload).not.toHaveProperty('parent_transaction_id');
  });

  it('descrição automática acompanha o destino e a troca de origem', () => {
    const c6 = { id: 'acc-3', name: 'C6 Bank', currency: 'BRL' };
    renderModal({ accounts: [...accounts, c6] });
    const description = screen.getByTestId('mf-transfer-description');
    expect(description).toHaveValue('minhasfinancas.transfer_default Itaú');
    fireEvent.click(screen.getByTestId('mf-transfer-to'));
    fireEvent.click(screen.getByTestId('mf-transfer-to-option-acc-3'));
    expect(description).toHaveValue('minhasfinancas.transfer_default C6 Bank');
    fireEvent.click(screen.getByTestId('mf-transfer-from'));
    fireEvent.click(screen.getByTestId('mf-transfer-from-option-acc-3'));
    expect(description).toHaveValue('minhasfinancas.transfer_default Nubank');
  });

  it('preserva descrição manual ao trocar de destino', () => {
    renderModal({ accounts: [...accounts, { id: 'acc-3', name: 'C6 Bank', currency: 'BRL' }] });
    const description = screen.getByTestId('mf-transfer-description');
    fireEvent.change(description, { target: { value: 'Reserva da viagem' } });
    fireEvent.click(screen.getByTestId('mf-transfer-to'));
    fireEvent.click(screen.getByTestId('mf-transfer-to-option-acc-3'));
    expect(description).toHaveValue('Reserva da viagem');
  });

  it('abre com a conta contextual como origem (detalhe da conta)', () => {
    renderModal({ defaultFromId: 'acc-2' });

    expect(screen.getByTestId('mf-transfer-from')).toHaveTextContent(accounts[1].name);
    expect(screen.getByTestId('mf-transfer-to')).toHaveTextContent(accounts[0].name);
  });

  it('destino padrão das preferências é escolhido ao abrir', () => {
    writePrefsLocal({ defaultTransferAccountId: 'acc-2' });
    renderModal();

    expect(screen.getByTestId('mf-transfer-from')).toHaveTextContent(accounts[0].name);
    expect(screen.getByTestId('mf-transfer-to')).toHaveTextContent(accounts[1].name);
  });

  it('efetivação automática: desmarcada por padrão e vai no payload ao marcar', async () => {
    renderModal();
    expect(screen.getByTestId('mf-transfer-auto-settle')).not.toBeChecked();
    fillAmount('300,00');
    fireEvent.click(screen.getByTestId('mf-transfer-auto-settle'));
    expect(screen.getByTestId('mf-transfer-auto-settle')).toBeChecked();
    fireEvent.click(screen.getByTestId('mf-transfer-confirm'));

    const { supabase } = await import('../../lib/supabase');
    const chain = supabase.from('mf_transactions');
    await waitFor(() => {
      expect(chain.insert).toHaveBeenCalled();
    });
    const payload = chain.insert.mock.calls[0][0];
    expect(payload).toMatchObject({ auto_settle: true, status: 'PAGO' });
  });

  it('mensal cria cabeça 1/3 + filhas pendentes vinculadas', async () => {
    renderModal();
    fillAmount('300,00');

    fireEvent.click(screen.getByTestId('mf-transfer-repeat-open'));
    expect(screen.getByTestId('mf-repeat-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mf-repeat-quantity-inc'));
    expect(screen.getByTestId('mf-repeat-quantity')).toHaveTextContent('3');
    fireEvent.click(screen.getByTestId('mf-repeat-confirm'));
    expect(screen.getByTestId('mf-transfer-repeat-summary')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mf-transfer-confirm'));

    const { supabase } = await import('../../lib/supabase');
    const chain = supabase.from('mf_transactions');
    await waitFor(() => {
      expect(chain.insert.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    const today = toISODate(new Date());
    const head = chain.insert.mock.calls[0][0];
    expect(head).toHaveLength(1);
    expect(head[0]).toMatchObject({
      type: 'TRANSFERENCIA',
      amount: 300,
      status: 'PAGO',
      payment_date: today,
      installments_current: 1,
      installments_total: 3,
    });

    const children = chain.insert.mock.calls[1][0];
    expect(children).toHaveLength(2);
    expect(children[0]).toMatchObject({
      amount: 300,
      status: 'PENDENTE',
      payment_date: addMonthsISO(today, 1),
      installments_current: 2,
      installments_total: 3,
      parent_transaction_id: 'created-0',
    });
    expect(children[1]).toMatchObject({
      installments_current: 3,
      payment_date: addMonthsISO(today, 2),
      parent_transaction_id: 'created-0',
    });
  });

  it('fixa mensal cria cabeça + 11 filhas mensais vinculadas', async () => {
    renderModal();
    fillAmount('200,00');

    fireEvent.click(screen.getByTestId('mf-transfer-repeat-fixed'));
    expect(screen.getByTestId('mf-transfer-repeat-fixed')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('mf-transfer-fixed-hint')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mf-transfer-confirm'));

    const { supabase } = await import('../../lib/supabase');
    const chain = supabase.from('mf_transactions');
    await waitFor(() => {
      expect(chain.insert.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    const today = toISODate(new Date());
    const head = chain.insert.mock.calls[0][0];
    expect(head).toHaveLength(1);
    expect(head[0]).toMatchObject({
      type: 'TRANSFERENCIA',
      amount: 200,
      status: 'PAGO',
      payment_date: today,
      recurrence: 'MONTHLY',
      is_fixed: true,
    });

    const children = chain.insert.mock.calls[1][0];
    expect(children).toHaveLength(11);
    expect(children[0]).toMatchObject({
      amount: 200,
      status: 'PENDENTE',
      payment_date: addMonthsISO(today, 1),
      recurrence: 'MONTHLY',
      is_fixed: true,
      parent_transaction_id: 'created-0',
    });
    expect(children[10]).toMatchObject({
      payment_date: addMonthsISO(today, 11),
      parent_transaction_id: 'created-0',
    });
  });

  it('semanal repete com recurrence e sem numeração', async () => {
    renderModal();
    fillAmount('100,00');

    fireEvent.click(screen.getByTestId('mf-transfer-repeat-open'));
    fireEvent.click(screen.getByTestId('mf-repeat-periodicity'));
    fireEvent.click(screen.getByTestId('mf-repeat-periodicity-option-WEEKLY'));
    expect(screen.getByTestId('mf-repeat-periodicity')).toHaveTextContent(
      'minhasfinancas.tx_recurrence_weekly'
    );
    fireEvent.click(screen.getByTestId('mf-repeat-confirm'));
    expect(screen.getByTestId('mf-transfer-repeat-summary')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mf-transfer-confirm'));

    const { supabase } = await import('../../lib/supabase');
    const chain = supabase.from('mf_transactions');
    await waitFor(() => {
      expect(chain.insert.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    const head = chain.insert.mock.calls[0][0];
    expect(head[0]).toMatchObject({ recurrence: 'WEEKLY' });
    expect(head[0]).not.toHaveProperty('installments_total');
    const children = chain.insert.mock.calls[1][0];
    expect(children[0]).toMatchObject({
      recurrence: 'WEEKLY',
      status: 'PENDENTE',
      parent_transaction_id: 'created-0',
    });
  });

  it('calculadora ao lado do valor abre e preenche o campo', () => {
    renderModal();
    fireEvent.click(screen.getByTestId('mf-transfer-amount-calc'));
    expect(screen.getByTestId('mf-transfer-calc')).toBeInTheDocument();

    // 25 + 50 = 75 (operações + vírgula + ✓)
    fireEvent.click(screen.getByTestId('mf-calc-clear'));
    fireEvent.click(screen.getByTestId('mf-calc-2'));
    fireEvent.click(screen.getByTestId('mf-calc-5'));
    fireEvent.click(screen.getByTestId('mf-calc-op-add'));
    fireEvent.click(screen.getByTestId('mf-calc-5'));
    fireEvent.click(screen.getByTestId('mf-calc-0'));
    fireEvent.click(screen.getByTestId('mf-calc-confirm'));

    expect(screen.queryByTestId('mf-transfer-calc')).not.toBeInTheDocument();
    expect(screen.getByTestId('mf-transfer-amount')).toHaveValue('75,00');
  });
});
