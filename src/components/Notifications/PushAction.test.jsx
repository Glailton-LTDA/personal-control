import { consumePushProof } from '../../lib/notifications/pushProof';
import React, { StrictMode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PushAction from './PushAction';
import { runHealthNotificationAction } from '../../lib/notifications/healthActions';
vi.mock('../../lib/notifications/healthActions', async original => ({ ...(await original()), runHealthNotificationAction: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key }) }));
vi.mock('../../lib/notifications/pushProof', () => ({ consumePushProof: vi.fn() }));
const intent={action:'take',ownerId:'11111111-1111-4111-8111-111111111111',reminderId:'22222222-2222-4222-8222-222222222222',requestId:'33333333-3333-4333-8333-333333333333',createdAt:'2026-12-13T10:00:00Z',remindAt:'2026-12-13T09:00:00Z'};
const setup = (strict=false) => {
 const client=new QueryClient(); const invalidate=vi.spyOn(client,'invalidateQueries');
 const child=<QueryClientProvider client={client}><PushAction userId={intent.ownerId}/></QueryClientProvider>;
 return {...render(strict?<StrictMode>{child}</StrictMode>:child),invalidate};
};
beforeEach(()=>{vi.clearAllMocks();consumePushProof.mockResolvedValue(true);window.history.replaceState({},'', '/health/today#pc-notification='+encodeURIComponent(JSON.stringify(intent)));runHealthNotificationAction.mockResolvedValue('taken');});
it('runs once in StrictMode, removes identifiers and refreshes only owner caches',async()=>{
 const {invalidate}=setup(true);expect(await screen.findByText('notifications.taken')).toBeVisible();
 expect(runHealthNotificationAction).toHaveBeenCalledTimes(1);expect(window.location.hash).toBe('');
 expect(invalidate).toHaveBeenCalledWith({queryKey:['treatments',intent.ownerId]});
 fireEvent.click(screen.getByRole('button',{name:'notifications.close'}));expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
it('retries the identical request without exposing server error text',async()=>{
 runHealthNotificationAction.mockRejectedValueOnce(new Error('private database text'));setup();
 expect(await screen.findByRole('alert')).toHaveTextContent('notifications.action_error');
 fireEvent.click(screen.getByRole('button',{name:'notifications.retry'}));
 await screen.findByText('notifications.taken');expect(runHealthNotificationAction.mock.calls[1]).toEqual(runHealthNotificationAction.mock.calls[0]);
});
it.each(['notification_wrong_account','notification_action_expired'])('shows a safe %s message without an automatic retry',async code=>{
 runHealthNotificationAction.mockRejectedValue(new Error(code));setup();await screen.findByText('notifications.'+code);expect(screen.queryByRole('button',{name:'notifications.retry'})).not.toBeInTheDocument();
});
it('ignores malformed fragments without any calls',()=>{
 window.location.hash='#pc-notification=bad';const {container}=setup();expect(container).toBeEmptyDOMElement();expect(runHealthNotificationAction).not.toHaveBeenCalled();
});
it('does not publish late results after unmount or account change',async()=>{
 let finish;runHealthNotificationAction.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));const {unmount,invalidate}=setup();await waitFor(()=>expect(typeof finish).toBe('function'));unmount();finish('taken');
 await waitFor(()=>expect(invalidate).not.toHaveBeenCalled());
});

it('does not execute a fabricated URL without a matching worker proof', async()=>{
 consumePushProof.mockResolvedValue(false);setup();await screen.findByText('notifications.notification_action_expired');expect(runHealthNotificationAction).not.toHaveBeenCalled();
});
