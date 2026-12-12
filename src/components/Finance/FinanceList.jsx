import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { motion as Motion, AnimatePresence } from 'framer-motion';
import { useVirtualizer } from '@tanstack/react-virtual';
import { supabase } from '../../lib/supabase';
import { confirmToast } from '../../lib/toast';
import { 
  Search, 
  ChevronLeft, 
  ChevronRight, 
  CheckCircle, 
  XCircle, 
  CreditCard,
  Trash2,
  Edit2,
  Send,
  ArrowUp,
  ArrowDown,
  Mail,
  User,
  X,
  Copy,
  ArrowUpDown,
  Eye,
  EyeOff,
  ShoppingCart,
  Home,
  Car,
  Utensils,
  Zap,
  Heart,
  GraduationCap,
  Plane,
  TrendingUp,
  Smartphone,
  Coffee,
  Package,
  DollarSign,
  Repeat,
  Plus
} from 'lucide-react';
import SummaryDashboard from './SummaryDashboard';

const CATEGORY_META = [
  { keywords: ['aliment', 'comida', 'restaur', 'refeiç', 'mercado', 'superm'],   icon: Utensils,      color: '#f97316' },
  { keywords: ['aluguel', 'moradia', 'casa', 'condom', 'iptu'],                  icon: Home,          color: '#6366f1' },
  { keywords: ['transporte', 'uber', 'ônibus', 'onibus', 'gasolina', 'carro', 'estacion'], icon: Car, color: '#06b6d4' },
  { keywords: ['saúde', 'saude', 'médico', 'medico', 'farmácia', 'farmacia', 'plano'],     icon: Heart,        color: '#ef4444' },
  { keywords: ['educaç', 'educac', 'escola', 'curso', 'facul', 'livro'],         icon: GraduationCap, color: '#8b5cf6' },
  { keywords: ['viagem', 'viag', 'hotel', 'passag', 'hospedagem'],               icon: Plane,         color: '#0ea5e9' },
  { keywords: ['invest', 'poupan', 'ativo', 'fundo'],                            icon: TrendingUp,    color: '#10b981' },
  { keywords: ['celular', 'telefon', 'internet', 'telecom', 'digital', 'assin', 'claro'], icon: Smartphone,    color: '#a855f7' },
  { keywords: ['café', 'cafe', 'lazer', 'entretenimento', 'cinema', 'bar'],      icon: Coffee,        color: '#fb923c' },
  { keywords: ['compra', 'roupa', 'loja'],                                        icon: ShoppingCart,  color: '#ec4899' },
  { keywords: ['energia', 'luz', 'água', 'agua', 'gás', 'gas', 'utilid'],       icon: Zap,           color: '#eab308' },
  { keywords: ['receit', 'salário', 'salario', 'renda', 'receita'],              icon: DollarSign,    color: '#10b981' },
  { keywords: ['parcel', 'cartão', 'cartao', 'crédito', 'credito'],              icon: CreditCard,    color: '#64748b' },
  { keywords: ['fixo', 'recorr', 'mensalid'],                                    icon: Repeat,        color: '#94a3b8' },
];

import { 
  useFinances, 
  useFinanceResponsibles, 
  useNotificationSettings, 
  useDeleteTransaction, 
  useMarkAsPaid, 
  useUpdateTransaction,
  useCopyMonthTransactions
} from '../../hooks/useFinance';

function getCategoryMeta(category = '') {
  const lower = category.toLowerCase();
  const match = CATEGORY_META.find(m => m.keywords.some(k => lower.includes(k)));
  return match || { icon: Package, color: '#64748b' };
}

export default function FinanceList({ refreshKey, onEdit, user, showValues = true, onToggleValues }) {
  const { t, i18n } = useTranslation();
  const [activeView, setActiveView] = useState(() => localStorage.getItem('personal-control-finance-view') || 'lista');
  const [activeTab, setActiveTab] = useState(() => localStorage.getItem('personal-control-finance-tab') || 'DESPESA');
  const [searchTerm, setSearchTerm] = useState('');
  const [isEmailModalOpen, setEmailModalOpen] = useState(false);
  const [selectedItemForEmail, setSelectedItemForEmail] = useState(null);
  const [emailLoading, setEmailLoading] = useState(false);

  const months = [
    t('common.months.jan'), t('common.months.feb'), t('common.months.mar'), t('common.months.apr'), 
    t('common.months.may'), t('common.months.jun'), t('common.months.jul'), t('common.months.aug'), 
    t('common.months.sep'), t('common.months.oct'), t('common.months.nov'), t('common.months.dec')
  ];
  const years = [2024, 2025, 2026];

  const [selectedMonth, setSelectedMonth] = useState(() => {
    const saved = localStorage.getItem('personal-control-selected-month');
    return saved !== null ? Number(saved) : new Date().getMonth();
  });
  const [selectedYear, setSelectedYear] = useState(() => {
    const saved = localStorage.getItem('personal-control-selected-year');
    return saved !== null ? Number(saved) : 2026;
  });

  const [sortConfig, setSortConfig] = useState({ key: 'payment_date', direction: 'asc' });
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);



  // React Query queries
  const { data: finances = [], isLoading: loading } = useFinances({
    userId: user?.id,
    type: activeTab,
    month: selectedMonth,
    year: selectedYear,
    isGeneral: false
  });

  const { data: responsibles = [] } = useFinanceResponsibles();
  const { data: notificationSettings } = useNotificationSettings();

  // React Query mutations
  const deleteMutation = useDeleteTransaction();
  const markAsPaidMutation = useMarkAsPaid();
  const updateTransactionMutation = useUpdateTransaction();
  const copyMonthMutation = useCopyMonthTransactions();

  useEffect(() => {
    localStorage.setItem('personal-control-selected-month', selectedMonth);
    localStorage.setItem('personal-control-selected-year', selectedYear);
    localStorage.setItem('personal-control-finance-tab', activeTab);
    localStorage.setItem('personal-control-finance-view', activeView);
  }, [activeTab, activeView, selectedMonth, selectedYear]);

  const handleDelete = async (id) => {
    confirmToast(t('finances.confirm_delete', 'Tem certeza que deseja excluir este registro?'), async () => {
      try {
        await deleteMutation.mutateAsync(id);
        toast.success(t('common.deleted', 'Registro excluído'));
      } catch (error) {
        toast.error(t('common.error_deleting', 'Erro ao excluir') + ': ' + error.message);
      }
    }, { danger: true });
  };

  const handleMarkAsPaid = async (id) => {
    try {
      await markAsPaidMutation.mutateAsync(id);
      if (notificationSettings?.auto_send_on_paid && notificationSettings?.recipient_email) {
        const item = finances.find(f => f.id === id);
        if (item) sendEmailToRecipient(notificationSettings.recipient_email, { ...item, status: 'PAGO' });
      }
    } catch (error) {
      toast.error(t('finances.error_mark_paid', { error: error.message }));
    }
  };

  const sendEmailToRecipient = async (recipientEmail, overrideItem = null) => {
    const item = overrideItem || selectedItemForEmail;
    if (!item) return;
    try {
      setEmailLoading(true);
      const { error: fnError } = await supabase.functions.invoke('send-finance-email', {
        body: { to: recipientEmail, language: i18n?.resolvedLanguage || i18n?.language || 'pt-BR', subject: `${item.type === 'RECEITA' ? t('finances.revenue', 'Receita') : t('finances.expense', 'Despesa')} ${t('finances.registered', 'registrada')}: ${item.description}`, data: item, bcc: notificationSettings?.bcc_email }
      });
      if (fnError) throw fnError;
      
      await updateTransactionMutation.mutateAsync({ id: item.id, email_sent: true });
      toast.success(t('finances.email_sent_to', 'E-mail enviado para {{email}}!', { email: recipientEmail }));
      setEmailModalOpen(false);
    } catch (err) {
      toast.error(t('finances.error_send_email', { error: err.message }));
    } finally {
      setEmailLoading(false);
    }
  };

  const handleCopyMonth = () => {
    confirmToast(t('finances.confirm_copy', 'Deseja copiar todas as transações de {{prevMonth}} para o mês atual ({{currMonth}})?', { 
      prevMonth: selectedMonth === 0 ? months[11] : months[selectedMonth - 1],
      currMonth: months[selectedMonth]
    }), async () => {
      try {
        const prevMonth = selectedMonth === 0 ? 11 : selectedMonth - 1;
        const prevYear = selectedMonth === 0 ? selectedYear - 1 : selectedYear;
        const count = await copyMonthMutation.mutateAsync({
          prevMonth,
          prevYear,
          selectedMonth,
          selectedYear
        });
        toast.success(t('finances.transactions_copied', '{{count}} transações copiadas!', { count }));
      } catch (err) {
        toast.error(t('finances.error_copy', { error: err.message }));
      }
    }, { confirmText: t('finances.confirm_copy_text') });
  };

  const handleSort = (key) => {
    setSortConfig(prev => ({ key, direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc' }));
  };

  const filteredAndSortedFinances = useMemo(() => {
    let result = finances.filter(item => 
      item.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.category?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    result.sort((a, b) => {
      if (sortConfig.key === 'amount') return sortConfig.direction === 'asc' ? a.amount - b.amount : b.amount - a.amount;
      if (a[sortConfig.key] < b[sortConfig.key]) return sortConfig.direction === 'asc' ? -1 : 1;
      if (a[sortConfig.key] > b[sortConfig.key]) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });

    return result;
  }, [finances, searchTerm, sortConfig]);

  const [selectedIds, setSelectedIds] = useState(new Set());

  useEffect(() => {
    setSelectedIds(new Set());
  }, [activeTab, selectedMonth, selectedYear]);

  const toggleSelectItem = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const visibleItemIds = useMemo(() => {
    return filteredAndSortedFinances.map(item => item.id);
  }, [filteredAndSortedFinances]);

  const allVisibleSelected = useMemo(() => {
    if (visibleItemIds.length === 0) return false;
    return visibleItemIds.every(id => selectedIds.has(id));
  }, [visibleItemIds, selectedIds]);

  const handleToggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        visibleItemIds.forEach(id => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev);
        visibleItemIds.forEach(id => next.add(id));
        return next;
      });
    }
  };

  const handleBatchDelete = () => {
    const idsToDelete = Array.from(selectedIds).filter(id => visibleItemIds.includes(id));
    if (idsToDelete.length === 0) return;
    
    confirmToast(t('finances.confirm_batch_delete', 'Tem certeza que deseja excluir {{count}} lançamentos selecionados?', { count: idsToDelete.length }), async () => {
      try {
        await Promise.all(idsToDelete.map(id => deleteMutation.mutateAsync(id)));
        setSelectedIds(prev => {
          const next = new Set(prev);
          idsToDelete.forEach(id => next.delete(id));
          return next;
        });
        toast.success(t('common.batch_deleted', '{{count}} registros excluídos', { count: idsToDelete.length }));
      } catch (error) {
        toast.error(t('common.error_deleting', 'Erro ao excluir') + ': ' + error.message);
      }
    }, { danger: true });
  };

  const handleBatchMarkAsPaid = async () => {
    const idsToUpdate = Array.from(selectedIds).filter(id => visibleItemIds.includes(id));
    if (idsToUpdate.length === 0) return;
    
    try {
      await Promise.all(idsToUpdate.map(id => updateTransactionMutation.mutateAsync({ id, status: 'PAGO' })));
      
      // Auto-send emails if configured
      if (notificationSettings?.auto_send_on_paid && notificationSettings?.recipient_email) {
        const pendingTxs = finances.filter(f => idsToUpdate.includes(f.id) && f.status === 'PENDENTE');
        for (const item of pendingTxs) {
          sendEmailToRecipient(notificationSettings.recipient_email, { ...item, status: 'PAGO' });
        }
      }
      
      setSelectedIds(new Set());
      toast.success(t('finances.batch_marked_paid', '{{count}} lançamentos marcados como pagos', { count: idsToUpdate.length }));
    } catch (error) {
      toast.error(t('finances.error_update', { error: error.message }));
    }
  };

  const handleBatchMarkAsUnpaid = async () => {
    const idsToUpdate = Array.from(selectedIds).filter(id => visibleItemIds.includes(id));
    if (idsToUpdate.length === 0) return;
    
    try {
      await Promise.all(idsToUpdate.map(id => updateTransactionMutation.mutateAsync({ id, status: 'PENDENTE' })));
      setSelectedIds(new Set());
      toast.success(t('finances.batch_marked_unpaid', '{{count}} lançamentos marcados como pendentes', { count: idsToUpdate.length }));
    } catch (error) {
      toast.error(t('finances.error_update', { error: error.message }));
    }
  };

  const groupedFinances = useMemo(() => {
    const groups = {};
    filteredAndSortedFinances.forEach(item => {
      const date = item.payment_date || 'Sem Data';
      if (!groups[date]) groups[date] = [];
      groups[date].push(item);
    });
    return Object.entries(groups).sort(([a], [b]) => sortConfig.direction === 'asc' ? a.localeCompare(b) : b.localeCompare(a));
  }, [filteredAndSortedFinances, sortConfig.direction]);

  const flatItems = useMemo(() => {
    const list = [];
    groupedFinances.forEach(([dateStr, items]) => {
      list.push({
        type: 'header',
        id: `header-${dateStr}`,
        dateStr,
      });
      items.forEach((item) => {
        list.push({
          type: 'item',
          id: item.id,
          item,
        });
      });
    });
    return list;
  }, [groupedFinances]);

  const parentRef = useRef(null);

  const getItemKey = useCallback((index) => {
    return flatItems[index]?.id || index;
  }, [flatItems]);

  const rowVirtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => {
      const item = flatItems[index];
      if (item?.type === 'header') return 70;
      return isMobile ? 180 : 88;
    },
    overscan: 5,
    getItemKey,
    initialRect: { width: 1000, height: 800 },
  });

  const totalAmount = useMemo(() => {
    return filteredAndSortedFinances.reduce((acc, curr) => acc + Number(curr.amount), 0);
  }, [filteredAndSortedFinances]);

  const totalPendingAmount = useMemo(() => {
    return filteredAndSortedFinances
      .filter(item => item.status === 'PENDENTE')
      .reduce((acc, curr) => acc + Number(curr.amount), 0);
  }, [filteredAndSortedFinances]);

  const formatDate = (dateStr) => {
    if (dateStr === 'Sem Data') return dateStr;
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString(i18n.language, { day: '2-digit', month: 'long', year: 'numeric', weekday: 'long' });
  };

  const getDayShort = (dateStr) => {
    if (dateStr === 'Sem Data') return '--';
    return dateStr.split('-')[2];
  };

  function handleSendEmail(item) {
    if (notificationSettings?.skip_email_modal && notificationSettings?.recipient_email) {
      setSelectedItemForEmail(item);
      sendEmailToRecipient(notificationSettings.recipient_email, item);
      return;
    }
    setSelectedItemForEmail(item);
    setEmailModalOpen(true);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      
      {/* HEADER FILTERS */}
      <div className="glass-card" style={{ padding: isMobile ? '1rem' : '1rem 2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div className="tabs-container" style={{ marginBottom: 0, padding: '4px', background: 'var(--card-action-bg)' }}>
          <button className={`tab-btn ${activeView === 'resumo' ? 'active' : ''}`} onClick={() => setActiveView('resumo')}>{t('finances.tabs.summary', 'Dashboard')}</button>
          <button className={`tab-btn ${activeView === 'lista' ? 'active' : ''}`} onClick={() => setActiveView('lista')}>{t('finances.tabs.transactions', 'Movimentações')}</button>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', width: isMobile ? '100%' : 'auto', justifyContent: isMobile ? 'center' : 'flex-end' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'var(--card-action-bg)', padding: '4px', borderRadius: '14px', border: '1px solid var(--glass-border)' }}>
            <select 
              className="select-filter" 
              value={selectedYear} 
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              style={{ border: 'none', background: 'transparent', color: 'var(--text-main)', fontWeight: 700 }}
            >
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', background: 'var(--card-action-bg)', borderRadius: '14px', padding: '4px', border: '1px solid var(--glass-border)', flex: isMobile ? 1 : 'none' }}>
            <button className="icon-btn" style={{ padding: '8px', border: 'none' }} onClick={() => setSelectedMonth(prev => prev === 0 ? 11 : prev - 1)}><ChevronLeft size={18} /></button>
            <span style={{ flex: 1, minWidth: isMobile ? '0' : '100px', textAlign: 'center', fontWeight: 800, fontSize: '0.85rem', color: 'var(--text-main)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{months[selectedMonth]}</span>
            <button className="icon-btn" style={{ padding: '8px', border: 'none' }} onClick={() => setSelectedMonth(prev => prev === 11 ? 0 : prev + 1)}><ChevronRight size={18} /></button>
          </div>

          <button 
            className="btn-primary" 
            onClick={handleCopyMonth} 
            title={t('finances.copy_previous')} 
            style={{ height: '48px', width: '48px', padding: 0, borderRadius: '14px', background: 'rgba(99,102,241,0.1)', color: 'var(--primary)', border: '1px solid rgba(99,102,241,0.2)', boxShadow: 'none' }}
          >
            <Copy size={20} />
          </button>
        </div>
      </div>

      {activeView === 'resumo' ? (
        <SummaryDashboard user={user} isGeneral={false} month={selectedMonth} year={selectedYear} refreshKey={refreshKey} showValues={showValues} onToggleValues={onToggleValues} />
      ) : (
        <Motion.div 
          initial={{ opacity: 0, y: 10 }} 
          animate={{ opacity: 1, y: 0 }} 
          className="glass-card" 
          style={{ padding: isMobile ? '1.25rem' : '2.5rem' }}
        >
          {/* Sub Header - View Specific */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2.5rem', flexWrap: 'wrap', gap: '1.5rem' }}>
            <div className="tabs-container" style={{ padding: '4px', width: isMobile ? '100%' : 'auto', display: 'flex' }}>
              <button 
                className={`tab-btn ${activeTab === 'RECEITA' ? 'active' : ''}`} 
                onClick={() => setActiveTab('RECEITA')} 
                style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '8px',
                  flex: isMobile ? 1 : 'none',
                  justifyContent: isMobile ? 'center' : 'flex-start'
                }}
              >
                <div style={{ padding: '4px', background: activeTab === 'RECEITA' ? 'var(--success)' : 'var(--tabs-bg)', borderRadius: '6px', color: activeTab === 'RECEITA' ? 'white' : 'var(--success)' }}>
                  <ArrowUp size={14} /> 
                </div>
                {t('finances.revenues')}
              </button>
              <button 
                className={`tab-btn ${activeTab === 'DESPESA' ? 'active' : ''}`} 
                onClick={() => setActiveTab('DESPESA')} 
                style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '8px',
                  flex: isMobile ? 1 : 'none',
                  justifyContent: isMobile ? 'center' : 'flex-start'
                }}
              >
                <div style={{ padding: '4px', background: activeTab === 'DESPESA' ? 'var(--danger)' : 'var(--tabs-bg)', borderRadius: '6px', color: activeTab === 'DESPESA' ? 'white' : 'var(--danger)' }}>
                  <ArrowDown size={14} />
                </div>
                {t('finances.expenses')}
              </button>
            </div>

            <div style={{ display: 'flex', gap: '1rem', flex: 1, width: isMobile ? '100%' : 'auto', maxWidth: isMobile ? 'none' : '600px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <Search style={{ position: 'absolute', left: '1.25rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} size={18} />
                <input type="text" placeholder={t('finances.filter_description', 'Filtrar por descrição...')} className="glass-input" style={{ paddingLeft: '3.25rem', height: '48px', fontSize: '0.95rem', fontWeight: 600 }} value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
              </div>
              <button 
                className="icon-btn" 
                onClick={handleToggleSelectAll}
                title={allVisibleSelected ? t('finances.deselect_all', 'Deselecionar todos') : t('finances.select_all', 'Selecionar todos')}
                style={{ 
                  height: '48px', 
                  width: '48px', 
                  border: '1px solid var(--glass-border)', 
                  borderRadius: '14px', 
                  flexShrink: 0,
                  background: allVisibleSelected ? 'rgba(99, 102, 241, 0.15)' : 'transparent',
                  color: allVisibleSelected ? 'var(--primary)' : 'inherit'
                }}
              >
                <CheckCircle size={20} />
              </button>
              <button 
                className="icon-btn" 
                onClick={() => handleSort('amount')}
                title={t('finances.sort_by_value', 'Ordenar por valor')}
                style={{ height: '48px', width: '48px', border: '1px solid var(--glass-border)', borderRadius: '14px', flexShrink: 0 }}
              >
                <ArrowUpDown size={20} />
              </button>
            </div>
          </div>

          {/* Stats Bar */}
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: isMobile ? 'flex-start' : 'center', 
            marginBottom: '3rem', 
            padding: isMobile ? '1rem 1.25rem' : '1.5rem 2rem', 
            background: 'var(--card-action-bg)', 
            borderRadius: '24px', 
            border: '1px solid var(--glass-border)',
            flexDirection: isMobile ? 'column' : 'row',
            gap: '1.25rem'
          }}>
            <div>
              <h2 style={{ fontSize: isMobile ? '1.1rem' : '1.35rem', fontWeight: 900, margin: 0, letterSpacing: '-0.02em' }}>{activeTab === 'RECEITA' ? t('finances.revenue_flow', 'Fluxo de Receitas') : t('finances.expense_flow', 'Fluxo de Gastos')}</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.25rem' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontWeight: 600 }}>{t('finances.records_count', '{{count}} registros', { count: filteredAndSortedFinances.length })}</span>
                <div style={{ width: 4, height: 4, borderRadius: '50%', background: 'var(--text-muted)', opacity: 0.5 }} />
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontWeight: 600 }}>{months[selectedMonth]} {selectedYear}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: isMobile ? '1.5rem' : '2.5rem', flexWrap: 'wrap', textAlign: isMobile ? 'left' : 'right' }}>
              <div>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 800, textTransform: 'uppercase', display: 'block', letterSpacing: '0.05em', marginBottom: '0.25rem' }}>{t('finances.accumulated_total', 'Total Acumulado')}</span>
                <span style={{ fontSize: isMobile ? '1.5rem' : '1.85rem', fontWeight: 900, color: activeTab === 'RECEITA' ? 'var(--success)' : 'var(--danger)', letterSpacing: '-0.03em' }}>
                  {showValues ? `${t('common.currency_symbol', 'R$')} ${totalAmount.toLocaleString(i18n.language, { minimumFractionDigits: 2 })}` : `${t('common.currency_symbol', 'R$')} ••••••`}
                </span>
              </div>
              {activeTab === 'DESPESA' && (
                <div style={{ borderLeft: isMobile ? 'none' : '1px solid var(--glass-border)', paddingLeft: isMobile ? '0' : '2.5rem' }} data-testid="pending-total-card">
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 800, textTransform: 'uppercase', display: 'block', letterSpacing: '0.05em', marginBottom: '0.25rem' }}>{t('finances.to_pay', 'Total a Pagar')}</span>
                  <span style={{ fontSize: isMobile ? '1.5rem' : '1.85rem', fontWeight: 900, color: 'var(--pending)', letterSpacing: '-0.03em' }}>
                    {showValues ? `${t('common.currency_symbol', 'R$')} ${totalPendingAmount.toLocaleString(i18n.language, { minimumFractionDigits: 2 })}` : `${t('common.currency_symbol', 'R$')} ••••••`}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Transactions List Container */}
          <div 
            ref={parentRef}
            style={{ 
              position: 'relative',
              borderRadius: '24px',
              paddingRight: '6px'
            }}
          >
            {loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="skeleton" style={{ height: '80px', borderRadius: '20px' }} />
                ))}
              </div>
            ) : flatItems.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '5rem 2rem', background: 'var(--card-action-bg)', borderRadius: '32px', border: '2px dashed var(--glass-border)' }}>
                <div style={{ width: 80, height: 80, background: 'var(--tabs-bg)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.5rem' }}>
                   <Package size={40} style={{ opacity: 0.2 }} />
                </div>
                <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: '0 0 0.5rem 0' }}>{t('finances.no_records', 'Nenhum registro encontrado')}</h3>
                <p style={{ color: 'var(--text-muted)', fontWeight: 500, fontSize: '0.9rem' }}>{t('finances.adjust_filters', 'Tente ajustar seus filtros ou mude o período selecionado.')}</p>
              </div>
            ) : (
              <div
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const item = flatItems[virtualRow.index];
                  if (!item) return null;

                  if (item.type === 'header') {
                    return (
                      <div
                        key={item.id}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${virtualRow.start}px)`,
                          zIndex: 10,
                          background: 'var(--bg-card)',
                          padding: '0.75rem 1.5rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '1rem',
                          backdropFilter: 'blur(12px)',
                          borderBottom: '1px solid var(--glass-border)',
                          borderRadius: '20px',
                          marginBottom: '0.75rem',
                        }}
                      >
                        <div style={{ 
                          width: '44px', 
                          height: '44px', 
                          borderRadius: '12px', 
                          background: 'var(--stat-balance)', 
                          display: 'flex', 
                          alignItems: 'center', 
                          justifyContent: 'center', 
                          fontSize: '1.2rem', 
                          fontWeight: 900, 
                          color: 'var(--primary)', 
                          border: '1px solid rgba(99, 102, 241, 0.2)',
                          boxShadow: '0 4px 12px rgba(99, 102, 241, 0.1)'
                        }}>
                          {getDayShort(item.dateStr)}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          <span style={{ fontSize: '0.9rem', fontWeight: 800, textTransform: 'capitalize', color: 'var(--text-main)', letterSpacing: '-0.01em' }}>{formatDate(item.dateStr).split(',')[0]}</span>
                          <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>{formatDate(item.dateStr).split(',').slice(1).join(',')}</span>
                        </div>
                        <div style={{ flex: 1, height: '1px', background: 'linear-gradient(90deg, var(--glass-border), transparent)' }} />
                      </div>
                    );
                  }

                  const financeItem = item.item;
                  const meta = getCategoryMeta(financeItem.category);
                  const CategoryIcon = meta.icon;

                  return (
                    <div
                      key={item.id}
                      data-index={virtualRow.index}
                      ref={rowVirtualizer.measureElement}
                      data-testid={`finance-row-${financeItem.description}`}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start}px)`,
                        paddingBottom: '0.75rem',
                      }}
                    >
                      <div 
                        onClick={() => toggleSelectItem(financeItem.id)}
                        style={{ 
                          display: 'flex', 
                          flexDirection: isMobile ? 'column' : 'row',
                          alignItems: isMobile ? 'flex-start' : 'center', 
                          gap: isMobile ? '1rem' : '1.5rem', 
                          padding: isMobile ? '1.25rem' : '1.5rem 2rem', 
                          borderRadius: '24px', 
                          border: selectedIds.has(financeItem.id) ? '1px solid var(--primary)' : '1px solid var(--glass-border)',
                          background: selectedIds.has(financeItem.id) ? 'color-mix(in srgb, var(--primary) 8%, var(--card-action-bg))' : 'var(--card-action-bg)',
                          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                          cursor: 'pointer',
                          position: 'relative'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', width: '100%' }}>
                          <input
                            type="checkbox"
                            checked={selectedIds.has(financeItem.id)}
                            onChange={() => {}}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelectItem(financeItem.id);
                            }}
                            style={{
                              width: '18px',
                              height: '18px',
                              accentColor: 'var(--primary)',
                              cursor: 'pointer',
                              flexShrink: 0,
                            }}
                          />
                          <div style={{ 
                            width: isMobile ? '40px' : '48px', 
                            height: isMobile ? '40px' : '48px', 
                            borderRadius: '12px', 
                            background: `color-mix(in srgb, ${meta.color} 12%, transparent)`, 
                            color: meta.color,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: `1px solid color-mix(in srgb, ${meta.color} 20%, transparent)`,
                            flexShrink: 0
                          }}>
                            <CategoryIcon size={isMobile ? 20 : 24} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 800, fontSize: isMobile ? '0.95rem' : '1rem', color: 'var(--text-main)', letterSpacing: '-0.01em', lineHeight: 1.2 }}>{financeItem.description}</span>
                              {financeItem.credit_card && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: 'rgba(99, 102, 241, 0.1)', padding: '2px 8px', borderRadius: '6px', border: '1px solid rgba(99, 102, 241, 0.2)' }}>
                                  <CreditCard size={10} color="var(--primary)" />
                                  <span style={{ fontSize: '9px', color: 'var(--primary)', fontWeight: 800 }}>CARD</span>
                                </div>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                              <div className="cat-chip" style={{ '--cat-color': meta.color, fontSize: '10px', padding: '2px 8px' }}>
                                {financeItem.category}
                              </div>
                              {activeTab === 'DESPESA' && financeItem.paid_by && (
                                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                                  <User size={12} style={{ opacity: 0.6 }} /> {financeItem.paid_by}
                                </span>
                              )}
                            </div>
                          </div>
                          
                          {isMobile && (
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div style={{ fontWeight: 900, fontSize: '1rem', color: activeTab === 'RECEITA' ? 'var(--success)' : 'var(--text-main)', letterSpacing: '-0.02em' }}>
                                {showValues ? `${activeTab === 'RECEITA' ? '+' : '-'} ${t('common.currency_symbol', 'R$')} ${Number(financeItem.amount).toLocaleString(i18n.language, { minimumFractionDigits: 2 })}` : `${t('common.currency_symbol', 'R$')} ••••••`}
                              </div>
                              <div className={`status-badge ${financeItem.status === 'PAGO' ? 'paid' : 'pending'}`} style={{ marginTop: '0.25rem', fontSize: '9px', padding: '2px 8px' }}>
                                {financeItem.status === 'PAGO' ? t('finances.status_paid', 'PAGO') : t('finances.status_pending', 'PENDENTE')}
                              </div>
                            </div>
                          )}
                        </div>

                        {!isMobile && (
                          <>
                            <div style={{ textAlign: 'right', minWidth: '130px' }}>
                              <div style={{ fontWeight: 900, fontSize: '1.25rem', color: activeTab === 'RECEITA' ? 'var(--success)' : 'var(--text-main)', letterSpacing: '-0.02em' }}>
                                {showValues ? `${activeTab === 'RECEITA' ? '+' : '-'} ${t('common.currency_symbol', 'R$')} ${Number(financeItem.amount).toLocaleString(i18n.language, { minimumFractionDigits: 2 })}` : `${t('common.currency_symbol', 'R$')} ••••••`}
                              </div>
                              <Motion.span 
                                whileHover={{ scale: 1.05 }}
                                whileTap={{ scale: 0.95 }}
                                className={`status-badge ${financeItem.status === 'PAGO' ? 'paid' : 'pending'}`} 
                                onClick={(e) => { e.stopPropagation(); financeItem.status === 'PENDENTE' && handleMarkAsPaid(financeItem.id); }}
                                style={{ 
                                  cursor: financeItem.status === 'PENDENTE' ? 'pointer' : 'default', 
                                  marginTop: '0.5rem', 
                                  fontSize: '10px',
                                  padding: '4px 10px',
                                  fontWeight: 800,
                                  letterSpacing: '0.02em'
                                }}
                              >
                                {financeItem.status === 'PAGO' ? <CheckCircle size={12} /> : <XCircle size={12} />}
                                {financeItem.status === 'PAGO' ? t('finances.status_paid', 'PAGO') : t('finances.status_pending', 'PENDENTE')}
                              </Motion.span>
                            </div>

                            <div style={{ display: 'flex', gap: '0.5rem', paddingLeft: '1rem', borderLeft: '1px solid var(--glass-border)', zIndex: 2 }}>
                              <button className="action-btn" onClick={(e) => { e.stopPropagation(); handleSendEmail(financeItem); }} title={t('finances.send_email', 'Enviar E-mail')} style={{ color: financeItem.email_sent ? 'var(--primary)' : 'var(--text-muted)' }}><Send size={18} /></button>
                              {financeItem.status === 'PENDENTE' && (
                                <button className="action-btn success" onClick={(e) => { e.stopPropagation(); handleMarkAsPaid(financeItem.id); }} title={t('finances.mark_as_paid', 'Marcar como Pago')} style={{ color: 'var(--success)' }}><CheckCircle size={18} /></button>
                              )}
                              <button className="action-btn" onClick={(e) => { e.stopPropagation(); onEdit(financeItem); }} title={t('common.edit')}><Edit2 size={18} /></button>
                              <button className="action-btn danger" onClick={(e) => { e.stopPropagation(); handleDelete(financeItem.id); }} title={t('common.delete')}><Trash2 size={18} /></button>
                            </div>
                          </>
                        )}

                        {isMobile && (
                          <div style={{ display: 'flex', gap: '0.75rem', width: '100%', paddingTop: '1rem', borderTop: '1px solid var(--glass-border)', justifyContent: 'space-between', alignItems: 'center', zIndex: 2 }}>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                              <button className="action-btn" onClick={(e) => { e.stopPropagation(); handleSendEmail(financeItem); }} style={{ color: financeItem.email_sent ? 'var(--primary)' : 'var(--text-muted)' }}><Send size={16} /></button>
                              <button className="action-btn" onClick={(e) => { e.stopPropagation(); onEdit(financeItem); }}><Edit2 size={16} /></button>
                              <button className="action-btn danger" onClick={(e) => { e.stopPropagation(); handleDelete(financeItem.id); }}><Trash2 size={16} /></button>
                            </div>
                            {financeItem.status === 'PENDENTE' && (
                              <button 
                                onClick={(e) => { e.stopPropagation(); handleMarkAsPaid(financeItem.id); }}
                                className="action-btn success"
                                style={{ 
                                  background: 'var(--success)', 
                                  color: 'white', 
                                  borderRadius: '10px', 
                                  padding: '8px',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.2)'
                                }}
                                title={t('finances.pay_now', 'Pagar Agora')}
                              >
                                <CheckCircle size={20} />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Motion.div>
      )}

      {/* Email Selection Modal - Refactored */}
      <AnimatePresence>
        {isEmailModalOpen && (
          <Motion.div 
            initial={{ opacity: 0 }} 
            animate={{ opacity: 1 }} 
            exit={{ opacity: 0 }}
            className="modal-overlay" 
            onClick={() => setEmailModalOpen(false)}
            style={{ zIndex: 1001 }}
          >
            <Motion.div 
              initial={{ scale: 0.95, y: 20 }} 
              animate={{ scale: 1, y: 0 }} 
              exit={{ scale: 0.95, y: 20 }}
              className="modal-content glass-card" 
              onClick={e => e.stopPropagation()} 
              style={{ maxWidth: '450px', padding: '2.5rem' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                   <div style={{ padding: '0.5rem', background: 'rgba(99, 102, 241, 0.1)', borderRadius: '12px', color: 'var(--primary)' }}>
                      <Mail size={24} />
                   </div>
                   <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 900, letterSpacing: '-0.02em' }}>{t('finances.send_receipt', 'Enviar Comprovante')}</h3>
                </div>
                <button className="icon-btn" onClick={() => setEmailModalOpen(false)}><X size={20} /></button>
              </div>

              <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '2rem', fontWeight: 500 }}>{t('finances.select_recipient', 'Selecione o responsável que deve receber os detalhes desta transação via e-mail.')}</p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {responsibles.map(resp => (
                  <Motion.button 
                    key={resp.id} 
                    whileHover={{ scale: 1.02, background: 'var(--card-action-bg)' }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => sendEmailToRecipient(resp.email)} 
                    disabled={emailLoading || !resp.email} 
                    style={{ 
                      display: 'flex', 
                      alignItems: 'center', 
                      gap: '1.25rem', 
                      padding: '1.25rem', 
                      background: 'var(--card-action-bg)',
                      borderRadius: '20px',
                      border: '1px solid var(--glass-border)', 
                      textAlign: 'left', 
                      cursor: 'pointer', 
                      opacity: resp.email ? 1 : 0.5,
                      width: '100%',
                      color: 'inherit'
                    }}
                  >
                    <div style={{ width: 44, height: 44, borderRadius: '12px', background: resp.is_main ? 'rgba(99,102,241,0.1)' : 'var(--tabs-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: resp.is_main ? 'var(--primary)' : 'var(--text-muted)' }}>
                      <User size={22} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 800, fontSize: '1rem', margin: 0, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        {resp.name}
                        {resp.is_main && <span style={{ fontSize: '9px', background: 'var(--primary)', color: 'white', padding: '1px 6px', borderRadius: '4px', fontWeight: 900 }}>{t('finances.settings.main_label', 'FIXO')}</span>}
                      </div>
                      <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0.2rem 0 0 0', fontWeight: 500 }}>{resp.email || t('finances.settings.no_email', 'Sem e-mail cadastrado')}</p>
                    </div>
                    <ChevronRight size={18} style={{ opacity: 0.3 }} />
                  </Motion.button>
                ))}
              </div>
              
              {emailLoading && (
                <Motion.div 
                  initial={{ opacity: 0 }} 
                  animate={{ opacity: 1 }}
                  style={{ marginTop: '2rem', textAlign: 'center', color: 'var(--primary)', fontSize: '0.9rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem' }}
                >
                  <div className="spinner" style={{ width: 16, height: 16, border: '2px solid rgba(99,102,241,0.2)', borderTopColor: 'var(--primary)', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
                  {t('finances.sending', 'Processando envio...')}
                </Motion.div>
              )}
            </Motion.div>
          </Motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedIds.size > 0 && (
          <Motion.div
            initial={{ opacity: 0, y: 100, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 100, x: '-50%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 350 }}
            style={{
              position: 'fixed',
              bottom: '2rem',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 1000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '1.5rem',
              padding: '0.8rem 1.5rem',
              borderRadius: '20px',
              background: 'rgba(15, 23, 42, 0.85)',
              backdropFilter: 'blur(20px)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: '0 20px 40px rgba(0, 0, 0, 0.4)',
              width: 'max-content',
              maxWidth: '90vw',
              flexDirection: isMobile ? 'column' : 'row',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', width: isMobile ? '100%' : 'auto', justifyContent: isMobile ? 'space-between' : 'flex-start' }}>
              <span style={{ color: 'white', fontWeight: 800, fontSize: '0.85rem', whiteSpace: 'nowrap' }}>
                {selectedIds.size} {selectedIds.size === 1 ? t('finances.item_selected', 'selecionado') : t('finances.items_selected', 'selecionados')}
              </span>
              <button 
                onClick={() => setSelectedIds(new Set())}
                style={{
                  background: 'rgba(255, 255, 255, 0.1)',
                  border: 'none',
                  color: '#94a3b8',
                  borderRadius: '50%',
                  width: '24px',
                  height: '24px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'background 0.2s',
                }}
              >
                <X size={14} />
              </button>
            </div>
            
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                onClick={handleBatchMarkAsPaid}
                className="btn-primary"
                style={{
                  padding: '0.5rem 1rem',
                  fontSize: '0.8rem',
                  borderRadius: '10px',
                  height: 'auto',
                  background: 'var(--success)',
                  borderColor: 'rgba(16, 185, 129, 0.2)',
                  boxShadow: 'none',
                  fontWeight: 800,
                }}
              >
                {t('finances.mark_paid', 'Marcar Pago')}
              </button>
              <button
                onClick={handleBatchMarkAsUnpaid}
                className="btn-primary"
                style={{
                  padding: '0.5rem 1rem',
                  fontSize: '0.8rem',
                  borderRadius: '10px',
                  height: 'auto',
                  background: 'var(--pending)',
                  borderColor: 'rgba(245, 158, 11, 0.2)',
                  boxShadow: 'none',
                  fontWeight: 800,
                  color: 'white',
                }}
              >
                {t('finances.mark_unpaid', 'Marcar Pendente')}
              </button>
              <button
                onClick={handleBatchDelete}
                className="btn-primary"
                style={{
                  padding: '0.5rem 1rem',
                  fontSize: '0.8rem',
                  borderRadius: '10px',
                  height: 'auto',
                  background: 'var(--danger)',
                  borderColor: 'rgba(239, 68, 68, 0.2)',
                  boxShadow: 'none',
                  fontWeight: 800,
                }}
              >
                {t('finances.delete_selected', 'Excluir Selecionados')}
              </button>
            </div>
          </Motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

