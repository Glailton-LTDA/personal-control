import { NotificationDefaultsContext } from '../lib/notificationDefaults';
import { useNotificationPreferences } from '../hooks/useNotificationPreferences';
import { NOTIFICATION_DEFAULTS, NOTIFICATION_PREFERENCE_FIELDS, normalizeNotificationPreferences, notificationPreferencesKey } from '../lib/notificationPreferences';
import useVisibleViewport from '../hooks/useVisibleViewport';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion as Motion, AnimatePresence } from 'framer-motion';
import {
  TrendingUp,
  Plane,
  Wrench,
  Settings,
  LogOut,
  Plus,
  BarChart2,
  DollarSign,
  Car,
  Sun,
  Moon,
  Menu,
  X,
  ChevronLeft,
  ChevronDown,
  Eye,
  EyeOff,
  Calendar,
  Globe,
  PieChart,
  ShieldCheck,
  List,
  LayoutGrid,
  ChevronRight,
  Coins,
  Bell,
  Search,
  User,
  Shield,
  HelpCircle,
  FileText,
  Mail,
  Smartphone,
  Check,
  Filter,
  Wallet,
  Receipt,
  CreditCard,
  Target,
  Music as MusicIcon,
  Upload,
  MessageCircle,
  HeartPulse,
  RefreshCw
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
const FinanceList = React.lazy(() => import('./Finance/FinanceList'));
const SummaryDashboard = React.lazy(() => import('./Finance/SummaryDashboard'));
const FinanceSettings = React.lazy(() => import('./Finance/FinanceSettings'));
const TransactionModal = React.lazy(() => import('./Finance/TransactionModal'));
const SettingsView = React.lazy(() => import('./Settings'));
const SyncCenter = React.lazy(() => import('./SyncCenter'));
const MyCars = React.lazy(() => import('./MyCars/MyCars'));
const Investments = React.lazy(() => import('./Investments/Investments'));
import Trips from './Trips/Trips';
const CustomLists = React.lazy(() => import('./CustomLists/CustomLists'));
const MarkdownNotes = React.lazy(() => import('./CustomLists/MarkdownNotes'));
// Keep offline-capable modules in the authenticated shell so cached data stays usable offline.
import Music from './Music/Music';
import MinhasFinancas from './MinhasFinancas/MinhasFinancas';
import Launchpad from './Launchpad';
const MyDay = React.lazy(() => import('./MyDay/MyDay'));
import { useMyDayInvalidation } from '../hooks/useMyDay';
const HealthGuide = React.lazy(() => import('./Health/HealthGuide'));
import NotificationCenter from './Notifications/NotificationCenter';
import Footer from './Footer';
import { useRouter, parsePath } from '../hooks/useRouter';

const defaultMenuItems = [
  { id: 'launchpad', icon: LayoutGrid, key: 'launchpad' },
  { id: 'myday', icon: Calendar, key: 'myday' },
  { id: 'finances', icon: Coins, key: 'finances' },
  { id: 'minhasfinancas', icon: Wallet, key: 'minhasfinancas' },
  { id: 'cars', icon: Car, key: 'cars' },
  { id: 'investments', icon: TrendingUp, key: 'investments' },
  { id: 'trips', icon: Plane, key: 'trips' },
  { id: 'lists', icon: List, key: 'lists' },
  { id: 'music', icon: MusicIcon, key: 'music' },
  { id: 'health', icon: HeartPulse, key: 'health' },
  { id: 'settings', icon: Settings, key: 'settings' },
];

const moduleSubItems = {
  finances: [
    { tab: 'finances/dashboard', icon: BarChart2, key: 'dashboard' },
    { tab: 'finances/transactions', icon: DollarSign, key: 'transactions' },
    { tab: 'finances/settings', icon: Settings, key: 'settings' },
  ],
  minhasfinancas: [
    { tab: 'minhasfinancas', icon: BarChart2, key: 'resumo' },
    { tab: 'minhasfinancas/accounts', icon: Wallet, key: 'accounts' },
    { tab: 'minhasfinancas/cards', icon: CreditCard, key: 'cards' },
    { tab: 'minhasfinancas/reports', icon: FileText, key: 'reports' },
    { tab: 'minhasfinancas/goals', icon: Target, key: 'goals' },
    { tab: 'minhasfinancas/budgets', icon: PieChart, key: 'budgets' },
    { tab: 'minhasfinancas/import', icon: Upload, key: 'import' },
    { tab: 'minhasfinancas/felix', icon: MessageCircle, key: 'felix' },
    { tab: 'minhasfinancas/transactions', icon: DollarSign, key: 'transactions' },
    { tab: 'minhasfinancas/statement', icon: Receipt, key: 'statement' },
    { tab: 'minhasfinancas/settings', icon: Settings, key: 'settings' },
  ],
  cars: [
    { tab: 'cars/list', icon: Car, key: 'my_cars' },
    { tab: 'cars/settings', icon: Settings, key: 'settings' }
  ],
  investments: [
    { tab: 'investments/dashboard', icon: BarChart2, key: 'dashboard' },
    { tab: 'investments/list', icon: DollarSign, key: 'investment_sheet' },
    { tab: 'investments/settings', icon: Settings, key: 'settings' }
  ],
  trips: [
    { tab: 'trips/list', icon: Globe, key: 'list' },
    { tab: 'trips/itinerary', icon: Calendar, key: 'itineraries' },
    { tab: 'trips/stats', icon: PieChart, key: 'my_journey' },
    { tab: 'trips/settings', icon: Settings, key: 'trip_settings' }
  ],
  lists: [
    { tab: 'lists/manager', icon: List, key: 'manage_lists' },
    { tab: 'lists/notes', icon: FileText, key: 'notes' },
    { tab: 'lists/settings', icon: Settings, key: 'settings' }
  ],
  music: [
    { tab: 'music/repertoire', icon: MusicIcon, key: 'repertoire' },
    { tab: 'music/setlists', icon: List, key: 'setlists' },
    { tab: 'music/settings', icon: Settings, key: 'settings' }
  ],
  settings: [
    { tab: 'settings/general', icon: Settings, key: 'general' },
    { tab: 'settings/security', icon: ShieldCheck, key: 'security' },
    { tab: 'settings/sync', icon: RefreshCw, key: 'sync' }
  ]
};

const getModuleInitialTab = (id) => {
  if (id === 'launchpad') return 'launchpad';
  if (id === 'finances') return 'finances/dashboard';
  if (id === 'minhasfinancas') return 'minhasfinancas';
  if (id === 'cars') return 'cars/list';
  if (id === 'investments') return 'investments/dashboard';
  if (id === 'trips') return 'trips/list';
  if (id === 'lists') return 'lists/manager';
  if (id === 'music') return 'music/repertoire';
  if (id === 'health') return 'health/today';
  if (id === 'settings') return 'settings/general';
  return id;
};

export default function Dashboard({ user }) {
  useVisibleViewport();
  const { t } = useTranslation();
  const menuClient = useQueryClient();
  const notificationPreferences = useNotificationPreferences(user?.id, false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useMyDayInvalidation(user?.id);
  const { currentPath: activeTab, navigate: routerNavigate } = useRouter('launchpad');
  const activeRoute = parsePath(activeTab);
  const { screen: mfScreen, params: mfParams } = activeRoute.module === 'minhasfinancas'
    ? activeRoute
    : { screen: null, params: {} };
  const mfDetailId = mfParams.id ?? null;
  const mfGroupId = mfParams.groupId ?? null;
  const mfChartId = mfParams.chart ?? null;
  const mfChartGrouping = mfParams.grouping ?? null;
  const mfChartCategory = mfParams.category ?? null;
  const [menuReady, setMenuReady] = useState(false);
  const [isDrawerOpen, setDrawerOpen] = useState(false);
  const [isModalOpen, setModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('personal-control-theme') || 'dark';
  });
  const [expandedSections] = useState(() => {
    const saved = localStorage.getItem('personal-control-expanded-sections');
    return saved ? JSON.parse(saved) : {
      finances: true,
      cars: false,
      investments: false,
      trips: false,
      lists: false,
      settings: false,
    };
  });
  const [showValues, setShowValues] = useState(() => {
    const saved = localStorage.getItem('personal-control-show-values');
    return saved !== null ? saved === 'true' : true;
  });
  const [visibleModules, setVisibleModules] = useState(() => {
    const saved = localStorage.getItem('personal-control-visible-modules');
    if (!saved) return defaultMenuItems.map(i => i.id);
    const visible = JSON.parse(saved);
    const priorOrder = JSON.parse(localStorage.getItem('personal-control-menu-order') || '[]');
    return [...new Set([...visible, ...(!priorOrder.includes('health') ? ['health'] : []), ...(!priorOrder.includes('myday') ? ['myday'] : [])])];
  });
  const [menuOrder, setMenuOrder] = useState(() => {
    const saved = localStorage.getItem('personal-control-menu-order');
    const savedOrder = saved ? JSON.parse(saved) : defaultMenuItems.map(i => i.id);

    // Ensure new items in defaultMenuItems are added to the order
    const currentIds = defaultMenuItems.map(i => i.id);
    const mergedOrder = [...savedOrder];

    currentIds.forEach(id => {
      if (!mergedOrder.includes(id)) {
        mergedOrder.push(id);
      }
    });

    // Remove ids that are no longer in defaultMenuItems
    return mergedOrder.filter(id => currentIds.includes(id));
  });
  const drawerRef = useRef(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [isTablet, setIsTablet] = useState(window.innerWidth >= 768 && window.innerWidth < 1024);
  const [isBottomSheetOpen, setBottomSheetOpen] = useState(false);
  const [isSidebarExpanded, setSidebarExpanded] = useState(false);

  const navigate = useCallback((tab) => {
    routerNavigate(tab);
    setDrawerOpen(false);
    setBottomSheetOpen(false);
    setSidebarExpanded(false);
  }, [routerNavigate]);

  const handleNavClick = useCallback((e, tab) => {
    if (!e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      navigate(tab);
    }
  }, [navigate]);

  const handleTabletNavClick = useCallback((e, tab) => {
    if (!isSidebarExpanded) {
      e.preventDefault();
      e.stopPropagation();
      setSidebarExpanded(true);
    } else {
      handleNavClick(e, tab);
    }
  }, [isSidebarExpanded, handleNavClick]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
      setIsTablet(window.innerWidth >= 768 && window.innerWidth < 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const menuItems = menuOrder.map(id => defaultMenuItems.find(i => i.id === id)).filter(Boolean);

  useEffect(() => {
    localStorage.setItem('personal-control-menu-order', JSON.stringify(menuOrder));
  }, [menuOrder]);

  useEffect(() => {
    localStorage.setItem('personal-control-show-values', showValues);
  }, [showValues]);

  useEffect(() => {
    localStorage.setItem('personal-control-visible-modules', JSON.stringify(visibleModules));
  }, [visibleModules]);

  useEffect(() => {
    localStorage.setItem('personal-control-expanded-sections', JSON.stringify(expandedSections));
  }, [expandedSections]);

  const triggerRefresh = () => setRefreshKey(prev => prev + 1);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('personal-control-theme', theme);
  }, [theme]);

  const fetchMenuOrder = useCallback(async () => {
    try {
      const data = await menuClient.fetchQuery({
        queryKey: ['shell-menu', user.id], staleTime: 0, retry: false,
        queryFn: async () => {
          const { data, error } = await supabase.from('notification_settings')
            .select(`menu_order, visible_modules,${NOTIFICATION_PREFERENCE_FIELDS}`).eq('user_id', user.id).maybeSingle();
          if (error) throw error;
          return data;
        },
      });

      if (!mounted.current) return;
      menuClient.setQueryData(notificationPreferencesKey(user.id), normalizeNotificationPreferences(data));
      if (data?.menu_order) {
        // Ensure new items in defaultMenuItems are added even to data from Supabase
        const currentIds = defaultMenuItems.map(i => i.id);
        const mergedOrder = [...data.menu_order];

        currentIds.forEach(id => {
          if (!mergedOrder.includes(id)) {
            mergedOrder.push(id);
          }
        });

        // Filter out invalid IDs
        const finalOrder = mergedOrder.filter(id => currentIds.includes(id));
        setMenuOrder(finalOrder);
      }

      if (data?.visible_modules) {
        const currentVisible = new Set(data.visible_modules);
        currentVisible.add('launchpad');
        currentVisible.add('settings');
        if (!data.menu_order?.includes('health')) currentVisible.add('health');
        if (!data.menu_order?.includes('myday')) currentVisible.add('myday');
        setVisibleModules(Array.from(currentVisible));
      }
    } catch {
      // Preserve cached preferences when the settings request fails.
    } finally {
      if (mounted.current) setMenuReady(true);
    }
  }, [menuClient, user.id]);

  const fetchInvitations = useCallback(async () => {
    if (!user) return;
    // invitationCount logic removed as it was only for legacy sidebar
  }, [user]);

  useEffect(() => {
    if (user) {
      fetchInvitations();
      fetchMenuOrder();
    }
  }, [user, refreshKey, fetchInvitations, fetchMenuOrder]);

  // Close drawer when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (isDrawerOpen && drawerRef.current && !drawerRef.current.contains(e.target)) {
        setDrawerOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isDrawerOpen]);

  useEffect(() => {
    const handleNavigate = (e) => {
      if (e.detail?.tripId) {
        localStorage.setItem('pc_selected_trip_v1', e.detail.tripId);
      }
      // Força o refresh para garantir que o componente Trips remonte 
      // mesmo que já estejamos em uma aba de trips, evitando de-sync do currentView
      triggerRefresh();
      navigate('trips/itinerary');
    };

    const handleSetTab = (e) => {
      if (e.detail?.tab) navigate(e.detail.tab);
    };

    window.addEventListener('navigate-to-itinerary', handleNavigate);
    window.addEventListener('set-active-tab', handleSetTab);

    return () => {
      window.removeEventListener('navigate-to-itinerary', handleNavigate);
      window.removeEventListener('set-active-tab', handleSetTab);
    };
  }, [navigate]);

  const toggleTheme = () => setTheme(prev => prev === 'dark' ? 'light' : 'dark');

  return (
    <NotificationDefaultsContext.Provider value={{userId:user.id,ready:menuReady,data:notificationPreferences.data || NOTIFICATION_DEFAULTS}}>
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', background: 'var(--bg-dark)', width: '100%' }}>

      {/* ── Main Header ── */}
      <header className="main-header" style={{
        height: isMobile ? '60px' : '70px',
        background: 'var(--bg-card)',
        backdropFilter: 'blur(12px)',
        borderBottom: '1px solid var(--glass-border)',
        display: 'flex',
        alignItems: 'center',
        padding: isMobile ? '0 1rem' : '0 2rem',
        justifyContent: 'space-between',
        position: 'sticky',
        top: 0,
        zIndex: 100
      }}>
        {/* Brand/Logo */}
        <a
          href="/launchpad"
          onClick={(e) => handleNavClick(e, 'launchpad')}
          style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', cursor: 'pointer', textDecoration: 'none', flexShrink: 0 }}
        >
          <div style={{ width: 38, height: 38, background: 'var(--primary)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 15px var(--primary)' }}>
            <LayoutGrid color="white" size={24} />
          </div>
          {!isMobile && (
            <span style={{ fontWeight: 900, fontSize: '1.25rem', letterSpacing: '-0.03em', color: 'var(--text-main)' }}>
              Personal Control
            </span>
          )}
        </a>

        {/* Primary Nav (Desktop only) */}
        {!isMobile && !isTablet && (
          <nav style={{ display: 'flex', gap: '0.5rem', flex: 1, justifyContent: 'safe center', overflowX: 'auto', scrollbarWidth: 'none', padding: '0 1rem' }}>
            {menuItems.filter(item => visibleModules.includes(item.id)).map(item => {
              const isActive = parsePath(activeTab).module === item.id;
              const targetTab = getModuleInitialTab(item.id);
              return (
                <a
                  key={item.id}
                  href={`/${targetTab}`}
                  data-testid={`sidebar-group-${item.id}`}
                  onClick={(e) => handleNavClick(e, targetTab)}
                  style={{
                    padding: '0.5rem 1rem',
                    background: isActive ? 'var(--primary)' : 'transparent',
                    border: 'none',
                    borderRadius: '8px',
                    color: isActive ? 'white' : 'var(--text-muted)',
                    fontWeight: isActive ? 600 : 500,
                    fontSize: '0.9rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.6rem',
                    transition: 'all 0.2s',
                    whiteSpace: 'nowrap',
                    textDecoration: 'none',
                    flexShrink: 0
                  }}
                >
                  <item.icon size={18} />
                  <span className="hide-mobile">{t(`nav.${item.id}`)}</span>
                </a>
              );
            })}
          </nav>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? '0.75rem' : '1.5rem', flexShrink: 0 }}>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <NotificationCenter preferences={notificationPreferences.data || (menuReady ? NOTIFICATION_DEFAULTS : null)} key={user?.id} user={user} navigate={navigate} showValues={showValues} />
            <button className="icon-btn" onClick={() => setShowValues(!showValues)} title={showValues ? t('dashboard.hide_values') : t('dashboard.show_values')}>
              {showValues ? <Eye size={18} /> : <EyeOff size={18} />}
            </button>
            <button className="icon-btn" onClick={toggleTheme} title={t('dashboard.toggle_theme')}>
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', paddingLeft: isMobile ? '0.5rem' : '1rem', borderLeft: '1px solid var(--glass-border)' }}>
            {!isMobile && (
              <div style={{ textAlign: 'right' }}>
                <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)' }}>{user?.email?.split('@')[0]}</p>
              </div>
            )}
            <div
              onClick={() => supabase.auth.signOut()}
              style={{ width: 35, height: 35, borderRadius: '10px', background: 'linear-gradient(135deg, var(--primary), #818cf8)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 800, fontSize: '0.9rem' }}>
              {user?.email?.[0]?.toUpperCase()}
            </div>
          </div>
        </div>
      </header>

      {/* ── Tablet Left Sidebar ── */}
      {isTablet && (
        <aside className={`tablet-sidebar ${isSidebarExpanded ? 'expanded' : ''}`} onClick={() => setSidebarExpanded(!isSidebarExpanded)}>
          {menuItems.filter(item => visibleModules.includes(item.id)).map(item => {
            const isActive = parsePath(activeTab).module === item.id;
            const targetTab = getModuleInitialTab(item.id);
            return (
              <a
                key={item.id}
                href={`/${targetTab}`}
                className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
                onClick={(e) => handleTabletNavClick(e, targetTab)}
                title={t(`nav.${item.id}`)}
              >
                <item.icon size={22} />
                <span>{t(`nav.${item.id}`)}</span>
              </a>
            );
          })}
        </aside>
      )}

      {/* ── Mobile Bottom Navigation ── */}
      {isMobile && (
        <nav className="bottom-nav">
          {(() => {
            const activeMenuItems = menuItems.filter(item => visibleModules.includes(item.id));
            const maxDirectItems = 5;
            const showMoreButton = activeMenuItems.length > maxDirectItems;
            const directItems = showMoreButton ? activeMenuItems.slice(0, 4) : activeMenuItems;

            return (
              <>
                {directItems.map(item => {
                  const isActive = parsePath(activeTab).module === item.id;
                  const targetTab = getModuleInitialTab(item.id);
                  return (
                    <a
                      key={item.id}
                      href={`/${targetTab}`}
                      className={`bottom-nav-item ${isActive ? 'active' : ''}`}
                      data-module={item.id}
                      onClick={(e) => handleNavClick(e, targetTab)}
                    >
                      <item.icon size={20} />
                      <span>{t(`nav.${item.id}`)}</span>
                    </a>
                  );
                })}
                {showMoreButton && (
                  <button
                    className="bottom-nav-item"
                    style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                    onClick={() => setBottomSheetOpen(true)}
                  >
                    <Menu size={20} />
                    <span>{t('nav.more') || 'Mais'}</span>
                  </button>
                )}
              </>
            );
          })()}
        </nav>
      )}

      {/* ── Mobile Bottom Sheet Drawer ── */}
      <AnimatePresence>
        {isMobile && isBottomSheetOpen && (
          <>
            <Motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="bottom-sheet-overlay"
              onClick={() => setBottomSheetOpen(false)}
              style={{ zIndex: 200 }}
            />
            <Motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="bottom-sheet"
              style={{ zIndex: 201 }}
            >
              <div className="bottom-sheet-header">
                <span className="bottom-sheet-title">{t('nav.modules') || t('nav.more') || 'Módulos'}</span>
                <button className="bottom-sheet-close" onClick={() => setBottomSheetOpen(false)}>
                  <X size={20} />
                </button>
              </div>
              <div className="bottom-sheet-grid">
                {menuItems.filter(item => visibleModules.includes(item.id)).slice(4).map(item => {
                  const isActive = parsePath(activeTab).module === item.id;
                  const targetTab = getModuleInitialTab(item.id);
                  return (
                    <a
                      key={item.id}
                      href={`/${targetTab}`}
                      className={`bottom-sheet-item ${isActive ? 'active' : ''}`}
                      onClick={(e) => handleNavClick(e, targetTab)}
                    >
                      <item.icon size={24} />
                      <span>{t(`nav.${item.id}`)}</span>
                    </a>
                  );
                })}
              </div>
            </Motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ── Contextual Sub-Header ── */}
      {activeTab !== 'launchpad' && (
        <div data-testid="sub-header" className="sub-header-container" style={{
          height: isMobile ? '50px' : '60px',
          background: 'var(--bg-card)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid var(--glass-border)',
          display: 'flex',
          alignItems: 'center',
          padding: isMobile ? '0 1rem' : '0 2rem',
          overflowX: 'auto',
          scrollbarWidth: 'none',
          gap: isMobile ? '1.5rem' : '2rem'
        }}>
          <div data-testid="header-title" style={{
            fontSize: isMobile ? '0.75rem' : '0.85rem',
            fontWeight: 800,
            color: 'var(--text-main)',
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            paddingRight: isMobile ? '1rem' : '2rem',
            borderRight: '1px solid var(--glass-border)',
            display: 'flex',
            alignItems: 'center',
            height: '30px',
            whiteSpace: 'nowrap',
            flexShrink: 0
          }}>
            <span data-testid="sub-header-title-text">
              {activeTab.startsWith('myday') ? t('nav.myday') :
                activeTab.startsWith('finances') ? t('nav.finances') :
                activeTab.startsWith('minhasfinancas') ? t('nav.minhasfinancas') :
                activeTab.startsWith('cars') ? t('nav.cars') :
                activeTab.startsWith('investments') ? t('nav.investments') :
                activeTab.startsWith('trips') ? t('nav.trips') :
                activeTab.startsWith('lists') ? t('nav.lists') :
                activeTab.startsWith('music') ? t('nav.music') :
                activeTab.startsWith('health') ? t('nav.health') :
                activeTab.startsWith('settings') ? t('nav.settings') : ''}
            </span>
          </div>
          {(() => {
            const { module: currentModule } = parsePath(activeTab);
            const subItems = moduleSubItems[currentModule] || [];
            return (
              <div style={{ display: 'flex', gap: '2rem' }}>
                {subItems.map(item => {
                  const isSubActive =
                    activeTab === item.tab ||
                    (item.tab.includes('/') && activeTab.startsWith(`${item.tab}/`)) ||
                    (item.tab === 'minhasfinancas' &&
                      (activeTab === 'minhasfinancas/resumo' ||
                        activeTab.startsWith('minhasfinancas/resumo/')));
                  return (
                  <a
                    key={item.tab}
                    href={`/${item.tab}`}
                    data-testid={`sidebar-sub-item-${item.tab.replace('/', '-')}`}
                    onClick={(e) => handleNavClick(e, item.tab)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '0.5rem 0',
                      color: isSubActive ? 'var(--primary)' : 'var(--text-muted)',
                      fontSize: '0.85rem',
                      fontWeight: isSubActive ? 700 : 500,
                      cursor: 'pointer',
                      borderBottom: isSubActive ? '2px solid var(--primary)' : '2px solid transparent',
                      transition: 'all 0.2s',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      whiteSpace: 'nowrap',
                      textDecoration: 'none'
                    }}
                  >
                    <item.icon size={16} strokeWidth={isSubActive ? 2.5 : 2} />
                    {t(`nav.sub.${currentModule}.${item.key}`)}
                  </a>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {/* ── Main Content Area ── */}
      {(() => {
        const isScrollLockedTab = ['investments/list', 'trips/list', 'trips/itinerary', 'music/repertoire', 'music/setlists'].includes(activeTab);
        return (
          <main className="app-content" style={{
            flex: 1,
            minWidth: 0,
            padding: activeTab === 'launchpad' ? 0 : isMobile ? '1rem' : '2rem', 
            overflowY: isScrollLockedTab ? 'hidden' : 'auto', 
            position: 'relative',
            display: isScrollLockedTab ? 'flex' : 'block',
            flexDirection: isScrollLockedTab ? 'column' : 'row'
          }}>
            <AnimatePresence mode="wait">
              <Motion.div
                key={activeTab + refreshKey}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.1 }}
                style={isScrollLockedTab ? { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%' } : undefined}
              >
                <React.Suspense fallback={<div role="status">{t('common.loading')}</div>}>
                {activeRoute.module === 'finances' && activeRoute.screen === 'dashboard' && <SummaryDashboard user={user} refreshKey={refreshKey} isGeneral={true} showValues={showValues} onToggleValues={() => setShowValues(!showValues)} />}
                {activeRoute.module === 'finances' && activeRoute.screen === 'transactions' && (
                  <FinanceList
                    user={user}
                    refreshKey={refreshKey}
                    showValues={showValues}
                    onEdit={(item) => { setEditingTransaction(item); setModalOpen(true); }}
                    onToggleValues={() => setShowValues(!showValues)}
                  />
                )}
                {activeRoute.module === 'finances' && activeRoute.screen === 'settings' && <FinanceSettings user={user} refreshKey={refreshKey} showValues={showValues} />}
                {activeRoute.module === 'myday' && (menuReady ? <MyDay user={user} navigate={navigate} showValues={showValues} visibleModules={visibleModules} /> : <p role="status">{t('myDay.loading')}</p>)}
                {activeTab === 'launchpad' && (
                  <Launchpad
                    user={user}
                    onNavigate={navigate}
                    menuItems={menuItems.filter(i => i.id !== 'launchpad' && visibleModules.includes(i.id))}
                    onLogout={() => supabase.auth.signOut()}
                  />
                )}
                {activeRoute.module === 'settings' && activeRoute.screen === 'sync' && <React.Suspense fallback={<p role="status">{t('syncCenter.loading')}</p>}><SyncCenter user={user} /></React.Suspense>}
                {activeRoute.module === 'settings' && activeRoute.screen !== 'sync' && (
                  <SettingsView 
                    user={user} 
                    menuOrder={menuOrder} 
                    setMenuOrder={setMenuOrder} 
                    menuItems={defaultMenuItems.map(i => ({ ...i, label: t(`nav.${i.key}`) }))} 
                    activeTab={`settings-${activeRoute.screen}`}
                    theme={theme}
                    setTheme={setTheme}
                    visibleModules={visibleModules}
                    setVisibleModules={setVisibleModules}
                  />
                )}
                {activeRoute.module === 'cars' && (
                  <MyCars
                    user={user}
                    refreshKey={refreshKey}
                    mode={parsePath(activeTab).screen === 'settings' ? 'admin' : 'list'}
                  />
                )}
                {activeRoute.module === 'investments' && (
                  <Investments
                    user={user}
                    refreshKey={refreshKey}
                    mode={parsePath(activeTab).screen ?? 'dashboard'}
                    showValues={showValues}
                  />
                )}
                {activeRoute.module === 'trips' && (
                  <Trips
                    user={user}
                    refreshKey={refreshKey}
                    mode={parsePath(activeTab).screen ?? 'list'}
                    initialTripId={activeRoute.params.id}
                    showValues={showValues}
                  />
                )}
                {activeRoute.module === 'lists' && (
                  parsePath(activeTab).screen === 'notes' ? (
                    <MarkdownNotes user={user} refreshKey={refreshKey} />
                  ) : (
                    <CustomLists
                      user={user}
                      refreshKey={refreshKey}
                      mode={parsePath(activeTab).screen ?? 'manager'}
                    />
                  )
                )}
                {activeRoute.module === 'health' && (
                  <HealthGuide key={user.id} user={user} screen={activeRoute.screen} detailId={activeRoute.params.id} navigate={navigate} />
                )}
                {activeRoute.module === 'music' && (
                  <Music
                    user={user}
                    refreshKey={refreshKey}
                    mode={parsePath(activeTab).screen ?? 'repertoire'}
                    navigate={navigate}
                  />
                )}
                {activeRoute.module === 'minhasfinancas' && (
                  <MinhasFinancas
                    user={user}
                    refreshKey={refreshKey}
                    screen={mfScreen}
                    detailId={mfDetailId}
                    groupId={mfGroupId}
                    chartId={mfChartId}
                    chartGrouping={mfChartGrouping}
                    chartCategory={mfChartCategory}
                    showValues={showValues}
                  />
                )}

                {/* Fallback for development */}
                {activeRoute.module !== 'myday' &&
                  activeRoute.module !== 'finances' &&
                  activeRoute.module !== 'settings' &&
                  activeTab !== 'launchpad' &&
                  activeRoute.module !== 'cars' &&
                  activeRoute.module !== 'trips' &&
                  activeRoute.module !== 'lists' &&
                  activeRoute.module !== 'music' &&
                  activeRoute.module !== 'health' &&
                  activeRoute.module !== 'investments' &&
                  activeRoute.module !== 'minhasfinancas' && (
                    <div className="glass-card" style={{ padding: '4rem', textAlign: 'center' }}>
                      <p style={{ color: 'var(--text-muted)' }}>{t('dashboard.module_development', { module: activeTab })}</p>
                    </div>
                  )}
                </React.Suspense>
              </Motion.div>
            </AnimatePresence>
          </main>
        );
      })()}
      <Footer />

      {/* ── Contextual FAB ── */}
      <AnimatePresence>
        {(activeRoute.module === 'finances' || (activeRoute.module === 'cars' && activeRoute.screen === 'list')) && (
          <Motion.button
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            className="contextual-fab"
            onClick={() => {
              if (activeRoute.module === 'finances') {
                setEditingTransaction(null);
                setModalOpen(true);
              } else if (activeRoute.module === 'cars' && activeRoute.screen === 'list') {
                window.dispatchEvent(new CustomEvent('open-add-car-modal'));
              }
            }}
            title={activeRoute.module === 'finances' ? t('dashboard.new_transaction') : t('dashboard.new_car')}
          >
            <Plus size={32} />
          </Motion.button>
        )}
      </AnimatePresence>

      {isModalOpen && <React.Suspense fallback={<p role="status">{t('common.loading')}</p>}><TransactionModal
        isOpen={isModalOpen}
        onClose={() => { setModalOpen(false); setEditingTransaction(null); }}
        onRefresh={triggerRefresh}
        user={user}
        initialData={editingTransaction}
      /></React.Suspense>}
    </div>
    </NotificationDefaultsContext.Provider>
  );
}
