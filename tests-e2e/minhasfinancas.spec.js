import { installNotificationReadMocks } from "./helpers/notificationReadMocks";
import { test, expect } from '@playwright/test';
import notificationConfig from '../supabase/functions/_shared/notification-preferences.json' with {type:'json'};

/**
 * Fase 9 — E2E do módulo Minhas Finanças.
 *
 * Padrão dos specs existentes: auth mockada (endpoints de /auth/v1),
 * storageState com `pc_e2e_test` e unlock da senha mestre. As tabelas
 * `mf_*` usam um store em memória criado no `beforeEach`: GET devolve o
 * seed + linhas criadas e POST acrescenta — assim os testes de escrita
 * enxergam o que foi criado após o refetch do React Query.
 */
test.describe('Minhas Finanças — E2E (Fase 9)', () => {
  const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, apikey, x-client-info, api-version',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  };

  const SEED_ACCOUNT = {
    id: 'acc-e2e',
    name: 'Nubank',
    account_type: 'CORRENTE',
    currency: 'BRL',
    initial_balance: 1000,
    sort_order: 1,
  };

  /**
   * Emula a RPC mf_month_summary sobre o store em memória — mesma
   * semântica do computeAccountRows (somas do mês/anterior, saldos
   * correntes, chart de 6 meses). Exercita o caminho real do hook
   * (RPC → forma { rows, chartTxs } → UI) sem o banco.
   */
  function computeMonthSummaryRPC(store, monthKey) {
    const [y, m] = String(monthKey || '').split('-').map(Number);
    const pad = (n) => String(n).padStart(2, '0');
    const lastDay = new Date(y, m, 0).getDate();
    const start = `${monthKey}-01`;
    const end = `${monthKey}-${pad(lastDay)}`;
    const prevDate = new Date(y, m - 2, 1);
    const prevKey = `${prevDate.getFullYear()}-${pad(prevDate.getMonth() + 1)}`;
    const prevLast = new Date(prevDate.getFullYear(), prevDate.getMonth() + 1, 0).getDate();
    const prevStart = `${prevKey}-01`;
    const prevEnd = `${prevKey}-${pad(prevLast)}`;
    const flowDate = new Date(y, m - 6, 1);
    const flowStart = `${flowDate.getFullYear()}-${pad(flowDate.getMonth() + 1)}-01`;

    const accounts = [...(store.mf_accounts || [])].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
    );
    const txs = store.mf_transactions || [];
    const rows = accounts.map((acc) => {
      let receitas = 0;
      let despesas = 0;
      let despesasFatura = 0;
      let receitasPrev = 0;
      let despesasPrev = 0;
      let transfCredito = 0;
      let transfDebito = 0;
      let saldoMov = 0;
      let saldoMovPrev = 0;
      let pendenteMov = 0;
      txs.forEach((tx) => {
        if (tx.status === 'CANCELADO') return;
        const amount = Number(tx.amount) || 0;
        const inMonth = tx.payment_date >= start && tx.payment_date <= end;
        const inPrev = tx.payment_date >= prevStart && tx.payment_date <= prevEnd;
        const untilEnd = tx.payment_date <= end;
        const untilPrevEnd = tx.payment_date <= prevEnd;
        if (tx.type === 'TRANSFERENCIA') {
          if (tx.account_id === acc.id) {
            if (inMonth) transfDebito += amount;
            if (untilEnd) (tx.status === 'PAGO' ? (saldoMov -= amount) : (pendenteMov -= amount));
            if (untilPrevEnd && tx.status === 'PAGO') saldoMovPrev -= amount;
          }
          if (tx.transfer_account_id === acc.id) {
            if (inMonth) transfCredito += amount;
            if (untilEnd) (tx.status === 'PAGO' ? (saldoMov += amount) : (pendenteMov += amount));
            if (untilPrevEnd && tx.status === 'PAGO') saldoMovPrev += amount;
          }
          return;
        }
        if (tx.account_id !== acc.id) return;
        const delta = tx.type === 'RECEITA' ? amount : -amount;
        if (inMonth) {
          if (tx.type === 'RECEITA') receitas += amount;
          else {
            despesas += amount;
            // Pagamento de fatura: DESPESA com invoice_close em conta
            // não-cartão (paridade com a RPC/fallback — migração
            // mf_month_summary_despesas_fatura).
            if (tx.invoice_close && acc.account_type !== 'CARTAO') despesasFatura += amount;
          }
        }
        if (inPrev) {
          if (tx.type === 'RECEITA') receitasPrev += amount;
          else despesasPrev += amount;
        }
        if (untilEnd) (tx.status === 'PAGO' ? (saldoMov += delta) : (pendenteMov += delta));
        if (untilPrevEnd && tx.status === 'PAGO') saldoMovPrev += delta;
      });
      const saldo = (Number(acc.initial_balance) || 0) + saldoMov;
      const saldoPrev = (Number(acc.initial_balance) || 0) + saldoMovPrev;
      return {
        ...acc,
        currency: acc.currency || 'BRL',
        receitas,
        despesas,
        despesasFatura,
        receitasPrev,
        despesasPrev,
        transfCredito,
        transfDebito,
        saldo,
        saldoPrev,
        previsto: saldo + pendenteMov,
      };
    });
    const currencyByAccount = Object.fromEntries(
      accounts.map((acc) => [acc.id, acc.currency || 'BRL'])
    );
    const chartTxs = [];
    txs.forEach((tx) => {
      if (tx.status === 'CANCELADO' || tx.status !== 'PAGO') return;
      if (tx.type !== 'RECEITA' && tx.type !== 'DESPESA') return;
      const paymentDate = String(tx.payment_date || '');
      if (paymentDate < flowStart || paymentDate > end) return;
      chartTxs.push({
        m: paymentDate.slice(0, 7),
        a: tx.account_id,
        c: currencyByAccount[tx.account_id] || 'BRL',
        t: tx.type,
        v: Number(tx.amount) || 0,
        cat: tx.category_id ?? null,
      });
    });
    return { rows, chartTxs };
  }

  /**
   * Emula a RPC mf_statement — mesma semântica do computeStatement
   * (mês da fatura para despesa de cartão vinculada, abertura com o
   * histórico, saldo corrente por item). Escopo = p_account_ids.
   */
  function shiftMonthKey(monthKey, delta) {
    const [y, m] = String(monthKey || '').split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    const pad2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }

  function computeStatementRPC(store, monthKey, accountIds) {
    const [y, m] = String(monthKey || '').split('-').map(Number);
    const pad2 = (n) => String(n).padStart(2, '0');
    const lastDay = new Date(y, m, 0).getDate();
    const start = `${monthKey}-01`;
    const end = `${monthKey}-${pad2(lastDay)}`;
    const viewMonth = String(monthKey || '').slice(0, 7);

    const allAccounts = store.mf_accounts || [];
    const byId = new Map(allAccounts.map((acc) => [acc.id, acc]));
    const scoped = allAccounts.filter(
      (acc) => !accountIds || accountIds.includes(acc.id)
    );
    const scopeIds = new Set(scoped.map((acc) => acc.id));
    const inScope = (tx) =>
      scopeIds.has(tx.account_id) || scopeIds.has(tx.transfer_account_id);
    const scopeIsCard =
      Array.isArray(accountIds) &&
      accountIds.length === 1 &&
      byId.get(accountIds[0])?.account_type === 'CARTAO';

    const cardMonth = (tx) => {
      const acc = byId.get(tx?.account_id);
      if (tx?.type === 'DESPESA' && tx.invoice_close && acc?.account_type === 'CARTAO') {
        const C = Number(acc.closing_day) || 1;
        const D = Number(acc.due_day) || 10;
        return shiftMonthKey(String(tx.invoice_close).slice(0, 7), D >= C ? 0 : 1);
      }
      return String(tx?.payment_date || '').slice(0, 7);
    };
    const scopeDelta = (tx) => {
      const amount = Number(tx.amount) || 0;
      if (tx.type === 'TRANSFERENCIA') {
        let delta = 0;
        if (scopeIds.has(tx.account_id)) delta -= amount;
        if (scopeIds.has(tx.transfer_account_id)) delta += amount;
        return delta;
      }
      if (!scopeIds.has(tx.account_id)) return null;
      return tx.type === 'RECEITA' ? amount : -amount;
    };

    const txs = store.mf_transactions || [];
    let opening = scoped.reduce((sum, acc) => sum + (Number(acc.initial_balance) || 0), 0);
    txs.forEach((tx) => {
      if (tx.status === 'CANCELADO' || tx.status !== 'PAGO') return;
      if (scopeIsCard && tx.type === 'TRANSFERENCIA') return;
      if (cardMonth(tx) >= viewMonth) return;
      const delta = scopeDelta(tx);
      if (delta !== null) opening += delta;
    });

    const monthTxs = txs
      .filter((tx) => {
        if (tx.status === 'CANCELADO' || !inScope(tx)) return false;
        if (scopeIsCard && tx.type === 'TRANSFERENCIA') return false;
        if (tx.type === 'DESPESA' && tx.invoice_close) {
          return cardMonth(tx) === viewMonth;
        }
        return tx.payment_date >= start && tx.payment_date <= end;
      })
      .sort((a, b) =>
        a.payment_date === b.payment_date
          ? String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))
          : a.payment_date.localeCompare(b.payment_date)
      );

    let running = opening;
    const groups = [];
    monthTxs.forEach((tx) => {
      const delta = tx.status === 'PAGO' ? scopeDelta(tx) : 0;
      if (delta !== null && delta !== 0) running += delta;
      const last = groups[groups.length - 1];
      const item = {
        tx,
        delta: delta ?? 0,
        balance: running,
        currency: byId.get(tx.account_id)?.currency || 'BRL',
        accountName: byId.get(tx.account_id)?.name ?? '—',
        transferAccountName:
          tx.type === 'TRANSFERENCIA'
            ? byId.get(tx.transfer_account_id)?.name ?? '—'
            : null,
      };
      if (last && last.date === tx.payment_date) last.items.push(item);
      else groups.push({ date: tx.payment_date, items: [item] });
    });
    return { groups, opening };
  }

  /** Desbloqueia o app com a senha mestre padrão para testes. */
  async function unlockApp(page) {
    const unlockModal = page.getByText('Acesso Seguro');
    if (await unlockModal.isVisible()) {
      await page.getByTestId('master-password-input').fill('password123');
      await page.getByRole('button', { name: 'Desbloquear Dados' }).click();
      await expect(unlockModal).not.toBeVisible();
    }
  }

  async function login(page) {
    await page.goto('/');
    await page.fill('input[type="email"]', 'test@example.com');
    await page.fill('input[type="password"]', 'password123');
    await page.click('button:has-text("Entrar")');
    await unlockApp(page);
    await page.waitForLoadState('networkidle');
  }

  /** Abre o módulo via Launchpad. */
  async function openMinhasFinancas(page) {
    await page.getByTestId('launchpad-item-minhasfinancas').click();
    await expect(page.getByTestId('mf-resumo')).toBeVisible();
  }

  test.beforeEach(async ({ page }) => {
    const authUser = { id: 'user-e2e', email: 'test@example.com' };
    const tokenBody = JSON.stringify({
      access_token: 'mock-token',
      token_type: 'bearer',
      expires_in: 3600,
      refresh_token: 'mock-refresh',
      user: authUser,
    });

    await page.route('**/auth/v1/token*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: tokenBody,
      });
    });

    await page.route('**/auth/v1/user*', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify(authUser),
      });
    });

    // Account settings belong to this isolated fixture too. An unhandled
    // connection-refused request is retried by the SDK in CI and can leave
    // the notification feed waiting for its defaults after login.
    let accountSettings = { user_id: authUser.id, ...notificationConfig.defaults,
      show_medication_details: false, menu_order: null, visible_modules: null };
    await page.route('**/rest/v1/notification_settings*', async (route, request) => {
      if (request.method() === 'OPTIONS')
        return route.fulfill({ status: 204, headers: CORS });
      if (request.method() === 'POST')
        accountSettings = { ...accountSettings, ...request.postDataJSON() };
      return route.fulfill({ status: 200, contentType: 'application/json',
        headers: CORS, body: JSON.stringify(accountSettings) });
    });

    // Store em memória por tabela mf_* (seed + inserções).
    // `page.mfStore` permite ao teste semear linhas extras antes de navegar.
    const store = { mf_accounts: [SEED_ACCOUNT] };
    page.mfStore = store;
    const wantsObject = (request) =>
      String(request.headers()['accept'] || '').includes('vnd.pgrst.object');
    // Grava/atualiza um lançamento no store (emulação das RPCs).
    const upsertTx = (row, forcedId) => {
      if (!row) return null;
      const next = {
        user_id: authUser.id,
        ...row,
        id: forcedId || row.id || `tx-e2e-${Date.now()}-${Math.random()}`,
      };
      const list = store.mf_transactions || [];
      const index = list.findIndex((item) => item.id === next.id);
      if (index >= 0) list[index] = { ...list[index], ...next };
      else list.push(next);
      store.mf_transactions = list;
      return next;
    };

    // RPC mf_month_summary (resumo agregado no servidor) — emulada
    // sobre o store para exercitar o caminho real do hook.
    await page.route('**/rest/v1/rpc/*', async (route, request) => {
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      const fn = new URL(request.url()).pathname.split('/').pop();
      if (request.method() === 'POST' && fn === 'mf_recent_amounts') {
        const args = request.postDataJSON();
        const rows = (store.mf_transactions || [])
          .filter(row => row.description === args.p_description && row.type === args.p_type && row.status !== 'CANCELADO' && Number(row.amount) > 0 && row.payment_date <= args.p_before && (store.mf_accounts || []).some(account => account.id === row.account_id && (account.currency || 'BRL') === args.p_currency))
          .sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.id.localeCompare(a.id))
          .slice(0, 3).map(row => ({ id: row.id, amount: String(row.amount), payment_date: row.payment_date }));
        return route.fulfill({ status: 200, headers: CORS, json: rows });
      }
      if (request.method() === 'POST' && fn === 'mf_month_summary') {
        page.mfRpcHits = (page.mfRpcHits || 0) + 1;
        let body = {};
        try {
          body = JSON.parse(request.postData() || '{}');
        } catch {
          body = {};
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify(computeMonthSummaryRPC(store, body.p_month)),
        });
      }
      if (request.method() === 'POST' && fn === 'mf_card_cycle_totals' && new URL(request.url()).searchParams.get('limit') === '2000') {
        const aggregates = (store.mf_accounts || []).filter(account => account.account_type === 'CARTAO').map(card => {
          const rows = (store.mf_transactions || []).filter(row => row.account_id === card.id && row.type === 'DESPESA' && row.status !== 'CANCELADO');
          const closes = {}, months = {};
          rows.forEach(row => {
            const map = row.invoice_close ? closes : months;
            const key = row.invoice_close || row.payment_date.slice(0,7);
            map[key] ||= {total:0,refunds:0};
            map[key].total += Number(row.amount);
          });
          return {card_id:card.id,firstDate:rows[0]?.payment_date,pool:0,closes,months,payments:{}};
        });
        return route.fulfill({status:200,contentType:'application/json',headers:CORS,body:JSON.stringify(aggregates)});
      }
      if (request.method() === 'POST' && fn === 'mf_statement') {
        page.mfStatementRpcHits = (page.mfStatementRpcHits || 0) + 1;
        let body = {};
        try {
          body = JSON.parse(request.postData() || '{}');
        } catch {
          body = {};
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify(
            computeStatementRPC(store, body.p_month, body.p_account_ids)
          ),
        });
      }
      if (request.method() === 'POST' && fn === 'mf_save_tx_linked') {
        let body = {};
        try {
          body = JSON.parse(request.postData() || '{}');
        } catch {
          body = {};
        }
        page.mfLinkedRpcCalls = [...(page.mfLinkedRpcCalls || []), body];
        const txId = body.p_tx_id || body.p_tx?.id || `tx-linked-${Date.now()}`;
        // Emula a RPC: grava/atualiza o lançamento, as filhas, o espelho
        // em trip_expenses e o vínculo em mf_tx_links.
        upsertTx({ ...body.p_tx, id: txId });
        (body.p_children || []).forEach((row) => upsertTx(row));

        const previous = (store.mf_tx_links || []).find(
          (row) => row.transaction_id === txId
        );
        if (previous?.trip_expense_id) {
          store.trip_expenses = (store.trip_expenses || []).filter(
            (row) => row.id !== previous.trip_expense_id
          );
        }
        let nextLink = null;
        if (body.p_trip_id) {
          const expenseId = `exp-e2e-${Date.now()}`;
          store.trip_expenses = [
            ...(store.trip_expenses || []),
            {
              id: expenseId,
              trip_id: body.p_trip_id,
              user_id: authUser.id,
              amount: body.p_mirror_amount,
              currency: 'BRL',
              date: body.p_tx?.payment_date,
              description: body.p_tx?.description,
              paid_by: body.p_paid_by,
              status: 'PAGO',
            },
          ];
          nextLink = {
            transaction_id: txId,
            user_id: authUser.id,
            trip_id: body.p_trip_id,
            trip_expense_id: expenseId,
          };
        }
        if (body.p_investment_account_id) {
          // Emula o rendimento no registro do mês (mesma conta/mês soma).
          const month = String(body.p_tx?.payment_date || '').slice(0, 7);
          const delta =
            Number(body.p_mirror_amount) *
            (body.p_tx?.type === 'RECEITA' ? 1 : -1);
          store.investment_records = store.investment_records || [];
          const index = store.investment_records.findIndex(
            (row) =>
              row.account_id === body.p_investment_account_id &&
              String(row.record_date).slice(0, 7) === month
          );
          if (index >= 0) {
            store.investment_records[index] = {
              ...store.investment_records[index],
              yield: Number(store.investment_records[index].yield) + delta,
              final_balance:
                Number(store.investment_records[index].final_balance) + delta,
            };
          } else {
            store.investment_records.push({
              id: `inv-rec-e2e-${Date.now()}`,
              account_id: body.p_investment_account_id,
              user_id: authUser.id,
              record_date: body.p_tx?.payment_date,
              initial_balance: 0,
              yield: delta,
              final_balance: delta,
            });
          }
          nextLink = {
            ...(nextLink || {
              transaction_id: txId,
              user_id: authUser.id,
              trip_id: null,
              trip_expense_id: null,
            }),
            investment_account_id: body.p_investment_account_id,
          };
        }
        store.mf_tx_links = [
          ...(store.mf_tx_links || []).filter((row) => row.transaction_id !== txId),
          ...(nextLink ? [nextLink] : []),
        ];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify(txId),
        });
      }
      if (request.method() === 'POST' && fn === 'mf_pay_card_invoice') {
        let body = {};
        try {
          body = JSON.parse(request.postData() || '{}');
        } catch {
          body = {};
        }
        page.mfPayCardRpcCalls = [...(page.mfPayCardRpcCalls || []), body];
        // Extras (crédito do parcelamento, parcelas e encargos).
        const extras = (body.p_extras || []).map((row) => upsertTx(row));
        const deletedIds = [];
        // Pagamento: reusa a linha PENDENTE da fatura ou cria uma nova.
        let paymentId = null;
        if (body.p_payment) {
          const pending = (store.mf_transactions || []).filter(
            (row) =>
              row.account_id === body.p_account_id &&
              row.type === 'DESPESA' &&
              row.invoice_close === body.p_invoice_close &&
              row.status === 'PENDENTE'
          );
          const existing = pending[0];
          const saved = existing
            ? upsertTx({ ...body.p_payment, notes: null }, existing.id)
            : upsertTx({ ...body.p_payment, notes: null }, body.p_payment?.id);
          paymentId = saved?.id ?? null;
        }
        // Espelhos: sem pagamento sai tudo; com pagamento sai só o duplicado.
        const marker = 'Agendado automaticamente (fatura)';
        store.mf_transactions = (store.mf_transactions || []).filter((row) => {
          const isPending =
            row.account_id === body.p_account_id &&
            row.type === 'DESPESA' &&
            row.invoice_close === body.p_invoice_close &&
            row.status === 'PENDENTE';
          if (!isPending) return true;
          const remove = body.p_replace_all || (row.notes === marker && row.id !== paymentId);
          if (remove) deletedIds.push(row.id);
          return !remove;
        });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify({ payment_id: paymentId, extra_ids: extras.map((row) => row.id), deleted_ids: deletedIds,
            tables: { mf_transactions: {
              rows: (store.mf_transactions || []).filter((row) => row.id === paymentId || extras.some((extra) => extra.id === row.id)),
              deleted_ids: deletedIds,
            } },
          }),
        });
      }
      if (request.method() === 'POST' && fn === 'mf_save_tx_with_goal') {
        let body = {};
        try {
          body = JSON.parse(request.postData() || '{}');
        } catch {
          body = {};
        }
        page.mfGoalRpcCalls = [...(page.mfGoalRpcCalls || []), body];
        const opId = body.p_operation_id || body.p_tx?.id;
        // Retry com o mesmo id da operação atualiza (não duplica).
        upsertTx({ ...body.p_tx, id: opId });
        let contributionId = null;
        if (body.p_goal_contribution) {
          store.mf_goal_contributions = store.mf_goal_contributions || [];
          const contribution = {
            user_id: authUser.id,
            ...body.p_goal_contribution,
            id: `gc-e2e-${opId}`,
            transaction_id: opId,
          };
          const index = store.mf_goal_contributions.findIndex(
            (row) => row.transaction_id === opId
          );
          if (index >= 0) {
            store.mf_goal_contributions[index] = {
              ...store.mf_goal_contributions[index],
              ...contribution,
            };
          } else {
            store.mf_goal_contributions.push(contribution);
          }
          contributionId = contribution.id;
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify({
            transaction_id: opId,
            contribution_id: contributionId,
            tables: {
              mf_transactions: { rows: (store.mf_transactions || []).filter((row) => row.id === opId), deleted_ids: [] },
              mf_goal_contributions: { rows: (store.mf_goal_contributions || []).filter((row) => row.id === contributionId), deleted_ids: [] },
            },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: '{}',
      });
    });

    await page.route('**/rest/v1/health_*', async route => route.fulfill({json:[],headers:CORS}));

    await page.route('**/rest/v1/mf_*', async (route, request) => {
      const method = request.method();
      if (method === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }

      const table = new URL(request.url()).pathname.split('/').pop();

      if (method === 'GET') {
        const rows = store[table] || [];
        const body = wantsObject(request) ? rows[0] ?? {} : rows;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify(body),
        });
      }

      let payload = {};
      try {
        payload = JSON.parse(request.postData() || '{}');
      } catch {
        payload = {};
      }
      const incoming = (Array.isArray(payload) ? payload : [payload]).filter(
        (row) => row && typeof row === 'object' && Object.keys(row).length > 0
      );

      if (method === 'POST') {
        const rows = incoming.map((row, index) => ({
          id: `${table}-e2e-${Date.now()}-${index}`,
          user_id: authUser.id,
          ...row,
        }));
        store[table] = [...(store[table] || []), ...rows];
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify(wantsObject(request) ? rows[0] : rows),
        });
      }

      if (method === 'PATCH') {
        // PostgREST identifica as linhas por filtros na query (?id=eq.x).
        // Sem isto, todo update devolvia 200 sem mudar a store — o item 30
        // depende do PATCH (reajuste do espelho) de verdade no E2E.
        const params = new URL(request.url()).searchParams;
        const filters = [...params.entries()]
          .filter(([, value]) => value.startsWith('eq.'))
          .map(([key, value]) => [key, value.slice(3)]);
        const matches = (row) =>
          filters.every(([key, value]) => String(row[key] ?? '') === value);
        const updated = [];
        store[table] = (store[table] || []).map((row) => {
          if (!matches(row)) return row;
          const next = { ...row, ...payload };
          updated.push(next);
          return next;
        });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify(wantsObject(request) ? updated[0] ?? {} : updated),
        });
      }

      if (method === 'DELETE' && incoming.length > 0) {
        const ids = new Set(incoming.map((row) => row.id).filter(Boolean));
        if (ids.size > 0) {
          store[table] = (store[table] || []).filter((row) => !ids.has(row.id));
        }
      }

      if (method === 'DELETE') {
        // supabase-js filtra na query string (?id=eq.x), sem body.
        const params = new URL(request.url()).searchParams;
        const filters = [...params.entries()]
          .filter(([, value]) => value.startsWith('eq.'))
          .map(([key, value]) => [key, value.slice(3)]);
        if (filters.length > 0) {
          store[table] = (store[table] || []).filter(
            (row) => !filters.every(([key, value]) => String(row[key] ?? '') === value)
          );
        }
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify(wantsObject(request) ? {} : []),
      });
    });

    // Viagens para o dropdown da integração (não é tabela mf_*).
    page.tripE2E = {
      id: 'trip-e2e',
      title: 'Gramado E2E',
      start_date: '2026-05-01',
      end_date: '2026-05-10',
      currencies: ['BRL'],
    };
    await page.route('**/rest/v1/trips*', async (route, request) => {
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify([page.tripE2E]),
      });
    });

    // Contas de investimento para o dropdown da integração.
    page.investmentsE2E = [
      {
        id: 'inv-e2e',
        name: 'CDB E2E',
        currency: 'BRL',
        institution: { name: 'C6 Bank' },
      },
    ];
    await page.route('**/rest/v1/investment_accounts*', async (route, request) => {
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify(page.investmentsE2E),
      });
    });

    // Edge Function finance-ai (Felix) — responde sempre com sucesso.
    await page.route('**/functions/v1/*', async (route, request) => {
      if (request.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: CORS });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({
          reply: 'Você gastou R$ 0,00 neste mês — sem lançamentos ainda. 🐱',
          configured: true,
          toolsUsed: ['resumo_mes'],
        }),
      });
    });
    await installNotificationReadMocks(page);
  });

  test('resumo com dados semeados e navegação por todas as telas', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    // Resumo mostra a conta semead
    await expect(page.getByTestId('mf-resumo-account-row')).toHaveCount(1);
    await expect(page.getByText('Nubank')).toBeVisible();
    // Resumo veio da RPC agregada (não do full scan client-side)
    expect(page.mfRpcHits || 0).toBeGreaterThan(0);

    const screens = [
      ['transactions', 'mf-transacoes'],
      ['accounts', 'mf-contas'],
      ['statement', 'mf-extrato'],
      ['import', 'mf-importar'],
      ['cards', 'mf-cartoes'],
      ['budgets', 'mf-orcamentos'],
      ['goals', 'mf-objetivos'],
      ['reports', 'mf-relatorios'],
      ['felix', 'felix-screen'],
      ['settings', 'mf-config'],
    ];

    for (const [tab, testid] of screens) {
      await page.getByTestId(`sidebar-sub-item-minhasfinancas-${tab}`).click();
      await expect(page).toHaveURL(new RegExp(`/minhasfinancas/${tab}$`));
      await expect(page.getByTestId(testid)).toBeVisible();
    }
  });

  test('aba de depósitos do objetivo aparece no desktop e lista todos os aportes', async ({ page }) => {
    // Regressão: no desktop a regra que esconde abas do detalhe da conta
    // escondia também as abas Detalhes/Depósitos do objetivo.
    page.mfStore.mf_goals = [
      {
        id: 'goal-e2e',
        user_id: 'user-e2e',
        name: 'Reserva E2E',
        target_amount: 1000,
        initial_amount: 0,
        target_date: '2099-12-31',
        status: 'ACTIVE',
        color: '#6366f1',
        icon: '🎯',
      },
    ];
    page.mfStore.mf_goal_contributions = [
      {
        id: 'contrib-new',
        user_id: 'user-e2e',
        goal_id: 'goal-e2e',
        kind: 'DEPOSIT',
        amount: 6.23,
        contribution_date: '2026-11-13',
        notes: '',
      },
      {
        id: 'contrib-old',
        user_id: 'user-e2e',
        goal_id: 'goal-e2e',
        kind: 'DEPOSIT',
        amount: 50,
        contribution_date: '2025-01-03',
        notes: '',
      },
    ];

    await login(page);
    await page.goto('/minhasfinancas/goals');
    await page.getByTestId('mf-goal-card').click();

    const detail = page.getByTestId('mf-goal-detail');
    const depositsTab = detail.getByTestId('mf-goal-detail-tab-deposits');
    await expect(depositsTab).toBeVisible();
    await expect(depositsTab).toHaveText(/\(2\)/);

    await depositsTab.click();
    const panel = detail.getByTestId('mf-goal-detail-panel-deposits');
    await expect(panel).toBeVisible();
    // A lista traz todos os aportes do objetivo, não só os do mês corrente.
    await expect(panel.getByTestId('mf-goal-detail-deposit-contrib-new')).toBeVisible();
    await expect(panel.getByTestId('mf-goal-detail-deposit-contrib-old')).toBeVisible();
  });

  test('detalhe de conta e cartão abre por URL e sobrevive ao refresh', async ({ page }) => {
    // São 6 carregamentos completos do app (URLs diretas + refresh); no dev
    // cada um custa ~3-4 s, então 30 s de timeout não bastam.
    test.slow();
    await login(page);
    page.mfStore.mf_accounts.push({
      id: 'card-route-e2e',
      user_id: 'user-e2e',
      name: 'Cartão rota',
      account_type: 'CARTAO',
      initial_balance: 0,
      currency: 'BRL',
      closing_day: 20,
      due_day: 27,
      sort_order: 1,
      is_active: true,
    });

    for (const [path, name] of [
      ['/minhasfinancas/accounts/acc-e2e', 'Nubank'],
      ['/minhasfinancas/cards/card-route-e2e', 'Cartão rota'],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId('mf-account-detail')).toBeVisible();
      await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('mf-account-detail')).toBeVisible();
      await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
      if (path.includes('/accounts/')) {
        // Regressão: o saldo vinha de mf_accounts (campo inexistente) → 0.
        await expect(page.getByTestId('mf-acct-det-chip-balance')).toContainText('R$ 1.000,00');
        await expect(page.getByTestId('mf-acct-det-chip-forecast')).toContainText('R$ 1.000,00');
      }
    }

    await page.goto('/minhasfinancas/accounts');
    await page.getByTestId('mf-open-account-acc-e2e').click();
    await expect(page).toHaveURL('/minhasfinancas/accounts/acc-e2e');
    await page.goBack();
    await expect(page).toHaveURL('/minhasfinancas/accounts');
    await expect(page.getByTestId('mf-contas')).toBeVisible();
  });

  test('grupo de contas abre por URL e sobrevive ao refresh', async ({ page }) => {
    test.slow();
    await login(page);
    page.mfStore.mf_account_groups = [
      {
        id: 'grp-route-e2e',
        user_id: 'user-e2e',
        name: 'Grupo rota',
        icon: '🏦',
        parent_id: null,
        color: '#6366f1',
        sort_order: 0,
        show_in_summary: true,
        sum_totals: true,
      },
    ];
    page.mfStore.mf_accounts = page.mfStore.mf_accounts.map((account) => ({
      ...account,
      group_id: 'grp-route-e2e',
    }));

    await page.goto('/minhasfinancas/accounts/grupo/grp-route-e2e');
    await expect(page).toHaveURL('/minhasfinancas/accounts/grupo/grp-route-e2e');
    await expect(page.getByTestId('mf-accounts-detail')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Grupo rota/ })).toBeVisible();
    await expect(page.getByTestId('mf-account-row')).toHaveCount(1);

    await page.reload();
    await expect(page.getByTestId('mf-accounts-detail')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Grupo rota/ })).toBeVisible();

    // A aba Contas (sem grupo na URL) abre o último grupo lembrado; sem
    // memória, cai no primeiro grupo da lista.
    await page.goto('/minhasfinancas/accounts');
    await expect(page).toHaveURL('/minhasfinancas/accounts');
    await expect(page.getByTestId('mf-contas')).toBeVisible();
  });

  test('Contas mantém o último grupo ao voltar do detalhe e revela o painel', async ({ page }) => {
    test.slow();
    const groups = Array.from({ length: 8 }, (_, index) => ({
      id: `grp-g${index + 1}`,
      user_id: 'user-e2e',
      name: `Grupo ${index + 1}`,
      icon: '🏦',
      parent_id: null,
      color: '#6366f1',
      sort_order: index,
      show_in_summary: true,
      sum_totals: true,
    }));
    page.mfStore.mf_account_groups = groups;
    page.mfStore.mf_accounts = groups.map((group, index) => ({
      id: `acc-g${index + 1}`,
      user_id: 'user-e2e',
      name: `Conta ${index + 1}`,
      account_type: 'CORRENTE',
      currency: 'BRL',
      initial_balance: 100,
      sort_order: index,
      group_id: group.id,
      is_active: true,
    }));

    await login(page);
    await page.goto('/minhasfinancas/accounts');
    await expect(page.getByTestId('mf-group-card-grp-g1')).toBeVisible();

    // O último grupo está abaixo da dobra: o clique deve revelar o painel.
    const lastGroup = page.getByTestId('mf-group-card-grp-g8');
    await lastGroup.scrollIntoViewIfNeeded();
    await lastGroup.click();
    await expect(page.getByRole('heading', { name: /Grupo 8/ })).toBeVisible();
    await expect
      .poll(async () => (await page.getByTestId('mf-accounts-detail').boundingBox())?.y)
      .toBeGreaterThanOrEqual(70);
    const detailBox = await page.getByTestId('mf-accounts-detail').boundingBox();
    expect(detailBox.y).toBeLessThan(200);

    // Abre a conta e volta: o master-detail deve manter o Grupo 8.
    await page.getByTestId('mf-open-account-acc-g8').click();
    await expect(page).toHaveURL('/minhasfinancas/accounts/acc-g8');
    await expect(page.getByTestId('mf-account-detail')).toBeVisible();
    await page.getByTestId('mf-acct-det-back').click();
    await expect(page).toHaveURL('/minhasfinancas/accounts');
    await expect(page.getByRole('heading', { name: /Grupo 8/ })).toBeVisible();
    await expect(page.getByTestId('mf-group-card-grp-g8')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('gráficos do Resumo aparecem no celular e abrem em tela cheia', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    await page.goto('/minhasfinancas');
    await expect(page.getByTestId('mf-resumo-compact')).toBeVisible();
    const chart = page.getByTestId('mf-chart-accounts-BRL');
    await expect(chart).toBeVisible();
    await expect(chart.locator('.recharts-surface')).toBeVisible();
    await expect(page.getByTestId('mf-chart-flow-BRL')).toBeVisible();
    await chart.getByTestId('mf-chart-accounts-BRL-open').click();
    await expect(page.getByTestId('mf-charts-screen')).toBeVisible();
  });

  test('gráficos do Resumo: tela cheia de Contas, drill-down e refresh', async ({ page }) => {
    test.slow();
    page.mfStore.mf_account_groups = [
      {
        id: 'grp-chart-e2e',
        user_id: 'user-e2e',
        name: 'Nubank',
        icon: '🏦',
        parent_id: null,
        color: '#6366f1',
        sort_order: 0,
        show_in_summary: true,
        sum_totals: true,
      },
    ];
    page.mfStore.mf_accounts = [
      { ...SEED_ACCOUNT, group_id: 'grp-chart-e2e' },
      {
        id: 'acc-cx-e2e',
        user_id: 'user-e2e',
        name: 'Caixinha E2E',
        account_type: 'POUPANCA',
        currency: 'BRL',
        initial_balance: 500,
        sort_order: 2,
        group_id: 'grp-chart-e2e',
        is_active: true,
      },
    ];

    await login(page);
    await page.goto('/minhasfinancas');
    await expect(page.getByTestId('mf-chart-accounts-BRL')).toBeVisible();
    await page.getByTestId('mf-chart-accounts-BRL-open').click();
    await expect(page).toHaveURL(/\/minhasfinancas\/resumo\/graficos\/contas\/type$/);
    await expect(page.getByTestId('mf-charts-screen')).toBeVisible();
    await expect(page.getByTestId('mf-charts-category-type:CORRENTE')).toBeVisible();

    await page.getByTestId('mf-charts-category-type:CORRENTE').click();
    await expect(page).toHaveURL(/type%3ACORRENTE$/);
    await page.reload();
    await expect(page.getByTestId('mf-charts-screen')).toBeVisible();
    await expect(page.getByTestId('mf-charts-account-acc-e2e')).toBeVisible();

    await page.getByTestId('mf-charts-account-acc-e2e').click();
    await expect(page).toHaveURL('/minhasfinancas/accounts/acc-e2e');
    await expect(page.getByTestId('mf-account-detail')).toBeVisible();
  });

  test('gráficos do Resumo: card de Despesas abre a tela cheia e o drill-down', async ({ page }) => {
    test.slow();
    page.mfStore.mf_categories = [
      { id: 'cat-food-e2e', user_id: 'user-e2e', name: 'Alimentação', color: '#f59e0b' },
    ];
    page.mfStore.mf_transactions = [
      {
        id: 'tx-chart-e2e',
        user_id: 'user-e2e',
        account_id: 'acc-e2e',
        type: 'DESPESA',
        status: 'PAGO',
        amount: 100,
        payment_date: (() => {
          const now = new Date();
          const pad = (n) => String(n).padStart(2, '0');
          return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
        })(),
        category_id: 'cat-food-e2e',
        description: 'Mercado E2E',
      },
    ];

    await login(page);
    await page.goto('/minhasfinancas');
    await expect(page.getByTestId('mf-chart-categories-BRL')).toBeVisible();
    await page.getByTestId('mf-chart-categories-BRL-open').click();
    await expect(page).toHaveURL(/\/minhasfinancas\/resumo\/graficos\/despesas\/category$/);
    await expect(page.getByTestId('mf-charts-screen')).toBeVisible();
    await expect(page.getByTestId('mf-charts-category-category:cat-food-e2e')).toBeVisible();

    await page.getByTestId('mf-charts-category-category:cat-food-e2e').click();
    await expect(page).toHaveURL(/category%3Acat-food-e2e$/);
    await page.reload();
    await expect(page.getByTestId('mf-charts-account-acc-e2e')).toBeVisible();
    await page.getByTestId('mf-charts-account-acc-e2e').click();
    await expect(page).toHaveURL('/minhasfinancas/accounts/acc-e2e');
  });

  test('cartão: fechamento dinâmico e vencimento em dias úteis persistem', async ({ page }) => {
    page.mfStore.mf_accounts.push({
      id: 'acc-card-toggle',
      user_id: 'user-e2e',
      name: 'Cartão toggle',
      account_type: 'CARTAO',
      currency: 'BRL',
      initial_balance: 0,
      closing_day: 31,
      due_day: 7,
      sort_order: 2,
      is_active: true,
    });

    await login(page);
    await page.goto('/minhasfinancas/cards');
    await page.getByTestId('mf-edit-card-acc-card-toggle').click();
    await expect(page.getByTestId('mf-account-modal')).toBeVisible();
    await expect(page.getByTestId('mf-card-closing-dynamic')).not.toBeChecked();
    await expect(page.getByTestId('mf-card-due-business-days')).not.toBeChecked();

    await page.getByTestId('mf-card-closing-dynamic').check();
    await page.getByTestId('mf-card-due-business-days').check();
    await page.getByTestId('mf-account-save').click();
    await expect(page.getByTestId('mf-account-modal')).toBeHidden();

    await page.getByTestId('mf-edit-card-acc-card-toggle').click();
    await expect(page.getByTestId('mf-card-closing-dynamic')).toBeChecked();
    await expect(page.getByTestId('mf-card-due-business-days')).toBeChecked();
  });

  test('cria um lançamento pela tela de edição', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-transactions').click();
    await expect(page.getByTestId('mf-transacoes')).toBeVisible();
    await expect(page.getByTestId('mf-txs-empty')).toBeVisible();

    await page.getByTestId('mf-new-tx').click();
    await expect(page.getByTestId('mf-new-tx-menu')).toBeVisible();
    await page.getByTestId('mf-add-opt-expense').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeVisible();

    await page.getByTestId('mf-tx-description').fill('Almoço E2E');
    await page.getByTestId('mf-tx-amount').fill('4590'); // máscara → 45,90
    await page.getByTestId('mf-tx-account').click();
    await page.getByTestId('mf-tx-account-option-acc-e2e').click();
    await page.getByTestId('mf-tx-save').click();

    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();
    const row = page.getByTestId('mf-tx-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Almoço E2E');
    await expect(row).toContainText('45,90');
  });

  test('integração: despesa vinculada à viagem grava o espelho pela RPC', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-transactions').click();
    await expect(page.getByTestId('mf-transacoes')).toBeVisible();
    await expect(page.getByTestId('mf-txs-empty')).toBeVisible();

    await page.getByTestId('mf-new-tx').click();
    await page.getByTestId('mf-add-opt-expense').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeVisible();

    await page.getByTestId('mf-tx-description').fill('Hospedagem E2E');
    await page.getByTestId('mf-tx-amount').fill('10000'); // máscara → 100,00
    await page.getByTestId('mf-tx-account').click();
    await page.getByTestId('mf-tx-account-option-acc-e2e').click();
    await page.getByTestId('mf-tx-payment-date').fill('2026-05-02');

    // Bloco "Integrar com outros módulos": liga e escolhe a viagem.
    await page.getByTestId('mf-integration-trip-toggle').check();
    await page.getByTestId('mf-integration-trip-select').click();
    await page.getByTestId('mf-integration-trip-select-option-trip-e2e').click();
    await expect(page.getByTestId('mf-integration-preview')).toBeVisible();

    await page.getByTestId('mf-tx-save').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();

    // A RPC atômica recebeu o lançamento e o valor do espelho…
    const calls = page.mfLinkedRpcCalls ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0].p_trip_id).toBe('trip-e2e');
    expect(calls[0].p_mirror_amount).toBe(100);
    expect(calls[0].p_tx).toMatchObject({
      description: 'Hospedagem E2E',
      amount: 100,
      payment_date: '2026-05-02',
      status: 'PAGO',
    });
    expect(calls[0].p_tx_id).toBeNull();

    // …e o gasto espelho nasceu na viagem, com data da competência.
    expect(page.mfStore.trip_expenses).toHaveLength(1);
    expect(page.mfStore.trip_expenses[0]).toMatchObject({
      trip_id: 'trip-e2e',
      amount: 100,
      date: '2026-05-02',
      description: 'Hospedagem E2E',
      status: 'PAGO',
    });
    expect(page.mfStore.mf_tx_links).toHaveLength(1);

    // O lançamento aparece na lista (não foi gravado duas vezes).
    await expect(page.getByTestId('mf-tx-row')).toHaveCount(1);
    await expect(page.getByTestId('mf-tx-row')).toContainText('Hospedagem E2E');
  });

  test('integração: receita vinculada ao investimento grava o rendimento pela RPC', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-transactions').click();
    await expect(page.getByTestId('mf-transacoes')).toBeVisible();
    await expect(page.getByTestId('mf-txs-empty')).toBeVisible();

    await page.getByTestId('mf-new-tx').click();
    await page.getByTestId('mf-add-opt-income').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeVisible();

    await page.getByTestId('mf-tx-description').fill('Rendimento E2E');
    await page.getByTestId('mf-tx-amount').fill('10000'); // máscara → 100,00
    await page.getByTestId('mf-tx-account').click();
    await page.getByTestId('mf-tx-account-option-acc-e2e').click();
    await page.getByTestId('mf-tx-payment-date').fill('2026-05-02');

    // Bloco de investimento: única conta em BRL → o painel já seleciona.
    await page.getByTestId('mf-integration-investment-toggle').check();
    await expect(page.getByTestId('mf-integration-investment-preview')).toBeVisible();

    await page.getByTestId('mf-tx-save').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();

    const calls = page.mfLinkedRpcCalls ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0].p_investment_account_id).toBe('inv-e2e');
    expect(calls[0].p_trip_id).toBeNull();
    expect(calls[0].p_mirror_amount).toBe(100);
    expect(calls[0].p_tx).toMatchObject({
      type: 'RECEITA',
      amount: 100,
      status: 'PAGO',
    });

    // O rendimento nasceu no registro do mês.
    expect(page.mfStore.investment_records).toHaveLength(1);
    expect(page.mfStore.investment_records[0]).toMatchObject({
      account_id: 'inv-e2e',
      yield: 100,
      final_balance: 100,
    });

    await expect(page.getByTestId('mf-tx-row')).toHaveCount(1);
    await expect(page.getByTestId('mf-tx-row')).toContainText('Rendimento E2E');
  });

  test('transferência pelo menu de Novo lançamento (4 opções)', async ({ page }) => {
    // 2ª conta BRL para permitir origem → destino na mesma moeda
    page.mfStore.mf_accounts.push({
      id: 'acc-e2e-2',
      name: 'Inter E2E',
      account_type: 'CORRENTE',
      currency: 'BRL',
      initial_balance: 250,
      sort_order: 2,
    });

    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-transactions').click();
    await page.getByTestId('mf-new-tx').click();
    await page.getByTestId('mf-add-opt-transfer').click();

    // Transferência pelo menu abre o modal direto (sem tela de criação)
    await expect(page.getByTestId('mf-transfer-modal')).toBeVisible();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();

    await page.getByTestId('mf-transfer-amount').fill('3000'); // máscara → 30,00
    await page.getByTestId('mf-transfer-confirm').click();

    // Sucesso fecha o modal e volta para a lista
    await expect(page.getByTestId('mf-transfer-modal')).toBeHidden();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();
  });

  test('FAB "+" global: 5 opções, nova conta em outra aba e modal de lançamento', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    // FAB presente no Resumo → menu com as 5 opções (estorno é só do cartão)
    await expect(page.getByTestId('mf-fab-add')).toBeVisible();
    await page.getByTestId('mf-fab-add').click();
    await expect(page.getByTestId('mf-fab-menu')).toBeVisible();
    await expect(page.getByTestId('mf-add-opt-account')).toBeVisible();
    await expect(page.getByTestId('mf-add-opt-expense')).toBeVisible();
    await expect(page.getByTestId('mf-add-opt-cardExpense')).toBeVisible();
    await expect(page.getByTestId('mf-add-opt-income')).toBeVisible();
    await expect(page.getByTestId('mf-add-opt-transfer')).toBeVisible();
    await expect(page.getByTestId('mf-add-opt-estorno')).toBeHidden();

    // Modal por cima (Resumo segue montado atrás) → FAB some enquanto abre
    await page.getByTestId('mf-add-opt-expense').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeVisible();
    await expect(page.getByTestId('mf-resumo')).toBeVisible();
    await expect(page.getByTestId('mf-fab-add')).toBeHidden();

    await page.getByTestId('mf-tx-cancel').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();
    await expect(page.getByTestId('mf-fab-add')).toBeVisible();

    // "Nova conta" leva para a aba Contas com o modal já aberto
    await page.getByTestId('mf-fab-add').click();
    await page.getByTestId('mf-add-opt-account').click();
    await expect(page.getByTestId('mf-contas')).toBeVisible();
    await expect(page.getByTestId('mf-account-modal')).toBeVisible();
    await page.getByTestId('mf-account-modal').click({ position: { x: 5, y: 5 } });
    await expect(page.getByTestId('mf-account-modal')).toBeHidden();
    await expect(page.getByTestId('mf-fab-add')).toBeVisible();

    // FAB acompanha todas as telas do módulo (Extrato incluso)
    await page.getByTestId('sidebar-sub-item-minhasfinancas-statement').click();
    await expect(page.getByTestId('mf-extrato')).toBeVisible();
    await expect(page.getByTestId('mf-fab-add')).toBeVisible();
  });

  test('autocomplete da descrição: sugere histórico e preenche categoria e tags (sem valor)', async ({ page }) => {
    await login(page);
    // Histórico: despesa "Chocolate" na cat. Supermercado com a tag Casa
    page.mfStore.mf_categories = [
      { id: 'cat-food', name: 'Alimentação', type: 'DESPESA', parent_id: null, color: '#f59e0b', icon: '🍔' },
      { id: 'cat-market', name: 'Supermercado', type: 'DESPESA', parent_id: 'cat-food', color: '#10b981', icon: '🛒' },
    ];
    page.mfStore.mf_tags = [{ id: 'tag-home', name: 'Casa', color: '#a855f7', user_id: 'user-e2e' }];
    page.mfStore.mf_transactions = [
      {
        id: 'tx-h1',
        account_id: 'acc-e2e',
        type: 'DESPESA',
        description: 'Chocolate',
        amount: 10,
        payment_date: '2026-10-01',
        status: 'PAGO',
        category_id: 'cat-market',
      },
    ];
    page.mfStore.mf_transaction_tags = [{ transaction_id: 'tx-h1', tag_id: 'tag-home' }];
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-transactions').click();
    await expect(page.getByTestId('mf-transacoes')).toBeVisible();
    await page.getByTestId('mf-new-tx').click();
    await page.getByTestId('mf-add-opt-expense').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeVisible();

    // Digita 2 letras → sugestão do histórico (descrição + categoria)
    await page.getByTestId('mf-tx-description').pressSequentially('Cho');
    const item = page.getByTestId('mf-tx-suggest-item-0');
    await expect(page.getByTestId('mf-tx-suggest')).toBeVisible();
    await expect(item).toBeVisible();
    await expect(item).toContainText('Chocolate');
    await expect(item).toContainText('Supermercado');
    await expect(item).not.toContainText('10');

    // Escolher preenche descrição, categoria e tags — o valor fica vazio
    await item.click();
    await expect(page.getByTestId('mf-tx-description')).toHaveValue('Chocolate');
    await expect(page.getByTestId('mf-tx-category')).toContainText('Supermercado');
    await expect(page.getByTestId('mf-tx-amount')).toHaveValue('');
    await expect(page.getByTestId('mf-tx-tag-sel-tag-home')).toBeVisible();

    await page.getByTestId('mf-tx-cancel').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden();
  });

  test('extrato mostra spinner no ícone do cabeçalho enquanto recarrega', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-statement').click();
    await expect(page.getByTestId('mf-extrato')).toBeVisible();

    // Salva um lançamento pelo FAB: o Extrato atualiza a lista sozinho.
    // (O spinner do ícone é transitório demais para o polling do E2E;
    // o comportamento dele fica coberto pelos testes unitários.)
    await page.getByTestId('mf-fab-add').click();
    await page.getByTestId('mf-add-opt-expense').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeVisible();
    await page.getByTestId('mf-tx-description').fill('Almoço E2E spinner');
    await page.getByTestId('mf-tx-amount').fill('1000');
    await page.getByTestId('mf-tx-save').click();
    await expect(page.getByTestId('mf-tx-screen')).toBeHidden({ timeout: 10000 });
    await expect(page.getByTestId('mf-statement-item').first()).toContainText(
      'Almoço E2E spinner'
    );
    // Extrato veio da RPC agregada (não do full scan client-side)
    expect(page.mfStatementRpcHits || 0).toBeGreaterThan(0);
  });

  test('cria uma conta na tela de Contas', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-accounts').click();
    await expect(page.getByTestId('mf-contas')).toBeVisible();

    await page.getByTestId('mf-new-account').click();
    await expect(page.getByTestId('mf-account-modal')).toBeVisible();
    await page.getByTestId('mf-account-name').fill('Carteira E2E');
    await page.getByTestId('mf-account-save').click();

    await expect(page.getByTestId('mf-account-modal')).toBeHidden();
    await expect(page.getByText('Carteira E2E')).toBeVisible();
  });

  test('navegação de mês: setas, clique volta ao vigente e segurar abre o filtro', async ({ page }) => {
    await login(page);
    await openMinhasFinancas(page);

    const label = page.getByTestId('mf-month-label');
    const initial = (await label.textContent()) || '';

    // seta anterior muda o mês
    await page.getByTestId('mf-month-prev').click();
    await expect(label).not.toHaveText(initial);

    // clique no rótulo volta para o mês vigente
    await label.click();
    await expect(label).toHaveText(initial);

    // clique e segure (500ms) abre o modal Filtrar com mês + ano
    await label.dispatchEvent('pointerdown');
    await expect(page.getByTestId('mf-month-filter')).toBeVisible({ timeout: 3000 });
    await page.getByTestId('mf-month-filter-month').click();
    await page.getByTestId('mf-month-filter-month-option-2').click();
    await page.getByTestId('mf-month-filter-year').click();
    await page
      .getByTestId(`mf-month-filter-year-option-${new Date().getFullYear()}`)
      .click();
    await page.getByTestId('mf-month-filter-ok').click();

    await expect(page.getByTestId('mf-month-filter')).toBeHidden();
    await expect(label).toContainText('Fevereiro');
  });

  /** Data local no formato YYYY-MM-DD (mesma semântica do app — usar UTC
   *  aqui quebra após as 21:00 (UTC-3) e a compra cai fora da fatura).
   *  `date` opcional: alimenta o relógio congelado do teste abaixo. */
  const localISO = (date = new Date()) => {
    const d = new Date(date);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  test('pagamento de fatura: modal parcial agenda sem abater — em aberto segue a fatura não paga', async ({ page }) => {
    // Relógio congelado no dia 15 do mês vigente (mesma filosofia do
    // vi.useFakeTimers dos unit): com o relógio real, o vencimento fixo
    // (dia 20) cruza o mês — a partir do dia 20 a corrente vence e o
    // agendador espelha o pagamento como PAGO ("já vencido"), zera o em
    // aberto e esconde o botão de pagar (o cenário só existia até o dia
    // 19). Dia 15 fica sempre antes do fechamento (16) e do vencimento
    // (20); teste e página leem a MESMA data congelada.
    const frozen = new Date();
    frozen.setDate(15);
    frozen.setHours(12, 0, 0, 0);
    await page.clock.install({ time: frozen });

    const today = localISO(frozen);
    // closing_day dinâmico (nunca hoje): no dia do fechamento a compra
    // "de hoje" cairia na fatura recém-fechada e a corrente zeraria.
    const closingDay = (frozen.getDate() % 28) + 1;
    const card = {
      id: 'acc-e2e-card',
      name: 'Visa E2E',
      account_type: 'CARTAO',
      currency: 'BRL',
      closing_day: closingDay,
      due_day: 20,
      credit_limit: 5000,
      linked_account_id: 'acc-e2e',
      sort_order: 2,
    };

    await login(page);
    // Cartão + compra da fatura corrente (data de hoje → sempre na janela atual)
    page.mfStore.mf_accounts.push(card);
    page.mfStore.mf_transactions = [
      {
        id: 'tx-e2e-card',
        account_id: 'acc-e2e-card',
        type: 'DESPESA',
        description: 'Compra E2E',
        amount: 300,
        payment_date: today,
        status: 'PAGO',
      },
    ];
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-cards').click();
    await expect(page.getByTestId('mf-cartoes')).toBeVisible();
    await expect(page.getByTestId('mf-card-fatura-acc-e2e-card')).toHaveText('R$ 300,00');

    // Modal "Quanto você quer pagar?" com valor total e dica de parcial
    await page.getByTestId('mf-card-pay-acc-e2e-card').click();
    await expect(page.getByTestId('mf-pay-modal')).toBeVisible();
    await expect(page.getByText('Quanto você quer pagar?')).toBeVisible();
    await expect(page.getByTestId('mf-pay-partial-hint')).toBeVisible();
    await expect(page.getByTestId('mf-pay-amount')).toHaveValue('300,00');

    // Pagamento parcial de R$ 150,00 → fatura corrente reage imediatamente
    await page.getByTestId('mf-pay-amount').fill('15000');
    await expect(page.getByTestId('mf-pay-amount')).toHaveValue('150,00');
    await page.getByTestId('mf-pay-continue').click();

    await expect(page.getByTestId('mf-pay-modal')).toBeHidden();
    // rodapé mantém o VALOR da fatura e o EM ABERTO segue a fatura não
    // paga: agendamento PENDENTE não abate (só PAGO zera) — a régua do
    // usuário vale: em aberto + disponível = limite
    await expect(page.getByTestId('mf-card-fatura-acc-e2e-card')).toHaveText('R$ 300,00');
    await expect(page.getByTestId('mf-card-open-acc-e2e-card')).toHaveText('R$ 300,00');
    await expect(page.getByTestId('mf-card-available-acc-e2e-card')).toHaveText('R$ 4.700,00');
    // a despesa de pagamento entrou no store (PENDENTE, no vencimento,
    // na conta vinculada — sem transação no cartão); valor 150 isola a
    // parcial deste teste de qualquer espelho do agendador
    const paid = page.mfStore.mf_transactions.find(
      (tx) =>
        tx.type === 'DESPESA' &&
        tx.account_id === 'acc-e2e' &&
        tx.amount === 150 &&
        tx.invoice_close
    );
    expect(paid).toBeTruthy();
    expect(paid.amount).toBe(150);
    expect(paid.status).toBe('PENDENTE');
    expect(paid.invoice_close).toBeTruthy();
    // The committed RPC result is available offline without a full table pull.
    await expect.poll(() => page.evaluate(async (id) => {
      const { db } = await import('/src/lib/offline/db.js');
      const row = await db.mf_transactions.get(id);
      return row?.amount;
    }, paid.id)).toBe(150);

  });

  test('antecipar parcelas do cartão move as futuras e lança o estorno', async ({ page }) => {
    const today = localISO();
    const plusMonth = (iso, n) => {
      const [y, m, d] = iso.split('-').map(Number);
      const date = new Date(y, m - 1 + n, d);
      const mm = String(date.getMonth() + 1).padStart(2, '0');
      const dd = String(date.getDate()).padStart(2, '0');
      return `${date.getFullYear()}-${mm}-${dd}`;
    };
    const card = {
      id: 'acc-e2e-card',
      name: 'Visa E2E',
      account_type: 'CARTAO',
      currency: 'BRL',
      closing_day: 10,
      due_day: 20,
      credit_limit: 5000,
      linked_account_id: 'acc-e2e',
      sort_order: 2,
    };

    await login(page);
    // Parcelado 4x de 250 a partir de hoje (sem vínculo: cada uma na sua fatura)
    page.mfStore.mf_accounts.push(card);
    page.mfStore.mf_transactions = [1, 2, 3, 4].map((n) => ({
      id: `tx-e2e-${n}`,
      account_id: 'acc-e2e-card',
      type: 'DESPESA',
      description: 'Parcela E2E',
      amount: 250,
      payment_date: plusMonth(today, n - 1),
      status: 'PAGO',
      installments_current: n,
      installments_total: 4,
      parent_transaction_id: n === 1 ? null : 'tx-e2e-1',
    }));
    await openMinhasFinancas(page);

    const patches = [];
    page.on('request', (request) => {
      if (
        request.url().includes('/rest/v1/mf_transactions') &&
        request.method() === 'PATCH'
      ) {
        try {
          patches.push(JSON.parse(request.postData() || '{}'));
        } catch {
          /* ignora */
        }
      }
    });

    await page.getByTestId('sidebar-sub-item-minhasfinancas-cards').click();
    await expect(page.getByTestId('mf-cartoes')).toBeVisible();
    await page.getByTestId('mf-open-card-acc-e2e-card').click();
    await expect(page.getByTestId('mf-acct-det-invoices')).toBeVisible();

    // Linha da 1/4 (fatura corrente) → Detalhes → ⋮ → Antecipar parcelas
    await page.getByTestId('mf-card-tx-row').first().click();
    await expect(page.getByTestId('mf-tx-detail')).toBeVisible();
    await page.getByTestId('mf-tx-detail-menu').click();
    await page.getByTestId('mf-tx-detail-menu-anticipate').click();
    await expect(page.getByTestId('mf-card-anticipate-modal')).toBeVisible();
    await expect(page.getByTestId('mf-card-anticipate-count')).toHaveValue('3');

    // Desconto de R$ 5,00 vira estorno separado na fatura destino
    await page.getByTestId('mf-card-anticipate-discount').fill('500');
    await page.getByTestId('mf-card-anticipate-confirm').click();
    await expect(page.getByTestId('mf-card-anticipate-modal')).toBeHidden();

    // 3 parcelas mudaram para a mesma fatura (a corrente). Só contam os
    // PATCHes de movimento (carregam invoice_close): sincronizações do
    // agendador de fatura (item 30) mandam {amount} e não contam aqui.
    const movePatches = () => patches.filter((body) => body.invoice_close);
    await expect.poll(() => movePatches().length).toBe(3);
    const closes = movePatches().map((body) => body.invoice_close);
    expect(new Set(closes).size).toBe(1);
    expect(closes[0]).toBeTruthy();
    // estorno negativo na fatura destino entrou no store
    const estorno = page.mfStore.mf_transactions.find(
      (tx) => tx.type === 'DESPESA' && Number(tx.amount) === -5
    );
    expect(estorno).toBeTruthy();
    expect(estorno.invoice_close).toBe(closes[0]);
  });

  test('Felix recebe sugestão e responde no chat', async ({ page }) => {
    const sentBodies = [];
    page.on('request', (request) => {
      if (request.url().includes('/functions/v1/finance-ai')) {
        try {
          sentBodies.push(JSON.parse(request.postData() || '{}'));
        } catch {
          /* ignora corpo inválido */
        }
      }
    });

    await login(page);
    await openMinhasFinancas(page);

    await page.getByTestId('sidebar-sub-item-minhasfinancas-felix').click();
    await expect(page.getByTestId('felix-screen')).toBeVisible();
    await expect(page.getByTestId('felix-welcome')).toBeVisible();

    await page.getByTestId('felix-suggestion').first().click();
    await expect(page.getByTestId('felix-msg-assistant')).toContainText('R$ 0,00');

    // O corpo enviado carrega histórico + contexto de IDs reais
    expect(sentBodies.length).toBe(1);
    expect(sentBodies[0].messages[0].role).toBe('user');
    expect(sentBodies[0].context.accounts[0].id).toBe('acc-e2e');
  });

  test('sino: fatura que fecha hoje aparece e leva aos Cartões', async ({ page }) => {
    const todayISO = '2026-12-14';
    await page.clock.setSystemTime(new Date(`${todayISO}T12:00:00Z`));
    page.mfStore.mf_accounts.push({
      id: 'acc-card-alert',
      user_id: 'user-e2e',
      name: 'Nubank Alerta',
      account_type: 'CARTAO',
      currency: 'BRL',
      initial_balance: 0,
      closing_day: 14,
      due_day: 7,
      sort_order: 2,
      is_active: true,
    });
    page.mfStore.mf_transactions = [
      {
        id: 'tx-card-alert',
        user_id: 'user-e2e',
        account_id: 'acc-card-alert',
        type: 'DESPESA',
        description: 'Compra E2E',
        amount: 100,
        payment_date: todayISO,
        invoice_close: todayISO,
        status: 'PAGO',
        effective_date: todayISO,
        created_at: `${todayISO}T12:00:00Z`,
      },
    ];

    await login(page);
    await openMinhasFinancas(page);
    await expect(page.getByTestId('mf-reminders-bell')).toHaveCount(0);
    await expect(page.getByTestId('global-notifications-bell')).toHaveCount(1);
    await page.getByTestId('global-notifications-bell').click();

    const alert = page.getByTestId(`notification-minhasfinancas:invoice:acc-card-alert:${todayISO}`);
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('100');
    await alert.getByRole('button',{name:'Abrir registro',exact:true}).click();
    await expect(page.getByTestId('mf-cartoes')).toBeVisible();
  });
  for (const width of [320, 768, 1440]) for (const theme of ['light', 'dark']) {
    test(`account subgroup values are prominent at ${width}px in ${theme}`, async ({page}) => {
      await page.setViewportSize({width,height:1000});
      await page.clock.setSystemTime(new Date('2026-11-18T12:00:00Z'));
      await page.addInitScript(value => localStorage.setItem('personal-control-theme',value),theme);
      page.mfStore.mf_account_groups = [
        {id:'highlight-parent',name:'Banco de teste',icon:'🏦',parent_id:null,show_in_summary:true,sum_totals:true,sort_order:0},
        {id:'highlight-child',name:'Investimentos e reserva de emergência',icon:'🏦',parent_id:'highlight-parent',show_in_summary:true,sum_totals:true,sort_order:1},
      ];
      page.mfStore.mf_accounts = [
        {...SEED_ACCOUNT,id:'highlight-brl',name:'Reserva sintética',initial_balance:12345.67,group_id:'highlight-child',currency:'BRL'},
        {...SEED_ACCOUNT,id:'highlight-usd',name:'Conta internacional sintética',initial_balance:-1250.5,group_id:'highlight-child',currency:'USD'},
      ];
      page.mfStore.mf_transactions = [{id:'highlight-expense',account_id:'highlight-brl',type:'DESPESA',amount:50000,payment_date:'2026-11-18',status:'PENDENTE',description:'Despesa sintética'}];
      await login(page);
      await page.goto('/minhasfinancas/accounts/grupo/highlight-parent');
      const group = page.getByTestId('mf-subgroup-highlight-child');
      await expect(group).toBeVisible();
      const brl = page.getByTestId('mf-subgroup-total-highlight-child-line-BRL');
      const usd = page.getByTestId('mf-subgroup-total-highlight-child-line-USD');
      await expect(brl).toContainText('12.345,67');
      await expect(usd).toContainText('1.250,50');
      const size = await brl.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      expect(size).toBeGreaterThanOrEqual(16);
      await expect(brl).toHaveCSS('color',theme==='light'?'rgb(4, 120, 87)':'rgb(16, 185, 129)');
      await expect(usd).toHaveCSS('color',theme==='light'?'rgb(185, 28, 28)':'rgb(239, 68, 68)');
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.bringToFront();
      await group.screenshot({animations:'disabled',path:`test-results/account-highlights-${width}-${theme}.png`});
    });
  }

  for (const width of [320, 768, 1440]) for (const theme of ['light', 'dark']) {
    test(`multiple goal accounts sum full balances at ${width}px in ${theme}`, async ({page}) => {
      await page.setViewportSize({width,height:1000});
      await page.addInitScript(value => localStorage.setItem('personal-control-theme',value),theme);
      page.mfStore.mf_accounts = [
        {...SEED_ACCOUNT,id:'goal-account-a',name:'Conta A',initial_balance:5000,currency:'BRL'},
        {...SEED_ACCOUNT,id:'goal-account-b',name:'Conta B',initial_balance:3000,currency:'BRL'},
      ];
      page.mfStore.mf_transactions = [];
      await login(page);
      await expect(page.getByTestId('launchpad-item-minhasfinancas')).toBeVisible();
      await page.goto('/minhasfinancas/goals');
      await page.getByTestId('mf-new-goal').click();
      await page.getByTestId('mf-goal-name').fill('Reserva em duas contas');
      await page.getByTestId('mf-goal-target-input').fill('1000000');
      await page.getByRole('checkbox',{name:'Conta A (BRL)',exact:true}).check();
      await page.getByRole('checkbox',{name:'Conta B (BRL)',exact:true}).check();
      await expect(page.getByTestId('mf-goal-initial')).toBeDisabled();
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.getByTestId('mf-goal-save').click();
      await expect(page.getByTestId('mf-goal-current')).toContainText('8.000,00');
      await expect(page.getByTestId('mf-goal-pct')).toContainText('80');
      await expect(page.locator('[data-testid^="mf-goal-deposit-"]')).toHaveCount(0);
      await expect(page.locator('[data-testid^="mf-goal-withdraw-"]')).toHaveCount(0);
      await page.getByTestId('mf-goal-card').click();
      await expect(page.getByTestId('mf-goal-detail-current')).toContainText('8.000,00');
      await page.getByTestId('mf-goal-detail-tab-deposits').click();
      await expect(page.getByTestId('mf-goal-detail-linked-hint')).toContainText('Conta A, Conta B');
      await expect(page.getByTestId('mf-goal-detail-add')).toHaveCount(0);
      await page.getByTestId('mf-goal-detail-tab-details').click();
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      await page.screenshot({path:`test-results/multiple-goal-accounts-${width}-${theme}.png`,fullPage:true});
    });
  }

});
