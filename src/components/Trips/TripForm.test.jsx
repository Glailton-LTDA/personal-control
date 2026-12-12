import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TripForm from './TripForm';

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

vi.mock('framer-motion', () => ({
  motion: { div: ({ children, ...props }) => <div {...props}>{children}</div> },
  AnimatePresence: ({ children }) => children,
}));

vi.mock('./BadgeInput', () => ({ default: () => <div data-testid="badge-input" /> }));
vi.mock('./AttachmentManager', () => ({ default: () => <div data-testid="attachment-manager" /> }));
vi.mock('./CurrencySelector', () => ({ default: () => <div data-testid="currency-selector" /> }));

// Mock offline hooks
const mockMutateAsync = vi.fn().mockResolvedValue({ id: 'new-trip-id' });
vi.mock('../../hooks/useOfflineTrips', () => ({
  useOfflineCreateTrip: () => ({
    mutateAsync: mockMutateAsync,
  }),
  useOfflineUpdateTrip: () => ({
    mutateAsync: mockMutateAsync,
  }),
}));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
    },
  },
});

function Wrapper({ children }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('TripForm', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const mockUser = { id: 'user-123' };

  it('calls onSave when form is submitted', async () => {
    const onSave = vi.fn();
    render(<TripForm user={mockUser} onBack={() => {}} onSave={onSave} />, { wrapper: Wrapper });

    // Fix placeholder to match component
    const titleInput = screen.getByPlaceholderText('trips.placeholders.trip_title');
    fireEvent.change(titleInput, { target: { value: 'Nova Viagem' } });

    const submitBtn = screen.getByText(/trips.create_trip/i);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
      expect(mockMutateAsync).toHaveBeenCalledWith(expect.objectContaining({user_id: mockUser.id}));
    });
  });
});

it('does not submit a new owner while editing a shared trip',async () => {
 const onSave=vi.fn();
 const trip={id:'shared-trip',user_id:'original-owner',title:'Shared trip',currencies:['BRL'],daily_limits:{}};
 render(<TripForm user={{id:'shared-editor'}} trip={trip} onBack={()=>{}} onSave={onSave}/>,{wrapper:Wrapper});
 fireEvent.change(screen.getByPlaceholderText('trips.placeholders.trip_title'),{target:{value:'Edited shared trip'}});
 fireEvent.submit(screen.getByPlaceholderText('trips.placeholders.trip_title').closest('form'));
 await waitFor(()=>expect(onSave).toHaveBeenCalled());
 expect(mockMutateAsync).toHaveBeenCalledWith(expect.objectContaining({id:'shared-trip',title:'Edited shared trip'}));
 expect(mockMutateAsync.mock.calls[0][0]).not.toHaveProperty('user_id');
});
