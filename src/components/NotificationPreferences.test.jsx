import React from 'react';
import {beforeEach,expect,it,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,act} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import NotificationPreferences from './NotificationPreferences';
import {NOTIFICATION_DEFAULTS,notificationPreferencesKey,readNotificationPreferences,saveNotificationPreferences} from '../lib/notificationPreferences';
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key,{count}={})=>count===undefined?key:`${key}:${count}`})}));
vi.mock('../lib/notificationPreferences',async original=>({...await original(),readNotificationPreferences:vi.fn(),saveNotificationPreferences:vi.fn()}));
let client;
const setup=(id='owner',cached=true)=>{
 client=new QueryClient({defaultOptions:{queries:{retry:false,retryDelay:0},mutations:{retry:false}}});
 if(cached&&id) client.setQueryData(notificationPreferencesKey(id),{...NOTIFICATION_DEFAULTS});
 return render(<QueryClientProvider client={client}><NotificationPreferences userId={id}/></QueryClientProvider>);
};
beforeEach(()=>{vi.clearAllMocks();readNotificationPreferences.mockResolvedValue(NOTIFICATION_DEFAULTS);saveNotificationPreferences.mockImplementation(async(_id,patch)=>({...client.getQueryData(notificationPreferencesKey('owner')),...patch}));});
it('makes no unauthenticated read or write',()=>{setup(null);expect(screen.queryByRole('region')).not.toBeInTheDocument();expect(readNotificationPreferences).not.toHaveBeenCalled();expect(saveNotificationPreferences).not.toHaveBeenCalled();});
it('uses fresh cache and saves each category independently',async()=>{
 setup();for(const kind of ['medications','appointments','exams','finance_transactions','finance_invoices']){
  fireEvent.click(screen.getByLabelText(`pushPrefs.type_${kind}`));
  await waitFor(()=>expect(saveNotificationPreferences).toHaveBeenLastCalledWith('owner',{[`push_${kind}_enabled`]:false}));
  await waitFor(()=>expect(screen.getByLabelText(`pushPrefs.type_${kind}`)).not.toBeChecked());
 }
 expect(readNotificationPreferences).not.toHaveBeenCalled();expect(screen.getByText('pushPrefs.saved')).toBeVisible();
});
it('saves new-record defaults and keeps at least one appointment offset',async()=>{
 setup();fireEvent.click(screen.getByText('pushPrefs.defaults'));
 fireEvent.change(screen.getByLabelText('pushPrefs.medication_advance'),{target:{value:'15'}});
 await waitFor(()=>expect(screen.getByLabelText('pushPrefs.medication_advance')).toHaveValue('15'));
 fireEvent.change(screen.getByLabelText('pushPrefs.finance_advance'),{target:{value:'0'}});
 await waitFor(()=>expect(screen.getByLabelText('pushPrefs.finance_advance')).toHaveValue('0'));
 const options=screen.getAllByLabelText('pushPrefs.days:1');fireEvent.click(options[0]);
 await waitFor(()=>expect(options[0]).not.toBeChecked());
 expect(screen.getAllByLabelText('pushPrefs.hours:2')[0]).toBeDisabled();
 fireEvent.click(screen.getAllByLabelText('pushPrefs.at_time')[0]);
 await waitFor(()=>expect(saveNotificationPreferences).toHaveBeenLastCalledWith('owner',{default_appointment_reminders:[120,0]}));
 fireEvent.click(screen.getAllByLabelText('pushPrefs.hours:2')[0]);
 await waitFor(()=>expect(saveNotificationPreferences).toHaveBeenLastCalledWith('owner',{default_appointment_reminders:[0]}));
});
it('shows loading, handles load failure, and retries without exposing server text',async()=>{
 readNotificationPreferences.mockRejectedValueOnce(new Error('private')).mockRejectedValueOnce(new Error('private'));setup('owner',false);
 expect(screen.getByRole('status')).toHaveTextContent('push.state_loading');
 await screen.findByRole('alert');expect(screen.queryByText('private')).not.toBeInTheDocument();
 fireEvent.click(screen.getByText('push.retry'));await screen.findByLabelText('pushPrefs.type_medications');
 expect(readNotificationPreferences).toHaveBeenCalledTimes(3);
});
it('keeps confirmed values after failure, disables controls while pending and retries the exact patch',async()=>{
 saveNotificationPreferences.mockRejectedValueOnce(new Error('private'));setup();
 fireEvent.click(screen.getByLabelText('pushPrefs.type_exams'));await screen.findByRole('alert');expect(screen.getByLabelText('pushPrefs.type_exams')).toBeChecked();
 let resolve;saveNotificationPreferences.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
 fireEvent.click(screen.getByText('push.retry'));await waitFor(()=>expect(screen.getByLabelText('pushPrefs.type_exams')).toBeDisabled());
 await act(async()=>resolve({...NOTIFICATION_DEFAULTS,push_exams_enabled:false}));
 await waitFor(()=>expect(screen.getByLabelText('pushPrefs.type_exams')).not.toBeChecked());
 expect(saveNotificationPreferences.mock.calls).toEqual([['owner',{push_exams_enabled:false}],['owner',{push_exams_enabled:false}]]);
});
it('does not restore an old owner cache after unmounting during a save',async()=>{
 let resolve;saveNotificationPreferences.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));const view=setup();
 fireEvent.click(screen.getByLabelText('pushPrefs.type_exams'));await waitFor(()=>expect(saveNotificationPreferences).toHaveBeenCalled());
 view.unmount();client.clear();await act(async()=>resolve({...NOTIFICATION_DEFAULTS,push_exams_enabled:false}));expect(client.getQueryData(notificationPreferencesKey('owner'))).toBeUndefined();
});
it('displays custom defaults and enforces the four-offset limit before saving',async()=>{
 setup();await act(async()=>client.setQueryData(notificationPreferencesKey('owner'),{...NOTIFICATION_DEFAULTS,default_medication_reminder_minutes:120,finance_reminder_days:12,default_exam_reminders:[5,10,20,60]}));
 fireEvent.click(screen.getByText('pushPrefs.defaults'));
 await waitFor(()=>expect(screen.getByLabelText('pushPrefs.medication_advance')).toHaveValue('120'));expect(screen.getByLabelText('pushPrefs.finance_advance')).toHaveValue('12');
 expect(screen.getAllByLabelText('pushPrefs.at_time')[1]).toBeDisabled();
 fireEvent.click(screen.getByLabelText('pushPrefs.minutes:5'));await waitFor(()=>expect(saveNotificationPreferences).toHaveBeenLastCalledWith('owner',{default_exam_reminders:[10,20,60]}));
 await waitFor(()=>expect(screen.getAllByLabelText('pushPrefs.at_time')[1]).toBeEnabled());
});
