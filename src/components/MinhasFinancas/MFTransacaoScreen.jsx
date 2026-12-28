import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Receipt, Eye, Trash2, Plus, Tag, X, Calculator, Target, ArrowLeftRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { confirmToast } from '../../lib/toast';
import { supabase, getSignedUrl } from '../../lib/supabase';
import { mfMutate, isOffline } from '../../lib/offline/mfOffline';
import { useMFProfileScope } from '../../hooks/mfProfileContext';
import {
  useMFSuggestionRows,
  useMFAccounts,
  useMFAccountBalances,
  useMFCategories,
  useMFTags,
  useCreateMFTransaction,
  useUpdateMFTransaction,
  useDeleteMFTransaction,
  useInstallmentDelete,
  useDeleteMFFixedSeries,
  useBulkMFTransactions,
  useCreateMFCategory,
  formatMoney,
  parseMoney,
  maskAmount,
  toISODate,
  addMonthsISO,
  addInvoiceCloseMonths,
  shiftRecurrenceDate,
  cardCycles,
  FIXED_SERIES_COUNT,
  fetchInstallmentSeries,
  fetchFixedSeries,
  installmentHeadId,
  isRecurrentTx,
  formatMonthLabel,
  invoiceCloseForDueMonth,
  useSaveMFTransactionLinked,
  useSaveMFTransactionWithGoal,
  useMFProfiles,
  useMFGoals,
  useMFGoalContributions,
  useAddMFGoalContribution,
  useUpdateMFGoalContribution,
  useDeleteMFGoalContribution,
} from '../../hooks/useMinhasFinancas';
import MFAccountSelect from './MFAccountSelect';
import MFCategoryAvatar from './MFCategoryAvatar';
import { mfNormalize, MF_CATEGORY_COLORS } from './MFCategoryIcons';
import MFSelect from './MFSelect';
import MFCategorySelect from './MFCategorySelect';
import MFCategoryFormModal from './MFCategoryFormModal';
import MFIntegrationPanel from './MFIntegrationPanel';
import MFTagPicker from './MFTagPicker';
import { useMFTxLink } from '../../hooks/useMFIntegrationOptions';
import MFRepeatModal from './MFRepeatModal';
import MFChoiceDialog from './MFChoiceDialog';
import MFCalculator from './MFCalculator';
import MFRecentAmounts from './MFRecentAmounts';
import MFTransferAccountFields from './MFTransferAccountFields';
import { generateUUID } from '../../lib/offline/db';

/** Atalho de navegação (mesmo evento usado pelo Resumo). */
const goTo = (tab) =>
  window.dispatchEvent(new CustomEvent('set-active-tab', { detail: { tab } }));

/** Sugestão de categoria/tipo por palavra-chave (autocomplete da Fase 3). */
const DEFAULT_MAPPINGS = [
  {
    keywords: ['uber', 'taxi', 'onibus', 'ônibus', 'metro', 'metrô', 'gasolina', 'combustivel', 'combustível'],
    category: 'Transporte',
    type: 'DESPESA',
  },
  {
    keywords: ['mercado', 'supermercado', 'ifood', 'restaurante', 'padaria', 'lanche'],
    category: 'Alimentação',
    type: 'DESPESA',
  },
  { keywords: ['aluguel', 'condominio', 'condomínio'], category: 'Moradia', type: 'DESPESA' },
  {
    keywords: ['luz', 'energia', 'agua', 'água', 'internet', 'telefone'],
    category: 'Serviços',
    type: 'DESPESA',
  },
  {
    keywords: ['academia', 'medico', 'médico', 'farmacia', 'farmácia', 'remedio', 'remédio'],
    category: 'Saúde',
    type: 'DESPESA',
  },
  {
    keywords: ['salario', 'salário', 'freelance', 'recebimento'],
    category: 'Receitas',
    type: 'RECEITA',
  },
];

const emptyForm = {
  type: 'DESPESA',
  description: '',
  amount: '',
  account_id: '',
  transfer_account_id: '',
  category_id: '',
  payment_date: toISODate(new Date()),
  due_date: '',
  effective_date: '',
  // Efetivada por padrão (igual ao app original): a caixa já sai como
  // PAGO; só as filhas futuras de série nascem PENDENTE. A EFETIVAÇÃO
  // AUTOMÁTICA (virar PAGO sozinho depois) é outra escolha, gravada em
  // `auto_settle` e desligada por padrão.
  status: 'PAGO',
  auto_settle: false,
  notes: '',
  installments: '1',
  recurrence: 'NONE',
  attachment_path: '',
  goal_id: '',
};

/** Grid de campos da tela (colunas responsivas). */
const screenGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
  gap: '1rem',
};

const TYPE_COLORS = {
  DESPESA: '#ef4444',
  RECEITA: '#10b981',
  TRANSFERENCIA: '#6366f1',
};

/**
 * Tela de criação/edição de lançamento (mf_transactions) — 2ª tela do
 * módulo (substitui o antigo modal). Tipos: receita/despesa com cores
 * próprias (verde/vermelho). Tags: só as selecionadas + seletor
 * expansível com todas e criação de tag nova.
 * Inclui: categoria 2 níveis, 3 datas, status, parcelamento, recorrência,
 * anexo e autocompletar de categoria por palavra-chave.
 */
export default function MFTransacaoScreen({
  tx = null,
  user,
  onClose,
  defaultAccountId = null,
  /** Tipo pré-selecionado na criação ('DESPESA' | 'RECEITA'). */
  defaultType = 'DESPESA',
  /**
   * Escopo do seletor de conta na criação: 'all' (tela global),
   * 'contas' (sem cartão) ou 'cartao' (só cartões — despesa no
   * cartão e estorno ficam restritos ao cartão).
   */
  accountScope = 'all',
  /**
   * 'estorno' = devolução da operadora: valor digitado positivo gravado
   * negativo, campo Fatura (ciclo do cartão), status fixo PAGO e sem
   * parcelas/recorrência (mesma tela "Novo estorno" do app original).
   */
  mode = 'normal',
  /**
   * Mês (YYYY-MM) da tela de onde a criação foi aberta: a fatura padrão
   * da despesa de cartão segue o mês visualizado (ex.: Extrato de
   * novembro → fatura de novembro), não o mês corrente.
   */
  invoiceMonthKey = null,
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { data: accounts = [] } = useMFAccounts(user);
  const { data: categories = [] } = useMFCategories(user);
  const { data: tags = [] } = useMFTags(user);
  // Histórico para o autocomplete da descrição (criação): já vem do cache
  // (o agendador usa a mesma query), sem custo extra ao abrir a tela.
  const { data: allTxs = [] } = useMFSuggestionRows(user);
  const createMutation = useCreateMFTransaction();
  const updateMutation = useUpdateMFTransaction();
  const deleteMutation = useDeleteMFTransaction();
  const saveLinkedMutation = useSaveMFTransactionLinked();
  const saveWithGoalMutation = useSaveMFTransactionWithGoal();
  const { data: profiles = [] } = useMFProfiles(user);
  const activeProfileId = useMFProfileScope();
  const { data: goals = [] } = useMFGoals(user);
  const {
    data: goalContributions = [],
    isSuccess: goalContributionsReady,
  } = useMFGoalContributions(user);
  const addGoalContribution = useAddMFGoalContribution();
  const updateGoalContribution = useUpdateMFGoalContribution();
  const deleteGoalContribution = useDeleteMFGoalContribution();
  // Vínculo existente (edição): pré-preenche o bloco de integração.
  const { data: existingLink = null } = useMFTxLink(user, tx?.id ?? null);
  const [integration, setIntegration] = useState({
    tripEnabled: false,
    tripId: '',
    investmentEnabled: false,
    investmentAccountId: '',
  });
  // Offline: a integração exige conexão (a RPC grava nas Viagens).
  const [offline, setOffline] = useState(() => isOffline());
  const deleteFixedMutation = useDeleteMFFixedSeries();
  const instDelete = useInstallmentDelete();
  const bulkMutation = useBulkMFTransactions();
  const createCategoryMutation = useCreateMFCategory();
  const [deleteChoice, setDeleteChoice] = useState(null);
  // Edição com escopo (série fixa/parcelada): diálogo pendente.
  const [editChoice, setEditChoice] = useState(null);
  // Criação inline de categoria/subcategoria a partir do seletor.
  const [catModal, setCatModal] = useState(null);

  const [form, setForm] = useState(emptyForm);
  const [tagIds, setTagIds] = useState([]);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [amountCalcOpen, setAmountCalcOpen] = useState(false);
  const calcAccount = useMemo(
    () => accounts.find((account) => account.id === form.account_id) ?? null,
    [accounts, form.account_id]
  );
  const { data: calcBalances = {} } = useMFAccountBalances(
    user,
    amountCalcOpen && calcAccount && calcAccount.account_type !== 'CARTAO'
      ? [calcAccount.id]
      : []
  );
  // Autocomplete da descrição (só na criação): lista aberta + destaque.
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestIndex, setSuggestIndex] = useState(0);
  const [pickedDescription, setPickedDescription] = useState(null);
  const [saving, setSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  // Repetição na criação: 'none' (lançamento único) | 'repeat'
  // (parcelar/repetir, finito) | 'fixed' (fixa mensal até excluir).
  const [repeatMode, setRepeatMode] = useState('none');
  const [repeatConfig, setRepeatConfig] = useState({
    initial: 1,
    count: 2,
    periodicity: 'MONTHLY',
    amountMode: 'parcela',
  });
  const [repeatOpen, setRepeatOpen] = useState(false);
  // Fatura escolhida no picker (despesa de cartão): '' = segue a data.
  const [invoiceChoice, setInvoiceChoice] = useState('');
  // Aviso de fatura fechada (app original): aceite pontual desta tela.
  const [closedWarn, setClosedWarn] = useState(false);
  const warnAccepted = useRef(false);
  // Série que repete mês com mesmo nome: confirma antes de duplicar.
  const [dupeWarn, setDupeWarn] = useState(null);
  const dupeAccepted = useRef(false);
  // Escopo escolhido no diálogo de edição ('one' | 'from' | 'all').
  const editAccepted = useRef(false);
  const editScopeMode = useRef(null);
  // Ids criados aqui nesta abertura (ponte até o refetch trazê-los)
  const createdCategoryIds = useRef(new Set());
  // Id da operação de gravação: gerado antes da primeira tentativa e
  // reaproveitado nos retries. O servidor reconhece a repetição e devolve
  // o resultado existente — a resposta perdida não vira receita duplicada.
  const operationIdRef = useRef(null);
  const operationChildIdsRef = useRef([]);

  const isEdit = !!tx;
  const isTransfer = form.type === 'TRANSFERENCIA';
  const invoiceTransfer = isTransfer && Boolean(tx?.invoice_close);
  const transferAccounts = accounts.filter(account => !account.archived_at || account.id === tx?.account_id || account.id === tx?.transfer_account_id);
  const isEstorno = mode === 'estorno' && !isEdit;

  useEffect(() => {
    setTagsOpen(false);
    setCategoryTouched(false);
    setSuggestOpen(false);
    setSuggestIndex(0);
    setPickedDescription(null);
    setRepeatMode('none');
    setRepeatConfig({ initial: 1, count: 2, periodicity: 'MONTHLY', amountMode: 'parcela' });
    setRepeatOpen(false);
    setInvoiceChoice(tx?.invoice_close ?? '');
    setClosedWarn(false);
    warnAccepted.current = false;
    setDupeWarn(null);
    dupeAccepted.current = false;
    setEditChoice(null);
    editAccepted.current = false;
    editScopeMode.current = null;
    setIntegration({
      tripEnabled: false,
      tripId: '',
      investmentEnabled: false,
      investmentAccountId: '',
    });
    if (tx) {
      setForm({
        type: tx.type ?? 'DESPESA',
        description: tx.description ?? '',
        amount: tx.amount != null ? (Math.abs(Number(tx.amount)) || 0).toFixed(2).replace('.', ',') : '',
        account_id: tx.account_id ?? '',
        transfer_account_id: tx.transfer_account_id ?? '',
        category_id: tx.category_id ?? '',
        payment_date: tx.payment_date ?? toISODate(new Date()),
        due_date: tx.due_date ?? '',
        effective_date: tx.effective_date ?? '',
        status: tx.status ?? 'PENDENTE',
        auto_settle: tx.auto_settle ?? false,
        notes: tx.notes ?? '',
        installments: '1',
        recurrence: 'NONE',
        attachment_path: tx.attachment_path ?? '',
        goal_id: '',
      });
      // tags vinculadas (carregadas pela tela e passadas via tx.tagIds)
      setTagIds(Array.isArray(tx.tagIds) ? tx.tagIds : []);
    } else {
      setForm({
        ...emptyForm,
        type: defaultType,
        payment_date: toISODate(new Date()),
        account_id: defaultAccountId || '',
        status: mode === 'estorno' ? 'PAGO' : emptyForm.status,
      });
      setTagIds([]);
    }
  }, [tx, defaultAccountId, defaultType, mode]);

  // Edição: os vínculos já existentes abrem o bloco ligado no destino certo.
  // Depende só dos ids para não sobrescrever o usuário desmarcando.
  const linkTripId = existingLink?.trip_id ?? null;
  const linkInvestmentId = existingLink?.investment_account_id ?? null;
  useEffect(() => {
    if (!isEdit) return;
    if (!linkTripId && !linkInvestmentId) return;
    setIntegration({
      tripEnabled: Boolean(linkTripId),
      tripId: linkTripId ?? '',
      investmentEnabled: Boolean(linkInvestmentId),
      investmentAccountId: linkInvestmentId ?? '',
    });
  }, [isEdit, linkTripId, linkInvestmentId]);

  // Online/offline: o bloco de integração depende de conexão.
  useEffect(() => {
    const sync = () => setOffline(isOffline());
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  // Avisa o container (MinhasFinancas) que a 2ª tela está aberta — o FAB
  // "+" global some enquanto isso (e volta ao fechar).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('mf-tx-screen', { detail: { open: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent('mf-tx-screen', { detail: { open: false } }));
    };
  }, []);

  // Estorno: pré-seleciona a categoria "Estornos" (Cartões de crédito ›
  // Estornos) quando existir — default do app original.
  useEffect(() => {
    if (!isEstorno || tx) return;
    setForm((prev) => {
      if (prev.category_id) return prev;
      const found = categories.find(
        (cat) =>
          !cat.is_archived &&
          (cat.type === 'DESPESA' || cat.type === 'AMBAS') &&
          /^estorno/i.test(String(cat.name || '').trim())
      );
      return found ? { ...prev, category_id: found.id } : prev;
    });
  }, [isEstorno, tx, categories]);

  // Contas do escopo: 'contas' esconde cartões, 'cartao' só cartões.
  const scopedAccounts = useMemo(() => {
    if (accountScope === 'cartao') return accounts.filter((account) => account.account_type === 'CARTAO');
    if (accountScope === 'contas') return accounts.filter((account) => account.account_type !== 'CARTAO');
    return accounts;
  }, [accounts, accountScope]);

  // Conta padrão na criação: respeita o escopo (um cartão só já vem
  // selecionado no "Despesa cartão") e mantém a conta pré-preenchida
  // quando os dados ainda não carregaram.
  useEffect(() => {
    if (tx || scopedAccounts.length === 0) return;
    setForm((prev) => {
      if (prev.account_id && scopedAccounts.some((account) => account.id === prev.account_id)) {
        return prev;
      }
      const firstActive = scopedAccounts.find((account) => !account.archived_at);
      return firstActive ? { ...prev, account_id: firstActive.id } : prev;
    });
  }, [tx, scopedAccounts]);

  const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));

  // Contas visíveis no seletor (ativas do escopo + a conta arquivada do
  // lançamento em edição)
  const visibleAccounts = useMemo(
    () =>
      scopedAccounts.filter(
        (account) => !account.archived_at || account.id === form.account_id
      ),
    [scopedAccounts, form.account_id]
  );

  // Categorias válidas para o tipo (2 níveis, sem arquivadas)
  const visibleCategories = useMemo(() => {
    const byType = categories.filter(
      (cat) => !cat.is_archived && (cat.type === form.type || cat.type === 'AMBAS')
    );
    const parents = byType.filter((cat) => !cat.parent_id);
    const ordered = [];
    parents.forEach((parent) => {
      ordered.push(parent);
      byType
        .filter((cat) => cat.parent_id === parent.id)
        .forEach((child) => ordered.push(child));
    });
    // órfãs (pai arquivado/inexistente)
    byType
      .filter((cat) => cat.parent_id && !parents.some((p) => p.id === cat.parent_id))
      .forEach((cat) => ordered.push(cat));
    return ordered;
  }, [categories, form.type]);

  // Troca de tipo limpa categoria incompatível (exceto as recém-criadas
  // aqui, que podem ainda não ter voltado no refetch)
  useEffect(() => {
    if (
      form.category_id &&
      !createdCategoryIds.current.has(form.category_id) &&
      !visibleCategories.some((cat) => cat.id === form.category_id)
    ) {
      setForm((prev) => ({ ...prev, category_id: '' }));
    }
  }, [visibleCategories, form.category_id]);

  // Estorno: cartão escolhido + ciclos de fatura (mesma régua do
  // buildCardInvoices) para o campo "Fatura".
  const invoiceCard = useMemo(
    () =>
      isEstorno && form.account_id
        ? accounts.find(
            (row) => row.id === form.account_id && row.account_type === 'CARTAO'
          )
        : null,
    [isEstorno, form.account_id, accounts]
  );
  const invoiceCycles = useMemo(
    () =>
      invoiceCard
        ? cardCycles(invoiceCard, form.payment_date || toISODate(new Date()), 6)
        : [],
    [invoiceCard, form.payment_date]
  );
  /** Ciclo que contém a data de lançamento (menor fechamento ≥ data). */
  const invoiceClose = useMemo(() => {
    if (invoiceCycles.length === 0) return '';
    const day = form.payment_date || toISODate(new Date());
    const containing = invoiceCycles
      .filter((cycle) => cycle.closeISO >= day)
      .slice(-1)[0];
    return containing?.closeISO ?? invoiceCycles[invoiceCycles.length - 1].closeISO;
  }, [invoiceCycles, form.payment_date]);

  // Rótulo do picker de fatura no padrão do app original ("Outubro, 2026"):
  // só mês + ano do vencimento — mais fácil de ler que período/vencimento.
  const invoiceMonthYear = (iso) => {
    if (!iso) return '—';
    const [y, m] = iso.split('-').map(Number);
    try {
      const month = new Intl.DateTimeFormat(i18n.language, { month: 'long' }).format(
        new Date(y, m - 1, 1)
      );
      return `${month.charAt(0).toUpperCase() + month.slice(1)}, ${y}`;
    } catch {
      return `${String(m).padStart(2, '0')}/${y}`;
    }
  };

  // Despesa de cartão (app original não tem status: entra sempre paga e
  // consome o limite na hora).
  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === form.account_id) ?? null,
    [accounts, form.account_id]
  );
  const isCardExpense =
    form.type === 'DESPESA' && selectedAccount?.account_type === 'CARTAO' && !isEstorno;
  // Repetição na edição: só some se o lançamento já for recorrente
  // (fixa, com recorrência ou parte de parcelado).
  const alreadyRecurrent = isEdit && isRecurrentTx(tx);
  // Converter um avulso em série nesta edição (mesma regra do salvamento).
  const converting = isEdit && repeatMode !== 'none' && !alreadyRecurrent;

  // --- Aporte em objetivo a partir de uma receita -----------------------
  // Só receita avulsa, em conta que não é cartão. Objetivo com conta
  // vinculada tem progresso automático pelo saldo e não recebe aporte
  // manual; a lista mostra apenas objetivos sem vínculo.
  const existingGoalContribution = useMemo(
    () =>
      isEdit && tx?.id
        ? goalContributions.find((item) => item.transaction_id === tx.id) ?? null
        : null,
    [isEdit, tx?.id, goalContributions]
  );
  const goalLinkBase =
    form.type === 'RECEITA' &&
    !isEstorno &&
    !isCardExpense &&
    !!selectedAccount &&
    selectedAccount.account_type !== 'CARTAO';
  const goalLinkSeries = repeatMode !== 'none' || alreadyRecurrent;
  const goalLinkVisible = goalLinkBase && !goalLinkSeries;
  const goalOptions = goals
    .filter(
      (goal) =>
        !goal.account_id &&
        (goal.status === 'ACTIVE' ||
          goal.id === form.goal_id ||
          goal.id === existingGoalContribution?.goal_id)
    )
    .map((goal) => ({
      value: goal.id,
      label: goal.name,
      color: goal.color,
    }));
  const wishGoal =
    goalLinkVisible &&
    Boolean(form.goal_id) &&
    goalOptions.some((option) => option.value === form.goal_id);

  useEffect(() => {
    if (!goalLinkBase && form.goal_id) {
      setForm((prev) => ({ ...prev, goal_id: '' }));
    }
  }, [goalLinkBase, form.goal_id]);

  // Edição: o vínculo existente abre selecionado, mesmo que a receita
  // esteja PENDENTE (o aporte acompanha o lançamento).
  useEffect(() => {
    if (!isEdit || !existingGoalContribution) return;
    setForm((prev) =>
      prev.goal_id === existingGoalContribution.goal_id
        ? prev
        : { ...prev, goal_id: existingGoalContribution.goal_id }
    );
  }, [isEdit, existingGoalContribution]);

  // --- Integração com a viagem e o investimento (Fatias 1 e 2) ----------
  // O bloco só integra lançamento PAGO, com conexão. Recorrente (série fixa
  // ou lançamento já recorrente) fica desabilitado nos dois destinos.
  const hasLink = Boolean(
    existingLink?.trip_id || existingLink?.investment_account_id
  );
  const linkStatus = isCardExpense ? 'PAGO' : form.status;
  const integrationBaseReason = isEstorno
    ? 'estorno'
    : offline
      ? hasLink
        ? 'offline_linked'
        : 'offline'
      : form.type === 'TRANSFERENCIA'
        ? 'transfer'
        : !selectedAccount
          ? 'account'
          : linkStatus !== 'PAGO'
            ? 'pending'
            : null;
  const integrationRecurringReason =
    repeatMode === 'fixed' ||
    (repeatMode === 'repeat' && repeatConfig.periodicity !== 'MONTHLY') ||
    alreadyRecurrent
      ? 'recurring'
      : null;
  // Viagem: só DESPESA. Investimento: receita ou despesa, mas nunca cartão.
  const tripDisabledReason =
    integrationBaseReason ||
    integrationRecurringReason ||
    (form.type === 'RECEITA' ? 'income' : null) ||
    null;
  const investmentDisabledReason =
    integrationBaseReason ||
    integrationRecurringReason ||
    (selectedAccount?.account_type === 'CARTAO' ? 'card' : null) ||
    null;
  const wantsTrip =
    !tripDisabledReason &&
    Boolean(integration.tripEnabled) &&
    Boolean(integration.tripId);
  const wantsInvestment =
    !investmentDisabledReason &&
    Boolean(integration.investmentEnabled) &&
    Boolean(integration.investmentAccountId);
  // Série já vinculada (edição de parcelado/fixa): o bloco fica travado,
  // mas o espelho continua acompanhando o valor (não desvincula sozinho).
  const preserveLink = Boolean(integrationRecurringReason) && hasLink && alreadyRecurrent;
  // Offline: não mexe no vínculo (a RPC exige conexão); o lançamento salva
  // normalmente e os espelhos ficam como estão.
  const linkTargetTripId = offline
    ? null
    : wantsTrip
      ? integration.tripId
      : preserveLink
        ? existingLink?.trip_id ?? null
        : null;
  const linkTargetInvestmentId = offline
    ? null
    : wantsInvestment
      ? integration.investmentAccountId
      : preserveLink
        ? existingLink?.investment_account_id ?? null
        : null;
  const linkedEdit =
    !offline && isEdit && (hasLink || Boolean(linkTargetTripId) || Boolean(linkTargetInvestmentId));
  const linkedCreate =
    !offline && !isEdit && Boolean(linkTargetTripId || linkTargetInvestmentId);
  const linkActive = Boolean(linkTargetTripId || linkTargetInvestmentId);

  // Prévia do espelho: parcelado = UM gasto com o valor total.
  const integrationCount = !isEdit || converting
    ? repeatMode === 'fixed'
      ? FIXED_SERIES_COUNT
      : repeatMode === 'repeat'
        ? Math.max(1, Number(repeatConfig.count) || 1)
        : 1
    : tx?.is_fixed
      ? FIXED_SERIES_COUNT
      : Number(tx?.installments_total) > 1
        ? Number(tx.installments_total)
        : 1;
  const integrationEach = (() => {
    const raw = parseMoney(form.amount);
    return repeatMode === 'repeat' &&
      repeatConfig.amountMode === 'total' &&
      repeatConfig.count > 0
      ? Math.round((raw / repeatConfig.count) * 100) / 100
      : raw;
  })();
  const integrationTotal =
    Math.round(integrationEach * integrationCount * 100) / 100;
  // `paid_by` do gasto na viagem = nome do perfil (texto livre).
  // Sem perfil ativo ("Todos os perfis"), usa o perfil da conta do
  // lançamento e, por fim, o primeiro perfil — o prefixo do e-mail só
  // como último recurso, porque vira um nome feio na viagem.
  const paidByName = useMemo(() => {
    const active = (profiles ?? []).find((row) => row.id === activeProfileId);
    const fromAccount = (profiles ?? []).find(
      (row) => row.id === selectedAccount?.profile_id
    );
    return (
      active?.name ||
      fromAccount?.name ||
      profiles?.[0]?.name ||
      user?.user_metadata?.full_name ||
      user?.user_metadata?.name ||
      user?.email?.split('@')[0] ||
      ''
    );
  }, [profiles, activeProfileId, selectedAccount, user]);

  // Fatura da despesa de cartão (~2 anos: treze meses para trás + doze
  // para frente, "Mês · Vence dd/mm/aa"). O membro da fatura é a ESCOLHA
  // no picker (`invoice_close`); a data é só rótulo exibido. Default =
  // fatura do mês visualizado (`invoiceMonthKey`), senão a do mês do
  // lançamento: em outubro, 05/10 e 12/10 caem em "Outubro" salvo
  // escolha explícita.
  const expenseCycles = useMemo(() => {
    if (!isCardExpense || !selectedAccount) return [];
    return cardCycles(selectedAccount, toISODate(new Date()), 13, 12)
      .slice()
      .sort((a, b) => a.closeISO.localeCompare(b.closeISO));
  }, [isCardExpense, selectedAccount]);
  /** Default: fatura que vence no mês do lançamento (mês calendário). */
  const naturalExpenseClose = useMemo(() => {
    if (!isCardExpense || !selectedAccount) return '';
    const day = form.payment_date || toISODate(new Date());
    return invoiceCloseForDueMonth(selectedAccount, day.slice(0, 7));
  }, [isCardExpense, selectedAccount, form.payment_date]);
  /**
   * Default contextual: fatura que vence no mês visualizado de onde a
   * criação foi aberta (só vale se existir nas opções do picker).
   */
  const viewExpenseClose = useMemo(() => {
    if (!isCardExpense || !selectedAccount || !invoiceMonthKey) return '';
    const closeISO = invoiceCloseForDueMonth(selectedAccount, invoiceMonthKey);
    return expenseCycles.some((cycle) => cycle.closeISO === closeISO) ? closeISO : '';
  }, [isCardExpense, selectedAccount, invoiceMonthKey, expenseCycles]);
  const expenseInvoiceClose = invoiceChoice || viewExpenseClose || naturalExpenseClose;
  /** "setembro/2026" para o aviso de fatura fechada (texto do original).
      Mês do vencimento, como no picker. */
  const closedWarnMonth = useMemo(() => {
    const dueISO = expenseCycles.find((cycle) => cycle.closeISO === expenseInvoiceClose)?.dueISO;
    const iso = dueISO || expenseInvoiceClose;
    if (!iso) return '';
    const label = formatMonthLabel(iso.slice(0, 7), i18n.language);
    return label.charAt(0).toLowerCase() + label.slice(1).replace(' de ', '/').replace(' ', '/');
  }, [expenseInvoiceClose, expenseCycles, i18n.language]);

  // Despesa de cartão entra sempre paga (sem status, como no original).
  useEffect(() => {
    if (isCardExpense) {
      setForm((prev) => (prev.status === 'PAGO' ? prev : { ...prev, status: 'PAGO' }));
    }
  }, [isCardExpense]);

  /**
   * Escolher uma fatura NÃO move a data: a data é só rótulo exibido
   * ("12/10/2026 - segunda" dentro da fatura de novembro, se escolhida).
   * O membro da fatura é a escolha (`invoice_close`).
   */
  const pickInvoice = (closeISO) => {
    setInvoiceChoice(closeISO);
  };

  /**
   * Fatura do estorno no cartão: a escolha no picker manda (regra de
   * tudo que é cartão — a fatura, nunca a data); a fatura do ciclo que
   * contém a data só entra como default enquanto não houver escolha.
   */
  const estornoInvoiceClose = invoiceChoice || invoiceClose;

  const handleDescriptionChange = (event) => {
    const value = event.target.value;
    setForm((prev) => {
      const next = { ...prev, description: value };
      if (categoryTouched || prev.category_id) return next;
      const lower = value.toLowerCase();
      const match = DEFAULT_MAPPINGS.find((mapping) =>
        mapping.keywords.some((kw) => lower.includes(kw))
      );
      if (!match) return next;
      const suggested = categories.find(
        (cat) =>
          cat.name.toLowerCase() === match.category.toLowerCase() &&
          !cat.is_archived &&
          (cat.type === prev.type || cat.type === 'AMBAS')
      );
      if (suggested) {
        next.category_id = suggested.id;
      }
      return next;
    });
  };

  // Autocomplete da descrição (só na criação, como no app original):
  // descrições distintas já usadas no mesmo tipo, mais recentes antes.
  // Escolher preenche descrição + categoria — o valor nunca é copiado.
  const historySuggestions = useMemo(() => {
    if (isEdit) return [];
    const term = mfNormalize(form.description.trim());
    if (term.length < 2) return [];
    const seen = new Map();
    const ordered = [...(allTxs ?? [])].sort((a, b) =>
      String(b.payment_date || '').localeCompare(String(a.payment_date || ''))
    );
    for (const row of ordered) {
      if (seen.size >= 6) break;
      if (row.type !== form.type) continue;
      const name = String(row.description ?? '').trim();
      if (!name) continue;
      const key = mfNormalize(name); // ignora acentos/caixa na busca
      if (key === term || !key.includes(term) || seen.has(key)) continue;
      seen.set(key, row);
    }
    return [...seen.values()];
  }, [allTxs, form.description, form.type, isEdit]);

  const activeSuggest = Math.min(suggestIndex, Math.max(historySuggestions.length - 1, 0));

  const pickSuggestion = async (row) => {
    if (!row) return;
    setForm((prev) => {
      const next = { ...prev, description: String(row.description ?? '').trim() };
      if (
        row.category_id &&
        visibleCategories.some((cat) => cat.id === row.category_id)
      ) {
        next.category_id = row.category_id;
      }
      return next;
    });
    setPickedDescription({ name: String(row.description ?? ''), type: row.type });
    setCategoryTouched(true);
    setSuggestOpen(false);
    // Tags do lançamento original (como no app original) — o valor
    // continua intacto. O select traz as duas colunas: o filtro
    // client-side cobre mocks/offline, mas em produção só vem o que
    // foi selecionado (sem transaction_id o filtro zerava as tags).
    if (!row.id) return;
    try {
      const { data } = await supabase
        .from('mf_transaction_tags')
        .select('tag_id,transaction_id')
        .eq('transaction_id', row.id);
      const ids = (data ?? [])
        .filter((link) => link.transaction_id === row.id)
        .map((link) => link.tag_id)
        .filter((id) => id && tags.some((tag) => tag.id === id));
      setTagIds(ids);
    } catch {
      /* sem tags: mantém as atuais */
    }
  };

  const handleToggleTag = (tagId) => {
    setTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    );
  };

  /** Cria a categoria digitada na busca do seletor e já a seleciona. */
  const handleCreateCategory = async (name) => {
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return;
    const needle = mfNormalize(trimmed);
    const dupe = categories.some(
      (cat) =>
        !cat.is_archived &&
        (cat.type === form.type || cat.type === 'AMBAS') &&
        (cat.parent_id ?? null) === null &&
        mfNormalize(cat.name) === needle
    );
    if (dupe) {
      toast.error(t('minhasfinancas.cfg_duplicate_category'));
      return;
    }
    try {
      const created = await createCategoryMutation.mutateAsync({
        user_id: user.id,
        name: trimmed,
        type: form.type,
        parent_id: null,
        color: MF_CATEGORY_COLORS[0],
        icon: '🏷️',
      });
      setCategoryTouched(true);
      // .single() devolve objeto; mocks de teste podem devolver array
      const createdRow = Array.isArray(created) ? created[0] : created;
      if (createdRow?.id) {
        createdCategoryIds.current.add(createdRow.id);
        setForm((prev) => ({ ...prev, category_id: createdRow.id }));
        // Otimista: entra na lista na hora (senão o efeito de validação
        // limpa a seleção antes do refetch trazer a nova categoria)
        queryClient.setQueryData(['mf-categories', user?.id], (old) =>
          Array.isArray(old) && !old.some((cat) => cat.id === createdRow.id)
            ? [...old, createdRow]
            : old
        );
      }
    } catch {
      toast.error(t('minhasfinancas.save_error'));
    }
  };

  /** Cria a categoria/subcategoria do modal aberto pelo seletor. */
  const handleCategoryModalSave = async (payload) => {
    const trimmed = String(payload?.name ?? '').trim();
    if (!trimmed) {
      toast.error(t('minhasfinancas.cfg_name_required'));
      return;
    }
    const parentId = payload?.parent_id ?? null;
    const type = payload?.type ?? form.type;
    const needle = mfNormalize(trimmed);
    const dupe = categories.some(
      (cat) =>
        !cat.is_archived &&
        (cat.parent_id ?? null) === parentId &&
        (cat.type === type || cat.type === 'AMBAS' || type === 'AMBAS') &&
        mfNormalize(cat.name) === needle
    );
    if (dupe) {
      toast.error(t('minhasfinancas.cfg_duplicate_category'));
      return;
    }
    try {
      const created = await createCategoryMutation.mutateAsync({
        user_id: user.id,
        name: trimmed,
        type,
        parent_id: parentId,
        color: payload?.color || MF_CATEGORY_COLORS[0],
        icon: payload?.icon ?? '🏷️',
      });
      const createdRow = Array.isArray(created) ? created[0] : created;
      if (createdRow?.id) {
        createdCategoryIds.current.add(createdRow.id);
        setForm((prev) => ({ ...prev, category_id: createdRow.id }));
        queryClient.setQueryData(['mf-categories', user?.id], (old) =>
          Array.isArray(old) && !old.some((cat) => cat.id === createdRow.id)
            ? [...old, createdRow]
            : old
        );
      }
      setCategoryTouched(true);
      setCatModal(null);
    } catch {
      toast.error(t('minhasfinancas.save_error'));
    }
  };

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const ext = file.name.split('.').pop();
      const path = `${user.id}/${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from('mf-attachments').upload(path, file);
      if (error) throw error;
      setForm((prev) => ({ ...prev, attachment_path: path }));
    } catch {
      toast.error(t('minhasfinancas.tx_upload_error'));
    } finally {
      setIsUploading(false);
      event.target.value = '';
    }
  };

  const handleViewAttachment = async () => {
    const url = await getSignedUrl('mf-attachments', form.attachment_path);
    if (url) window.open(url, '_blank');
  };

  const linkTags = async (transactionIds) => {
    if (transactionIds.length === 0) return;
    if (isEdit) {
      // Vínculos da transação: apaga todos e recria (offline: Dexie + fila).
      await mfMutate({
        table: 'mf_transaction_tags',
        action: 'deleteLinks',
        ids: [tx.id],
        run: async () => {
          const { error } = await supabase
            .from('mf_transaction_tags')
            .delete()
            .eq('transaction_id', tx.id);
          if (error) throw error;
          return [tx.id];
        },
      });
    }
    if (tagIds.length === 0) return;
    const rows = transactionIds.flatMap((transactionId) =>
      tagIds.map((tagId) => ({ transaction_id: transactionId, tag_id: tagId, user_id: user.id }))
    );
    await mfMutate({
      table: 'mf_transaction_tags',
      action: 'insert',
      payload: rows,
      run: async () => {
        const { error } = await supabase.from('mf_transaction_tags').insert(rows);
        if (error) throw error;
        return rows;
      },
    });
  };

  /** Excluir o lançamento em edição (com confirmação; vínculos de tag caem juntos). */
  const singleDelete = () => {
    confirmToast(
      t('minhasfinancas.tx_delete_confirm', { name: form.description || tx.description }),
      async () => {
        try {
          await deleteMutation.mutateAsync(tx.id);
          toast.success(t('minhasfinancas.tx_deleted'));
          onClose();
        } catch {
          toast.error(t('minhasfinancas.save_error'));
        }
      },
      { danger: true, confirmText: t('minhasfinancas.delete') }
    );
  };

  const handleDelete = async () => {
    if (!tx?.id) return;
    // Série fixa: escopo (este mês / daqui em diante / tudo).
    if (tx.is_fixed) {
      setDeleteChoice({ kind: 'fixed' });
      return;
    }
    // Série parcelada: escopo (só esta / esta e próximas / todas).
    if (installmentHeadId(tx)) {
      try {
        const series = await fetchInstallmentSeries(tx);
        if (series.length > 1) {
          setDeleteChoice({ kind: 'inst' });
          return;
        }
      } catch {
        toast.error(t('minhasfinancas.save_error'));
        return;
      }
    }
    singleDelete();
  };

  /** Executa a exclusão com escopo escolhida no diálogo (fecha a tela se o aberto saiu). */
  const runScopedDelete = async ({ kind, key, renumber }) => {
    setDeleteChoice(null);
    try {
      if (kind === 'fixed') {
        await deleteFixedMutation.mutateAsync({ tx, mode: key });
      } else {
        const { deletedIds } = await instDelete({ tx, scope: key, renumber });
        if (!deletedIds.includes(tx.id)) return;
      }
      toast.success(t('minhasfinancas.tx_deleted'));
      onClose();
    } catch {
      toast.error(t('minhasfinancas.save_error'));
    }
  };

  /**
   * Mantém o aporte do objetivo espelhando o lançamento: cria, atualiza ou
   * remove a contribuição vinculada. Só roda quando a lista já carregou,
   * para não apagar um vínculo existente durante o loading.
   */
  const syncGoalContribution = async (txId, amount, date) => {
    if (!goalContributionsReady || !txId) return;
    if (wishGoal) {
      const payload = {
        user_id: user.id,
        goal_id: form.goal_id,
        transaction_id: txId,
        kind: 'DEPOSIT',
        amount: Math.abs(Number(amount) || 0),
        contribution_date: date,
        notes: null,
      };
      if (existingGoalContribution) {
        await updateGoalContribution.mutateAsync({
          id: existingGoalContribution.id,
          ...payload,
        });
      } else {
        await addGoalContribution.mutateAsync(payload);
      }
      return;
    }
    if (existingGoalContribution) {
      await deleteGoalContribution.mutateAsync(existingGoalContribution.id);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!form.description.trim()) {
      toast.error(t('minhasfinancas.tx_desc_required'));
      return;
    }
    const amount = parseMoney(form.amount);
    if (!(amount > 0)) {
      toast.error(t('minhasfinancas.tx_amount_required'));
      return;
    }
    if (!form.account_id) {
      toast.error(t('minhasfinancas.tx_account_required'));
      return;
    }
    if (!form.payment_date) {
      toast.error(t('minhasfinancas.tx_date_required'));
      return;
    }

    if (isTransfer) {
      const from = transferAccounts.find(account => account.id === form.account_id);
      const to = transferAccounts.find(account => account.id === form.transfer_account_id);
      if (!from || !to || from.id === to.id || (invoiceTransfer && to.id !== tx.transfer_account_id) ||
          (to.account_type === 'CARTAO' && !invoiceTransfer) ||
          (from.account_type === 'CARTAO' && from.id !== tx?.account_id)) {
        toast.error(t('minhasfinancas.transfer_invalid_accounts'));
        return;
      }
      if ((from.currency || 'BRL') !== (to.currency || 'BRL')) {
        toast.error(t('minhasfinancas.transfer_currency_mismatch'));
        return;
      }
    }

    // O ciclo fecha na própria data de fechamento, independentemente
    // do mês de vencimento ou de ser a fatura selecionada por padrão.
    if (
      isCardExpense &&
      expenseInvoiceClose &&
      expenseInvoiceClose <= toISODate(new Date()) &&
      !warnAccepted.current &&
      localStorage.getItem('mf_closed_invoice_warn_off') !== '1'
    ) {
      setClosedWarn(true);
      return;
    }

    // preserva sinal de estornos/reembolsos já lançados com valor negativo;
    // no modo estorno o valor digitado é positivo (devolução da operadora)
    // e é gravado negativo — é ele que reduz a fatura.
    const sign = isEdit
      ? Number(tx.amount) < 0
        ? -1
        : 1
      : isEstorno
        ? -1
        : 1;
    // Na edição, repetir só converte quem ainda não é recorrente.
    // (`converting` vem do render — usado também pela prévia da integração.)
    // Parcelado "Valor total": o digitado é dividido entre as parcelas;
    // "Valor parcela" (padrão): cada parcela tem o valor digitado.
    const each =
      repeatMode === 'repeat' &&
      repeatConfig.amountMode === 'total' &&
      repeatConfig.count > 0 &&
      (!isEdit || converting)
        ? Math.round((amount / repeatConfig.count) * 100) / 100
        : amount;
    const base = {
      user_id: user.id,
      account_id: form.account_id,
      type: isEstorno ? 'DESPESA' : form.type,
      ...(isTransfer ? { transfer_account_id: form.transfer_account_id } : {}),
      description: form.description.trim(),
      amount: each * sign,
      payment_date: form.payment_date,
      // Despesa de cartão: só data de lançamento + fatura (sem vencimento).
      due_date: isCardExpense ? null : form.due_date || null,
      effective_date:
        form.effective_date || (form.status === 'PAGO' ? form.payment_date : null),
      status: isCardExpense || isEstorno ? 'PAGO' : form.status,
      // Efetivação automática: escolha na criação, DEFAULT FALSE — com
      // false o lançamento nunca vira PAGO sozinho (só efetivação
      // manual); despesa de cartão e estorno nascem PAGO sempre, então
      // a opção não se aplica e vai gravada como false.
      auto_settle: isCardExpense || isEstorno ? false : Boolean(form.auto_settle),
      category_id: form.category_id || null,
      notes: form.notes.trim() || null,
      attachment_path: form.attachment_path || null,
      // Despesa de cartão e estorno: fatura escolhida no picker (sempre
      // gravada — a fatura independe da data, como no app original). O
      // banco exige invoice_close em toda DESPESA de cartão, inclusive
      // estorno (DESPESA negativa que reduz a fatura).
      ...(isCardExpense
        ? { invoice_close: expenseInvoiceClose || null }
        : isEstorno && selectedAccount?.account_type === 'CARTAO'
        ? { invoice_close: estornoInvoiceClose || null }
        : {}),
    };

    // Série que repete mês com mesmo nome (fixa/parcelada/repetida):
    // confirma antes de duplicar (ex.: fixa criada sobre mês importado).
    const createsSeries =
      (!isEdit && (repeatMode === 'fixed' || repeatMode === 'repeat')) || converting;
    if (createsSeries && !dupeAccepted.current) {
      const plannedDates =
        repeatMode === 'fixed'
          ? Array.from({ length: FIXED_SERIES_COUNT }, (_, i) => addMonthsISO(base.payment_date, i))
          : repeatMode === 'repeat' && repeatConfig.periodicity === 'MONTHLY'
            ? Array.from({ length: repeatConfig.count }, (_, i) => addMonthsISO(base.payment_date, i))
            : repeatMode === 'repeat'
              ? Array.from({ length: repeatConfig.count }, (_, i) =>
                  shiftRecurrenceDate(base.payment_date, repeatConfig.periodicity, i)
                )
              : [];
      if (plannedDates.length > 0) {
        try {
          // Despesa de cartão: o mês que interessa é o da FATURA
          // (invoice_close), não o da data — a mesma compra em 10/10 pode
          // estar na fatura de novembro, e o aviso tem que citar novembro.
          const useInvoice = Boolean(isCardExpense && base.invoice_close && selectedAccount);
          const monthlySteps =
            repeatMode === 'fixed' ||
            (repeatMode === 'repeat' && repeatConfig.periodicity === 'MONTHLY');
          const monthOf = (iso, index) => {
            if (!useInvoice) return iso.slice(0, 7);
            const close = monthlySteps
              ? addInvoiceCloseMonths(selectedAccount, base.invoice_close, index)
              : invoiceCloseForDueMonth(selectedAccount, iso.slice(0, 7));
            return close.slice(0, 7);
          };
          const plannedMonths = new Set(plannedDates.map(monthOf));
          const sortedMonths = [...plannedMonths].sort();
          const from = `${sortedMonths[0]}-01`;
          const to = `${sortedMonths[sortedMonths.length - 1]}-31`;
          const monthCol = useInvoice ? 'invoice_close' : 'payment_date';
          const { data, error } = await supabase
            .from('mf_transactions')
            .select(`id,description,status,${monthCol}`)
            .eq('account_id', form.account_id)
            .eq('type', isEstorno ? 'DESPESA' : form.type)
            .gte(monthCol, from)
            .lte(monthCol, to);
          if (!error) {
            const want = base.description.trim().toLowerCase();
            const hitMonths = [...new Set(
              (data ?? [])
                .filter(
                  (row) =>
                    row.id !== tx?.id &&
                    row.status !== 'CANCELADO' &&
                    String(row.description ?? '').trim().toLowerCase() === want &&
                    plannedMonths.has(String(row[monthCol] ?? '').slice(0, 7))
                )
                .map((row) => String(row[monthCol]).slice(0, 7))
            )].sort();
            if (hitMonths.length > 0) {
              setDupeWarn({ months: hitMonths });
              return;
            }
          }
        } catch {
          /* offline: segue sem checar */
        }
      }
    }

    // Série fixa/parcelada em edição: pergunta o escopo (igual à exclusão)
    // antes de aplicar — só este, daqui em diante ou a série inteira.
    // Cobre também repetição com vínculo (semanais/anuais têm
    // parent_transaction_id sem is_fixed nem parcelas).
    if (isEdit && !converting && !editAccepted.current && tx?.id) {
      let scopeKind = null;
      if (tx.is_fixed) {
        scopeKind = 'fixed';
      } else if (installmentHeadId(tx)) {
        try {
          const series = await fetchInstallmentSeries(tx);
          if (series.length > 1) scopeKind = 'installment';
        } catch {
          /* offline/série única: edita só este */
        }
      } else if (tx.parent_transaction_id || (tx.recurrence && tx.recurrence !== 'NONE')) {
        try {
          const series = await fetchFixedSeries(tx);
          if (series.length > 1) scopeKind = 'fixed';
        } catch {
          /* offline/série única: edita só este */
        }
      }
      if (scopeKind) {
        setEditChoice({ kind: scopeKind });
        return;
      }
    }

    setSaving(true);
    try {
      // Espelho na viagem/investimento: UM registro com o total do
      // lançamento/série. Parcelado = valor da parcela × nº de parcelas
      // (mesmo no modo "valor total", em que `each` já é a divisão).
      const mirrorAmount = Math.round(each * integrationCount * 100) / 100;
      const createdIds = [];
      // Cabeça da série em edição: atualiza o próprio (pela RPC quando há
      // vínculo, para criar/atualizar/remover o espelho atomicamente).
      const saveEditHead = async (extra = {}, children = []) => {
        if (linkedEdit) {
          // A RPC grava cabeça + filhas (+ espelho) numa única transação.
          const childRows = children.map((row, index) => ({
            ...row,
            id: row.id ?? (operationChildIdsRef.current[index] ??= generateUUID()),
          }));
          await saveLinkedMutation.mutateAsync({
            txId: tx.id,
            payload: { ...base, ...extra },
            tripId: linkTargetTripId,
            investmentAccountId: linkTargetInvestmentId,
            mirrorAmount: linkActive ? mirrorAmount : null,
            paidBy: paidByName,
            children: childRows,
          });
          childRows.forEach((row) => createdIds.push(row.id));
        } else {
          await updateMutation.mutateAsync({ id: tx.id, ...base, ...extra });
        }
        return tx.id;
      };

      if (isEdit && !converting) {
        const scope = editAccepted.current ? editScopeMode.current : 'one';
        if (scope && scope !== 'one') {
          // Escopo amplo: este recebe o form completo; os demais membros
          // ganham só o conteúdo (descrição, valor, conta, categoria,
          // observações) — datas, faturas e parcelas de cada mês ficam.
          // Parcelada = série com numeração (installments_total>1);
          // fixa/repetição com pai usa a série fixa (installmentHeadId
          // devolve o pai de QUALQUER filha com vínculo, inclusive fixa).
          const isInstallment =
            (Number(tx.installments_total) || 0) > 1 || Number(tx.installments_current) > 0;
          const series = isInstallment
            ? await fetchInstallmentSeries(tx)
            : await fetchFixedSeries(tx);
          const target = series.find((row) => row.id === tx.id) ?? tx;
          const members = series.filter((row) => {
            if (scope === 'all') return true;
            if (!isInstallment) {
              return String(row.payment_date) >= String(target.payment_date);
            }
            const cur = Number(target.installments_current) || 0;
            return (Number(row.installments_current) || 0) >= cur;
          });
          const others = members.filter((row) => row.id !== tx.id);
          await saveEditHead();
          if (others.length > 0) {
            await bulkMutation.mutateAsync({
              ids: others.map((row) => row.id),
              patch: {
                account_id: base.account_id,
                ...(isTransfer ? { transfer_account_id: base.transfer_account_id } : {}),
                description: base.description,
                amount: base.amount,
                category_id: base.category_id,
                notes: base.notes,
                attachment_path: base.attachment_path,
              },
            });
          }
          await linkTags([tx.id]);
        } else {
          await saveEditHead();
          await linkTags([tx.id]);
        }
        await syncGoalContribution(tx.id, base.amount, base.payment_date);
        toast.success(t('minhasfinancas.tx_updated'));
        onClose();
        return;
      }

      // Id da cabeça gerado aqui (criação) para as filhas já nascerem
      // apontando para ela — a RPC vinculada insere tudo numa transação.
      // Na criação via RPC, o id é o id da operação: o retry reaproveita o
      // mesmo e o servidor reconhece a repetição (não duplica a receita).
      const goalTxViaRpc = wishGoal && !isEdit && !linkedCreate;
      const viaRpc = goalTxViaRpc || linkedCreate;
      if (!isEdit && viaRpc && !operationIdRef.current) operationIdRef.current = generateUUID();
      const headId = isEdit
        ? tx.id
        : viaRpc
          ? operationIdRef.current ?? generateUUID()
          : generateUUID();
      // Cabeça: cria — ou atualiza o lançamento em edição ao converter
      // um avulso em série (ele vira a cabeça, com as filhas vinculadas).
      const saveHead = async (extra, children = []) => {
        if (isEdit) {
          await saveEditHead(extra, children);
          return tx.id;
        }
        if (linkedCreate) {
          const childRows = children.map((row, index) => ({
            ...row,
            id: row.id ?? (operationChildIdsRef.current[index] ??= generateUUID()),
          }));
          await saveLinkedMutation.mutateAsync({
            txId: null,
            payload: { ...base, ...extra, id: headId },
            tripId: linkTargetTripId,
            investmentAccountId: linkTargetInvestmentId,
            mirrorAmount,
            paidBy: paidByName,
            children: childRows,
          });
          createdIds.push(headId, ...childRows.map((row) => row.id));
          return headId;
        }
        const [first] = await createMutation.mutateAsync({ ...base, ...extra, id: headId });
        createdIds.push(first?.id ?? headId);
        return first?.id ?? headId;
      };
      const saveChildren = async (rows) => {
        // Vinculado (criação ou edição): as filhas já entraram na mesma
        // transação da RPC.
        if (rows.length === 0 || linkedCreate || linkedEdit) return;
        const created = await createMutation.mutateAsync(rows);
        created.forEach((row) => createdIds.push(row?.id));
      };
      // Filhas: despesa de cartão entra paga; cada filha mensal leva a
      // fatura da cabeça + N (não a do seu mês — a cabeça pode ter sido
      // colocada à frente, ex.: compra de agosto na fatura de setembro).
      // Repetição semanal/anual usa a fatura do mês do lançamento.
      // Nas demais contas, futura segue pendente e sem vínculo.
      const childBase = (over, step = 0, monthly = false) => ({
        ...base,
        ...over,
        ...(isCardExpense && over.payment_date && selectedAccount
          ? {
              invoice_close:
                monthly && base.invoice_close
                  ? addInvoiceCloseMonths(selectedAccount, base.invoice_close, step)
                  : invoiceCloseForDueMonth(selectedAccount, over.payment_date.slice(0, 7)),
            }
          : { invoice_close: null }),
        status: isCardExpense ? 'PAGO' : 'PENDENTE',
        effective_date: isCardExpense ? over.payment_date : null,
      });

      let savedHeadId = null;
      // Grava cabeça + filhas de forma resiliente. Com vínculo, a RPC faz
      // tudo numa transação. Sem vínculo: na criação, desfazemos a cabeça se
      // as filhas falharem; na edição, criamos as filhas antes e, se a
      // atualização da cabeça falhar, removemos só as filhas recém-criadas —
      // o lançamento original nunca é apagado.
      const persistSeries = async (headExtra, children) => {
        if (linkedCreate || linkedEdit) {
          savedHeadId = await saveHead(headExtra, children);
          return savedHeadId;
        }
        if (isEdit) {
          const before = createdIds.length;
          await saveChildren(children);
          const createdChildren = createdIds.slice(before).filter(Boolean);
          try {
            await saveEditHead(headExtra);
          } catch (err) {
            for (const childId of createdChildren) {
              await deleteMutation.mutateAsync(childId).catch(() => {});
            }
            throw err;
          }
          savedHeadId = tx.id;
          return savedHeadId;
        }
        const id = await saveHead(headExtra, children);
        try {
          await saveChildren(children);
        } catch (err) {
          if (id) await deleteMutation.mutateAsync(id).catch(() => {});
          throw err;
        }
        return id;
      };

      if (repeatMode === 'fixed') {
        // Série fixa mensal: 12 ocorrências agora; o estensor (1x/dia)
        // mantém ~12 meses futuros até o usuário excluir a série.
        const children = [];
        for (let i = 1; i < FIXED_SERIES_COUNT; i += 1) {
          children.push(
            childBase(
              {
                payment_date: addMonthsISO(base.payment_date, i),
                due_date: base.due_date ? addMonthsISO(base.due_date, i) : null,
                recurrence: 'MONTHLY',
                is_fixed: true,
                parent_transaction_id: headId,
              },
              i,
              true
            )
          );
        }
        await persistSeries({ recurrence: 'MONTHLY', is_fixed: true }, children);
      } else if (repeatMode === 'repeat' && repeatConfig.periodicity === 'MONTHLY') {
        // Parcelamento numerado (1/12…) — série finita mensal.
        const { initial, count } = repeatConfig;
        const total = initial + count - 1;
        const children = [];
        for (let i = 1; i < count; i += 1) {
          children.push(
            childBase(
              {
                payment_date: addMonthsISO(base.payment_date, i),
                due_date: base.due_date ? addMonthsISO(base.due_date, i) : null,
                recurrence: 'NONE',
                installments_current: initial + i,
                installments_total: total,
                parent_transaction_id: headId,
              },
              i,
              true
            )
          );
        }
        await persistSeries(
          {
            recurrence: 'NONE',
            installments_current: initial,
            installments_total: total,
          },
          children
        );
      } else if (repeatMode === 'repeat') {
        // Repetição finita semanal/anual (sem numeração de parcela).
        const { count, periodicity } = repeatConfig;
        const children = [];
        for (let i = 1; i < count; i += 1) {
          children.push(
            childBase({
              payment_date: shiftRecurrenceDate(base.payment_date, periodicity, i),
              due_date: base.due_date
                ? shiftRecurrenceDate(base.due_date, periodicity, i)
                : null,
              recurrence: periodicity,
              parent_transaction_id: headId,
            })
          );
        }
        await persistSeries({ recurrence: periodicity }, children);
      } else if (goalTxViaRpc) {
        // Receita com aporte: uma transação só — se o aporte for recusado,
        // a receita não fica gravada e o retry não duplica nada.
        await saveWithGoalMutation.mutateAsync({
          operationId: headId,
          payload: { ...base, recurrence: 'NONE', id: headId },
          contribution: {
            user_id: user.id,
            goal_id: form.goal_id,
            kind: 'DEPOSIT',
            amount: Math.abs(Number(base.amount) || 0),
            contribution_date: base.payment_date,
            notes: null,
          },
        });
        savedHeadId = headId;
        createdIds.push(headId);
      } else {
        savedHeadId = await saveHead({ recurrence: 'NONE' });
      }

      if (!goalTxViaRpc) {
        try {
          await syncGoalContribution(savedHeadId ?? headId, base.amount, base.payment_date);
        } catch (err) {
          // O lançamento já foi gravado; se o aporte falhar, desfaz a criação
          // para o retry não gerar uma segunda receita (na edição o retry
          // atualiza o mesmo lançamento e não duplica).
          if (!isEdit && savedHeadId) {
            await deleteMutation.mutateAsync(savedHeadId).catch(() => {});
          }
          throw err;
        }
      }
      await linkTags(isEdit ? [tx.id, ...createdIds.filter(Boolean)] : createdIds.filter(Boolean));
      operationIdRef.current = null;
      operationChildIdsRef.current = [];
      toast.success(t(isEdit ? 'minhasfinancas.tx_updated' : 'minhasfinancas.tx_saved'));
      onClose();
    } catch {
      toast.error(t('minhasfinancas.save_error'));
    } finally {
      setSaving(false);
    }
  };

  const selectedTags = tagIds
    .map((id) => tags.find((tag) => tag.id === id))
    .filter(Boolean);

  /**
   * Selo fixo do tipo no cabeçalho: o tipo é escolhido no menu "+" (ou já vem
   * do lançamento em edição) — não há abas para trocar dentro da tela.
   */
  const typeBadgeKey = isEstorno
    ? 'minhasfinancas.add_estorno'
    : form.type === 'RECEITA'
      ? 'minhasfinancas.add_income'
      : form.type === 'TRANSFERENCIA'
        ? 'minhasfinancas.add_transfer'
        : accountScope === 'cartao'
          ? 'minhasfinancas.add_card_expense'
          : 'minhasfinancas.add_expense';

  const typeBadgeColor = TYPE_COLORS[form.type] || 'var(--primary)';
  const typeBadgeStyle = {
    fontSize: '0.72rem',
    fontWeight: 800,
    letterSpacing: '0.03em',
    textTransform: 'uppercase',
    padding: '0.25rem 0.65rem',
    borderRadius: 999,
    whiteSpace: 'nowrap',
    color: typeBadgeColor,
    background: `color-mix(in srgb, ${typeBadgeColor} 16%, transparent)`,
    border: `1px solid ${typeBadgeColor}`,
  };

  const tagChipStyle = (tag, active) => ({
    fontSize: '0.75rem',
    fontWeight: 700,
    padding: '0.25rem 0.65rem',
    borderRadius: 999,
    cursor: 'pointer',
    border: '1px solid var(--glass-border)',
    background: active ? tag.color || 'var(--primary)' : 'transparent',
    color: active ? '#fff' : 'var(--text-muted)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
  });

  return createPortal(
    <div className="modal-overlay" data-testid="mf-tx-screen" onClick={onClose}>
      <div
        className="glass-card modal-content"
        onClick={(event) => event.stopPropagation()}
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', maxWidth: 820 }}
      >
      {/* Cabeçalho — mesmo padrão do modal de conta (ícone+título à esquerda, X à direita) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
          <div
            style={{
              padding: '0.6rem',
              borderRadius: 14,
              background: 'color-mix(in srgb, var(--primary) 14%, transparent)',
              color: 'var(--primary)',
            }}
          >
            {isTransfer ? <ArrowLeftRight size={22} /> : <Receipt size={22} />}
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}
            >
              <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800 }}>
                {t(
                  isEdit
                    ? isTransfer ? 'minhasfinancas.transfer_edit_title' : 'minhasfinancas.tx_title_edit'
                    : isEstorno
                      ? 'minhasfinancas.tx_title_estorno'
                      : 'minhasfinancas.tx_title_new'
                )}
              </h3>
              {/* Selo do tipo: escolhido no menu "+" (ou fixo na edição) — sem abas */}
              <span data-testid="mf-tx-type-badge" style={typeBadgeStyle}>
                {t(typeBadgeKey)}
              </span>
            </div>
            <p
              style={{
                margin: '0.2rem 0 0',
                fontSize: '0.85rem',
                color: 'var(--text-muted)',
              }}
            >
              {t(isTransfer ? 'minhasfinancas.transfer_edit_description' : 'minhasfinancas.tx_form_desc')}
              {isEdit && tx?.installments_total
                ? ` · ${t('minhasfinancas.tx_installment_of', {
                    current: tx.installments_current,
                    total: tx.installments_total,
                  })}`
                : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="icon-btn"
          data-testid="mf-tx-back"
          aria-label={t('minhasfinancas.close')}
          title={t('minhasfinancas.close')}
          onClick={onClose}
        >
          <X size={22} />
        </button>
      </div>

      <form onSubmit={handleSubmit} data-testid="mf-tx-form">
        {/* Descrição (largura total) + autocomplete do histórico */}
        <div className="input-group" style={{ marginBottom: '1rem', position: 'relative' }}>
          <label>{t('minhasfinancas.tx_description_label')}</label>
          <input
            type="text"
            required
            value={form.description}
            onChange={(event) => {
              setPickedDescription(null);
              handleDescriptionChange(event);
              setSuggestIndex(0);
              setSuggestOpen(true);
            }}
            onFocus={() => {
              setSuggestIndex(0);
              setSuggestOpen(true);
            }}
            onBlur={() => setSuggestOpen(false)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSuggestOpen(false);
                return;
              }
              if (!suggestOpen || historySuggestions.length === 0) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSuggestIndex((i) => (i + 1) % historySuggestions.length);
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSuggestIndex(
                  (i) => (i - 1 + historySuggestions.length) % historySuggestions.length
                );
              } else if (event.key === 'Enter') {
                event.preventDefault();
                pickSuggestion(historySuggestions[activeSuggest]);
              }
            }}
            placeholder={t('minhasfinancas.tx_description_placeholder')}
            data-testid="mf-tx-description"
            autoComplete="off"
          />
          {suggestOpen && historySuggestions.length > 0 && (
            <div
              role="listbox"
              data-testid="mf-tx-suggest"
              className="glass-card"
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 60,
                marginTop: '0.25rem',
                padding: '0.25rem',
                maxHeight: 248,
                overflowY: 'auto',
              }}
            >
              {historySuggestions.map((row, index) => {
                const cat = categories.find((c) => c.id === row.category_id);
                return (
                  <div
                    key={`${String(row.description).toLowerCase()}-${row.category_id ?? 'nocat'}`}
                    role="option"
                    aria-selected={index === activeSuggest}
                    data-testid={`mf-tx-suggest-item-${index}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      pickSuggestion(row);
                    }}
                    onMouseEnter={() => setSuggestIndex(index)}
                    className="table-row-hover"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.6rem',
                      padding: '0.5rem 0.6rem',
                      borderRadius: 8,
                      cursor: 'pointer',
                      background:
                        index === activeSuggest
                          ? 'color-mix(in srgb, var(--primary) 14%, transparent)'
                          : 'none',
                    }}
                  >
                    {cat ? (
                      <MFCategoryAvatar category={cat} size={26} />
                    ) : (
                      <span
                        aria-hidden
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: 8,
                          flexShrink: 0,
                          background: 'var(--glass-border)',
                        }}
                      />
                    )}
                    <span style={{ minWidth: 0 }}>
                      <span
                        style={{
                          display: 'block',
                          fontWeight: 700,
                          fontSize: '0.88rem',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {String(row.description ?? '').trim()}
                      </span>
                      {cat && (
                        <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {cat.name}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {isTransfer && <MFTransferAccountFields accounts={transferAccounts}
          from={form.account_id} to={form.transfer_account_id}
          originalFrom={tx?.account_id} originalTo={tx?.transfer_account_id}
          lockedDestination={invoiceTransfer} disabled={saving}
          onFromChange={id => setForm(prev => {
            const from = accounts.find(account => account.id === id);
            const to = accounts.find(account => account.id === prev.transfer_account_id);
            const keep = invoiceTransfer || (to && to.id !== id && (to.currency || 'BRL') === (from?.currency || 'BRL'));
            return { ...prev, account_id: id, transfer_account_id: keep ? prev.transfer_account_id : '' };
          })}
          onToChange={id => setForm(prev => ({ ...prev, transfer_account_id: id }))}
          onSwap={() => setForm(prev => ({ ...prev, account_id: prev.transfer_account_id, transfer_account_id: prev.account_id }))}
        />}

        {/* Valor / Conta / Categoria / Status */}
        <div style={{ ...screenGrid, marginBottom: '1rem' }}>
          <div className="input-group">
            <label>{t('minhasfinancas.tx_amount_label')}</label>
            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'stretch' }}>
              <input
                type="text"
                inputMode="numeric"
                value={form.amount}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, amount: maskAmount(event.target.value) }))
                }
                placeholder="0,00"
                data-testid="mf-tx-amount"
                style={{ flex: 1, minWidth: 0 }}
              />
              <button
                type="button"
                className="icon-btn"
                data-testid="mf-tx-amount-calc"
                aria-label={t('minhasfinancas.calc_title')}
                title={t('minhasfinancas.calc_title')}
                onClick={() => setAmountCalcOpen(true)}
                style={{ flexShrink: 0 }}
              >
                <Calculator size={16} />
              </button>
            </div>
            {!isEdit && !isEstorno && <MFRecentAmounts user={user}
              description={pickedDescription?.type === form.type && pickedDescription.name.trim() === form.description.trim() ? pickedDescription.name : ''}
              type={form.type} currency={selectedAccount?.currency || 'BRL'} disabled={saving}
              onPick={amount => setForm(prev => ({ ...prev, amount }))} />}
            {amountCalcOpen && (
              <MFCalculator
                testId="mf-tx-calc"
                title={t('minhasfinancas.calc_title')}
                initial={form.amount}
                balance={
                  calcAccount?.account_type !== 'CARTAO'
                    ? calcBalances[calcAccount?.id]
                    : null
                }
                balanceLabel={calcAccount?.name}
                balanceCurrency={calcAccount?.currency || 'BRL'}
                onConfirm={(value) => {
                  setForm((prev) => ({ ...prev, amount: value }));
                  setAmountCalcOpen(false);
                }}
                onClose={() => setAmountCalcOpen(false)}
              />
            )}
          </div>
          {!isTransfer && <>
          <div className="input-group">
            <label>{t('minhasfinancas.tx_account_label')}</label>
            <MFAccountSelect
              value={form.account_id}
              onChange={(id) => setForm((prev) => ({ ...prev, account_id: id }))}
              accounts={visibleAccounts}
              placeholder={t('minhasfinancas.tx_account_placeholder')}
              testId="mf-tx-account"
            />
          </div>
          <div className="input-group">
            <label>{t('minhasfinancas.tx_category_label')}</label>
            <MFCategorySelect
              testId="mf-tx-category"
              value={form.category_id}
              onChange={(next) => {
                setCategoryTouched(true);
                setForm((prev) => ({ ...prev, category_id: next }));
              }}
              categories={visibleCategories}
              placeholder={t('minhasfinancas.tx_category_none')}
              onCreate={handleCreateCategory}
              onNewCategory={() => setCatModal({ mode: 'new', parent: null })}
              onNewSubcategory={(parent) => setCatModal({ mode: 'new-sub', parent })}
            />
            {categories.length === 0 && (
              <p
                style={{ margin: '0.4rem 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}
              >
                {t('minhasfinancas.tx_no_categories')}{' '}
                <button
                  type="button"
                  onClick={() => goTo('minhasfinancas/settings')}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    color: 'var(--primary)',
                    cursor: 'pointer',
                    font: 'inherit',
                    textDecoration: 'underline',
                  }}
                >
                  {t('minhasfinancas.tx_go_settings')}
                </button>
              </p>
            )}
          </div>
          </>}
          {!isEstorno && !isCardExpense && (
            <div className="input-group">
              <label>{t('minhasfinancas.tx_status_label')}</label>
              <MFSelect
                testId="mf-tx-status"
                value={form.status}
                onChange={(next) => set('status')({ target: { value: next } })}
                searchable={false}
                options={[
                  { value: 'PENDENTE', label: t('minhasfinancas.status_pendente') },
                  { value: 'PAGO', label: t('minhasfinancas.status_pago') },
                ]}
              />
              {/* Efetivação automática: desligada por padrão — desmarcado
                  (default) o lançamento PENDENTE nunca vira PAGO sozinho;
                  marcado, a rotina promove quando payment_date <= hoje. */}
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.6rem',
                  marginTop: '0.6rem',
                  cursor: 'pointer',
                  fontSize: '0.85rem',
                  fontWeight: 700,
                  color: form.auto_settle ? 'var(--primary)' : 'var(--text-main)',
                }}
              >
                <input
                  type="checkbox"
                  data-testid="mf-tx-auto-settle"
                  checked={form.auto_settle}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, auto_settle: event.target.checked }))
                  }
                  style={{ width: 16, height: 16, accentColor: 'var(--primary)', cursor: 'pointer' }}
                />
                {t('minhasfinancas.tx_auto_settle')}
              </label>
              <p
                style={{ margin: '0.3rem 0 0', fontSize: '0.72rem', color: 'var(--text-muted)' }}
              >
                {t('minhasfinancas.tx_auto_settle_hint')}
              </p>
            </div>
          )}
        </div>

        {/* Datas (+ Fatura no estorno e na despesa de cartão) */}
        <div style={{ ...screenGrid, marginBottom: '1rem' }}>
          {isEstorno && invoiceCycles.length > 0 && (
            <div className="input-group">
              <label>{t('minhasfinancas.tx_invoice_label')}</label>
              <MFSelect
                testId="mf-tx-invoice"
                value={estornoInvoiceClose}
                onChange={pickInvoice}
                searchable={false}
                options={invoiceCycles.map((cycle) => ({
                  value: cycle.closeISO,
                  label: invoiceMonthYear(cycle.dueISO),
                }))}
              />
            </div>
          )}
          {/* Fatura da despesa de cartão (picker do app original, ~2 anos):
              em qual fatura o lançamento cai, independente da data. */}
          {isCardExpense && expenseCycles.length > 0 && (
            <div className="input-group">
              <label>{t('minhasfinancas.tx_invoice_label')}</label>
              <MFSelect
                testId="mf-tx-invoice"
                value={expenseInvoiceClose}
                onChange={(closeISO) => setInvoiceChoice(closeISO)}
                searchable={false}
                options={expenseCycles.map((cycle) => ({
                  value: cycle.closeISO,
                  label: invoiceMonthYear(cycle.dueISO),
                }))}
              />
            </div>
          )}
          {/* Despesa de cartão (app original): só Data de lançamento + Fatura */}
          {isCardExpense ? (
            <div className="input-group">
              <label>{t('minhasfinancas.tx_launch_date')}</label>
              <input
                type="date"
                value={form.payment_date}
                onChange={set('payment_date')}
                data-testid="mf-tx-payment-date"
              />
            </div>
          ) : (
            <>
              <div className="input-group">
                <label>{t('minhasfinancas.tx_date_payment')}</label>
                <input
                  type="date"
                  value={form.payment_date}
                  onChange={set('payment_date')}
                  data-testid="mf-tx-payment-date"
                />
              </div>
              <div className="input-group">
                <label>{t('minhasfinancas.tx_date_due')}</label>
                <input
                  type="date"
                  value={form.due_date}
                  onChange={set('due_date')}
                  data-testid="mf-tx-due-date"
                />
              </div>
              <div className="input-group">
                <label>{t('minhasfinancas.tx_date_effective')}</label>
                <input
                  type="date"
                  value={form.effective_date}
                  onChange={set('effective_date')}
                  data-testid="mf-tx-effective-date"
                />
              </div>
            </>
          )}
        </div>

        {/* Repetição (nunca em estorno; na edição, só se ainda não é
            recorrente) — 3 opções: Não recorrente | Parcelar ou repetir
            | Fixa mensal */}
        {!isEstorno && !alreadyRecurrent && (
          <div className="input-group" style={{ marginBottom: '1rem' }} data-testid="mf-tx-repeat">
            <label>{t('minhasfinancas.tx_repeat_label')}</label>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-option"
                data-testid="mf-tx-repeat-none"
                aria-pressed={repeatMode === 'none'}
                onClick={() => setRepeatMode('none')}
              >
                {t('minhasfinancas.tx_repeat_none')}
              </button>
              <button
                type="button"
                className="btn-option"
                data-testid="mf-tx-repeat-open"
                aria-pressed={repeatMode === 'repeat'}
                onClick={() => setRepeatOpen(true)}
              >
                {t('minhasfinancas.tx_repeat_open')}
              </button>
              <button
                type="button"
                className="btn-option"
                data-testid="mf-tx-repeat-fixed"
                aria-pressed={repeatMode === 'fixed'}
                onClick={() => setRepeatMode('fixed')}
              >
                {t('minhasfinancas.tx_repeat_fixed')}
              </button>
            </div>
            {repeatMode === 'repeat' && (
              <p
                data-testid="mf-tx-repeat-summary"
                style={{ margin: '0.55rem 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}
              >
                {t('minhasfinancas.tx_repeat_summary', {
                  count: repeatConfig.count,
                  amount: formatMoney(
                    repeatConfig.amountMode === 'total' && repeatConfig.count > 0
                      ? Math.round((parseMoney(form.amount) / repeatConfig.count) * 100) / 100
                      : parseMoney(form.amount),
                    accounts.find((acc) => acc.id === form.account_id)?.currency || 'BRL'
                  ),
                  periodicity: t(
                    `minhasfinancas.tx_recurrence_${repeatConfig.periodicity.toLowerCase()}`
                  ),
                })}
              </p>
            )}
            {repeatMode === 'fixed' && (
              <p
                data-testid="mf-tx-repeat-hint"
                style={{ margin: '0.55rem 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}
              >
                {t('minhasfinancas.tx_fixed_hint')}
              </p>
            )}
          </div>
        )}

        {/* Aporte em objetivo: a receita escolhida aparece em Depósitos. */}
        {goalLinkVisible && goalOptions.length > 0 && (
          <div
            className="glass-card"
            data-testid="mf-tx-goal-link"
            style={{
              padding: '0.85rem 1rem',
              marginBottom: '1rem',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.75rem',
            }}
          >
            <span
              style={{
                width: 36,
                height: 36,
                borderRadius: 11,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                color: 'var(--primary)',
                background: 'color-mix(in srgb, var(--primary) 14%, transparent)',
              }}
            >
              <Target size={18} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '0.78rem',
                  fontWeight: 800,
                  marginBottom: '0.35rem',
                }}
              >
                {t('minhasfinancas.tx_goal_label')}
              </label>
              <MFSelect
                testId="mf-tx-goal"
                value={form.goal_id}
                onChange={(next) => setForm((prev) => ({ ...prev, goal_id: next }))}
                placeholder={t('minhasfinancas.tx_goal_none')}
                options={[
                  { value: '', label: t('minhasfinancas.tx_goal_none') },
                  ...goalOptions,
                ]}
                style={{ width: '100%' }}
              />
              <p
                style={{
                  margin: '0.35rem 0 0',
                  fontSize: '0.72rem',
                  color: 'var(--text-muted)',
                  lineHeight: 1.45,
                }}
              >
                {t('minhasfinancas.tx_goal_hint')}
              </p>
            </div>
          </div>
        )}

        {/* Integração com outros módulos (Fatia 1: gasto na viagem). */}
        <div style={{ marginBottom: '1rem' }}>
          <MFIntegrationPanel
            user={user}
            account={selectedAccount}
            type={form.type}
            amount={integrationEach}
            mirrorAmount={integrationTotal}
            installmentCount={integrationCount}
            paymentDate={form.payment_date}
            status={linkStatus}
            disabledReason={integrationBaseReason}
            tripDisabledReason={tripDisabledReason}
            investmentDisabledReason={investmentDisabledReason}
            offline={offline}
            linked={hasLink}
            value={integration}
            onChange={setIntegration}
          />
        </div>
        {catModal && (
          <MFCategoryFormModal
            mode={catModal.mode}
            parent={catModal.parent}
            categories={categories}
            defaultType={form.type === 'RECEITA' ? 'RECEITA' : 'DESPESA'}
            onSave={handleCategoryModalSave}
            onCancel={() => setCatModal(null)}
          />
        )}
        {repeatOpen && !isEstorno && !alreadyRecurrent && (
          <MFRepeatModal
            initial={repeatConfig.initial}
            count={repeatConfig.count}
            periodicity={repeatConfig.periodicity}
            amountMode={repeatConfig.amountMode}
            amount={parseMoney(form.amount)}
            currency={
              accounts.find((acc) => acc.id === form.account_id)?.currency || 'BRL'
            }
            onApply={(next) => {
              setRepeatConfig(next);
              setRepeatMode('repeat');
              setRepeatOpen(false);
            }}
            onClose={() => setRepeatOpen(false)}
          />
        )}

        {/* Fatura fechada (app original): confirma antes de salvar nela. */}
        {closedWarn && (
          <MFChoiceDialog
            testId="mf-tx-closed-invoice"
            title={t('minhasfinancas.inv_closed_title')}
            body={t('minhasfinancas.inv_closed_body', { month: closedWarnMonth })}
            checkbox={{
              label: t('minhasfinancas.inv_closed_no_warn'),
              testId: 'mf-tx-closed-check',
              defaultChecked: false,
            }}
            options={[
              { key: 'cancel', label: t('minhasfinancas.cancel') },
              {
                key: 'continue',
                label: t('minhasfinancas.card_pay_continue'),
                variant: 'primary',
              },
            ]}
            onOption={(key, noWarn) => {
              if (key !== 'continue') {
                setClosedWarn(false);
                return;
              }
              if (noWarn) {
                try {
                  localStorage.setItem('mf_closed_invoice_warn_off', '1');
                } catch {
                  /* armazenamento indisponível */
                }
              }
              warnAccepted.current = true;
              setClosedWarn(false);
              handleSubmit({ preventDefault() {} });
            }}
            onClose={() => setClosedWarn(false)}
          />
        )}

        {/* Série com mesmo nome no mês: confirma antes de duplicar. */}
        {dupeWarn && (
          <MFChoiceDialog
            testId="mf-tx-dupe"
            title={t('minhasfinancas.tx_dupe_title')}
            body={t('minhasfinancas.tx_dupe_body', {
              name: form.description.trim(),
              months: dupeWarn.months
                .map((mk) => formatMonthLabel(mk, i18n.language))
                .join(', '),
            })}
            options={[
              { key: 'cancel', label: t('minhasfinancas.cancel') },
              {
                key: 'continue',
                label: t('minhasfinancas.card_pay_continue'),
                variant: 'primary',
              },
            ]}
            onOption={(key) => {
              if (key !== 'continue') {
                setDupeWarn(null);
                return;
              }
              dupeAccepted.current = true;
              setDupeWarn(null);
              handleSubmit({ preventDefault() {} });
            }}
            onClose={() => setDupeWarn(null)}
          />
        )}

        {/* Edição com escopo: série fixa */}
        {editChoice?.kind === 'fixed' && (
          <MFChoiceDialog
            testId="mf-tx-edit-fixed-dialog"
            title={t('minhasfinancas.tx_edit_fixed_title')}
            body={t('minhasfinancas.tx_edit_fixed_body')}
            options={[
              {
                key: 'one',
                label: t('minhasfinancas.tx_edit_fixed_one'),
                testId: 'mf-tx-edit-fixed-one',
              },
              {
                key: 'from',
                label: t('minhasfinancas.tx_edit_fixed_from'),
                testId: 'mf-tx-edit-fixed-from',
              },
              {
                key: 'all',
                label: t('minhasfinancas.tx_edit_fixed_all'),
                testId: 'mf-tx-edit-fixed-all',
                variant: 'primary',
              },
            ]}
            onOption={(key) => {
              editScopeMode.current = key;
              editAccepted.current = true;
              setEditChoice(null);
              handleSubmit({ preventDefault() {} });
            }}
            onClose={() => setEditChoice(null)}
          />
        )}

        {/* Edição com escopo: série parcelada */}
        {editChoice?.kind === 'installment' && (
          <MFChoiceDialog
            testId="mf-tx-edit-scope-dialog"
            title={t('minhasfinancas.tx_edit_fixed_title')}
            body={t('minhasfinancas.tx_edit_scope_body')}
            options={[
              {
                key: 'one',
                label: t('minhasfinancas.tx_edit_scope_one'),
                testId: 'mf-tx-edit-scope-one',
              },
              {
                key: 'from',
                label: t('minhasfinancas.tx_edit_scope_from'),
                testId: 'mf-tx-edit-scope-from',
              },
              {
                key: 'all',
                label: t('minhasfinancas.tx_edit_scope_all'),
                testId: 'mf-tx-edit-scope-all',
                variant: 'primary',
              },
            ]}
            onOption={(key) => {
              editScopeMode.current = key;
              editAccepted.current = true;
              setEditChoice(null);
              handleSubmit({ preventDefault() {} });
            }}
            onClose={() => setEditChoice(null)}
          />
        )}

        {/* Exclusão com escopo (série fixa ou parcelada) */}
        {deleteChoice?.kind === 'fixed' && (
          <MFChoiceDialog
            testId="mf-tx-delete-fixed-dialog"
            title={t('minhasfinancas.tx_delete_fixed_title')}
            body={t('minhasfinancas.tx_delete_fixed_body')}
            options={[
              {
                key: 'one',
                label: t('minhasfinancas.tx_delete_fixed_one'),
                testId: 'mf-tx-delete-fixed-one',
              },
              {
                key: 'from',
                label: t('minhasfinancas.tx_delete_fixed_from'),
                testId: 'mf-tx-delete-fixed-from',
              },
              {
                key: 'all',
                label: t('minhasfinancas.tx_delete_fixed_all'),
                testId: 'mf-tx-delete-fixed-all',
              },
            ]}
            onOption={(key) => runScopedDelete({ kind: 'fixed', key })}
            onClose={() => setDeleteChoice(null)}
          />
        )}
        {deleteChoice?.kind === 'inst' && (
          <MFChoiceDialog
            testId="mf-tx-delete-inst-dialog"
            title={t('minhasfinancas.tx_delete_fixed_title')}
            body={t('minhasfinancas.tx_delete_fixed_body')}
            options={[
              {
                key: 'one',
                label: t('minhasfinancas.tx_delete_scope_one'),
                testId: 'mf-tx-delete-inst-one',
              },
              {
                key: 'from',
                label: t('minhasfinancas.tx_delete_scope_from'),
                testId: 'mf-tx-delete-inst-from',
              },
              {
                key: 'all',
                label: t('minhasfinancas.tx_delete_scope_all'),
                testId: 'mf-tx-delete-inst-all',
              },
            ]}
            checkbox={{
              label: t('minhasfinancas.tx_delete_renumber'),
              testId: 'mf-tx-delete-inst-renumber',
            }}
            onOption={(key, renumber) => runScopedDelete({ kind: 'inst', key, renumber })}
            onClose={() => setDeleteChoice(null)}
          />
        )}

        {/* Tags — só as selecionadas + seletor expansível */}
        <div className="input-group" style={{ marginBottom: '1rem' }}>
          <label>{t('minhasfinancas.tx_tags_label')}</label>
          <div
            data-testid="mf-tx-tags-selected"
            style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.55rem' }}
          >
            {selectedTags.length === 0 && (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                {t('minhasfinancas.tx_tags_selected_none')}
              </span>
            )}
            {selectedTags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                data-testid={`mf-tx-tag-sel-${tag.id}`}
                aria-label={t('minhasfinancas.tx_tags_remove')}
                title={t('minhasfinancas.tx_tags_remove')}
                onClick={() => handleToggleTag(tag.id)}
                style={tagChipStyle(tag, true)}
              >
                # {tag.name} <X size={11} aria-hidden />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn-cancel"
            data-testid="mf-tx-tags-toggle"
            aria-expanded={tagsOpen}
            onClick={() => setTagsOpen((prev) => !prev)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.45rem 0.85rem',
              fontSize: '0.8rem',
            }}
          >
            <Tag size={13} />
            {t('minhasfinancas.tx_tags_add')}
          </button>
          {tagsOpen && (
            <div style={{ marginTop: '0.6rem' }}>
              <MFTagPicker
                user={user}
                tags={tags}
                value={tagIds}
                onChange={setTagIds}
                testId="mf-tx-tags-picker"
                onDone={() => setTagsOpen(false)}
              />
            </div>
          )}
        </div>

        {/* Observações */}
        <div className="input-group" style={{ marginBottom: '1rem' }}>
          <label>{t('minhasfinancas.tx_notes')}</label>
          <textarea
            value={form.notes}
            onChange={set('notes')}
            rows={3}
            data-testid="mf-tx-notes"
            style={{
              width: '100%',
              background: 'var(--input-bg)',
              border: '1px solid var(--glass-border)',
              borderRadius: 12,
              padding: '0.6rem 0.9rem',
              color: 'var(--text-main)',
              fontFamily: 'inherit',
              fontSize: '0.9rem',
              resize: 'vertical',
            }}
          />
        </div>

        {/* Anexo */}
        <div className="input-group">
          <label>{t('minhasfinancas.tx_attachment')}</label>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFile}
              data-testid="mf-tx-attachment"
              style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}
            />
            {isUploading && (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                {t('minhasfinancas.tx_attachment_uploading')}
              </span>
            )}
            {form.attachment_path && !isUploading && (
              <>
                <button
                  type="button"
                  className="btn-cancel"
                  data-testid="mf-tx-attachment-view"
                  onClick={handleViewAttachment}
                  style={{ padding: '0.4rem 0.7rem', fontSize: '0.8rem' }}
                >
                  <Eye size={13} /> {t('minhasfinancas.tx_attachment_view')}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  data-testid="mf-tx-attachment-remove"
                  aria-label={t('minhasfinancas.tx_attachment_remove')}
                  onClick={() => setForm((prev) => ({ ...prev, attachment_path: '' }))}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Ações */}
        <div
          className="modal-footer"
          style={{
            display: 'flex',
            gap: '0.75rem',
            marginTop: '1.5rem',
            paddingTop: '1rem',
            borderTop: '1px solid var(--glass-border)',
            justifyContent: isEdit ? 'space-between' : 'flex-end',
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          {isEdit && (
            <button
              type="button"
              data-testid="mf-tx-delete"
              onClick={handleDelete}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                background: 'none',
                border: 'none',
                padding: '0.7rem 0',
                color: 'var(--danger)',
                fontSize: '0.85rem',
                fontWeight: 700,
                fontFamily: 'inherit',
                cursor: 'pointer',
              }}
            >
              <Trash2 size={14} />
              {t('minhasfinancas.delete')}
            </button>
          )}
          <span style={{ display: 'inline-flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-cancel"
            data-testid="mf-tx-cancel"
            onClick={onClose}
            style={{ padding: '0.7rem 1.5rem' }}
          >
            {t('minhasfinancas.cancel')}
          </button>
          <button
            type="submit"
            className="btn-primary"
            data-testid="mf-tx-save"
            disabled={saving || isUploading}
            style={{ padding: '0.7rem 2.2rem' }}
          >
            {saving ? '…' : t('minhasfinancas.save')}
          </button>
          </span>
        </div>
      </form>
      </div>
    </div>,
    document.body
  );
}
