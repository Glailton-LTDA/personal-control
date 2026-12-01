import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as testingRender, act, screen } from '@testing-library/react';
import Dashboard from './Dashboard';
import { Coins } from 'lucide-react';
import React from 'react';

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

// Mock supabase
vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getSession: vi.fn(() => Promise.resolve({ data: { session: null } })),
      signOut: vi.fn(() => Promise.resolve({ error: null })),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      then: vi.fn((cb) => cb({ data: [], count: 0, error: null })),
    })),
  }
}));

// Mock Framer Motion
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (target, prop) => {
      return ({ children, ...props }) => {
        const Tag = prop;
        const { _animate, _initial, _exit, _transition, _whileHover, _whileTap, _layout, ...domProps } = props;
        return <Tag {...domProps}>{children}</Tag>;
      };
    }
  }),
  AnimatePresence: ({ children }) => <>{children}</>,
}));

// Mock Lucide React
vi.mock('lucide-react', () => {
  const mockIcon = (name) => ({ ...props }) => <div data-testid={`icon-${name}`} {...props} />;
  return {
    Coins: mockIcon('coins'),
    RefreshCw: mockIcon('refresh-cw'),
    CalendarDays: mockIcon('calendar-days'),
    HeartPulse: mockIcon('heart-pulse'),
    TrendingUp: mockIcon('trending-up'),
    Plane: mockIcon('plane'),
    Wrench: mockIcon('wrench'),
    Settings: mockIcon('settings'),
    LogOut: mockIcon('log-out'),
    Plus: mockIcon('plus'),
    BarChart2: mockIcon('bar-chart'),
    DollarSign: mockIcon('dollar-sign'),
    Car: mockIcon('car'),
    Sun: mockIcon('sun'),
    Moon: mockIcon('moon'),
    Menu: mockIcon('menu'),
    X: mockIcon('x'),
    ChevronLeft: mockIcon('chevron-left'),
    ChevronDown: mockIcon('chevron-down'),
    Eye: mockIcon('eye'),
    EyeOff: mockIcon('eye-off'),
    Calendar: mockIcon('calendar'),
    Globe: mockIcon('globe'),
    PieChart: mockIcon('pie-chart'),
    ShieldCheck: mockIcon('shield-check'),
    List: mockIcon('list'),
    Search: mockIcon('search'),
    Trash2: mockIcon('trash-2'),
    Edit2: mockIcon('edit-2'),
    Save: mockIcon('save'),
    Loader2: mockIcon('loader-2'),
    Info: mockIcon('info'),
    CheckCircle: mockIcon('check-circle'),
    Circle: mockIcon('circle'),
    Hash: mockIcon('hash'),
    Type: mockIcon('type'),
    MapPin: mockIcon('map-pin'),
    CheckSquare: mockIcon('check-square'),
    Box: mockIcon('box'),
    Orbit: mockIcon('orbit'),
    LayoutGrid: mockIcon('layout-grid'),
    ChevronRight: mockIcon('chevron-right'),
    Cpu: mockIcon('cpu'),
    Shield: mockIcon('shield'),
    Music: mockIcon('music'),
    FileText: mockIcon('file-text'),
    Wallet: mockIcon('wallet'),
    Receipt: mockIcon('receipt'),
    CreditCard: mockIcon('credit-card'),
    Target: mockIcon('target'),
    Upload: mockIcon('upload'),
    MessageCircle: mockIcon('message-circle')
  };
});

function render(ui) { return testingRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>); }
vi.mock('./SyncCenter', () => ({ default: () => <div data-testid="sync-center-view" /> }));
vi.mock('./MyDay/MyDay', () => ({ default: () => null }));

// Mock sub-components
vi.mock('./Health/HealthGuide', () => ({ default: () => <div data-testid="health-guide" /> }));
vi.mock('./Finance/FinanceList', () => ({ default: () => <div data-testid="finance-list" /> }));
vi.mock('./Finance/SummaryDashboard', () => ({ default: () => <div data-testid="summary-dashboard" /> }));
vi.mock('./Finance/FinanceSettings', () => ({ default: () => <div data-testid="finance-settings" /> }));
vi.mock('./Finance/TransactionModal', () => ({ default: () => <div data-testid="transaction-modal" /> }));
vi.mock('./Settings', () => ({ default: () => <div data-testid="settings-view" /> }));
vi.mock('./MyCars/MyCars', () => ({ default: () => <div data-testid="my-cars" /> }));
vi.mock('./Trips/Trips', () => ({ default: () => <div data-testid="trips" /> }));
vi.mock('./Investments/Investments', () => ({ default: () => <div data-testid="investments" /> }));
vi.mock('./CustomLists/CustomLists', () => ({ default: () => <div data-testid="custom-lists" /> }));
vi.mock('./MinhasFinancas/MinhasFinancas', () => ({ default: () => <div data-testid="minhas-financas" /> }));

describe('Dashboard Navigation', () => {
  const mockUser = { id: 'user-123', email: 'test@example.com' };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('opens the sync center from its dedicated settings route', async () => {
    await act(async () => { render(<Dashboard user={mockUser} />); });
    await act(async () => { window.dispatchEvent(new CustomEvent('set-active-tab', { detail: { tab: 'settings/sync' } })); });
    expect(await screen.findByTestId('sync-center-view')).toBeVisible();
  });

  it('updates activeTab when set-active-tab event is dispatched', async () => {
    await act(async () => {
      render(<Dashboard user={mockUser} />);
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('set-active-tab', { detail: { tab: 'trips/itinerary' } }));
    });

    expect(localStorage.getItem('personal-control-active-tab')).toBe('trips/itinerary');
  });

  it('handles navigate-to-itinerary event and sets tripId in localStorage', async () => {
    await act(async () => {
      render(<Dashboard user={mockUser} />);
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('navigate-to-itinerary', { detail: { tripId: 'trip-abc' } }));
    });

    expect(localStorage.getItem('pc_selected_trip_v1')).toBe('trip-abc');
    expect(localStorage.getItem('personal-control-active-tab')).toBe('trips/itinerary');
  });

  it('filters navigation items based on visible modules stored in localStorage', async () => {
    localStorage.setItem('personal-control-visible-modules', JSON.stringify(['launchpad', 'finances', 'settings']));
    
    let container;
    await act(async () => {
      const rendered = render(<Dashboard user={mockUser} />);
      container = rendered.container;
    });

    const financesTab = container.querySelector('[data-testid="sidebar-group-finances"]');
    expect(financesTab).not.toBeNull();

    const carsTab = container.querySelector('[data-testid="sidebar-group-cars"]');
    expect(carsTab).toBeNull();
  });
});


vi.mock('./Notifications/NotificationCenter', () => ({ default: () => null }));
