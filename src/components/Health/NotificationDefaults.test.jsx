import React from 'react';
import {beforeEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import HealthForm from './HealthForm';
import {NotificationDefaultsContext,useNotificationDefaults} from '../../lib/notificationDefaults';
import {NOTIFICATION_DEFAULTS} from '../../lib/notificationPreferences';
import {saveHealth} from '../../lib/health';
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key,options)=>options?.count?`${key}:${options.count}`:key,i18n:{language:'en'}})}));
vi.mock('../../lib/health',async original=>({...await original(),saveHealth:vi.fn()}));
vi.mock('./HealthUI',async original=>({...await original(),HealthLinkSelect:()=>null}));
const prefs={...NOTIFICATION_DEFAULTS,default_appointment_reminders:[60],default_exam_reminders:[30]};
const node=(props,value={userId:'owner',ready:true,data:prefs})=><NotificationDefaultsContext.Provider value={value}><HealthForm userId="owner" onClose={vi.fn()} onSaved={vi.fn()} {...props}/></NotificationDefaultsContext.Provider>;
beforeEach(()=>{vi.clearAllMocks();saveHealth.mockResolvedValue({id:'record'});});
it.each([['appointments',[60]],['exams',[30]]])('uses defaults for new %s without a second settings fetch',async(kind,offsets)=>{
 render(node({kind}));if(kind==='appointments') fireEvent.change(screen.getByLabelText('health.starts_at'),{target:{value:'2026-12-15T10:00'}});fireEvent.change(screen.getByLabelText('health.name'),{target:{value:'Synthetic'}});
 fireEvent.click(screen.getByRole('button',{name:'health.save'}));
 await waitFor(()=>expect(saveHealth).toHaveBeenCalledWith('owner',kind,expect.objectContaining({reminder_minutes:offsets}),undefined));
});
it.each([{record:{id:'record',name:'Existing',reminder_minutes:[]}}, {initial:{name:'Follow-up',reminder_minutes:[0,120]}}])('preserves explicit record or follow-up offsets %j',async props=>{
 render(node({kind:'appointments',...props}));fireEvent.change(screen.getByLabelText('health.starts_at'),{target:{value:'2026-12-15T10:00'}});fireEvent.click(screen.getByRole('button',{name:'health.save'}));
 await waitFor(()=>expect(saveHealth).toHaveBeenCalledWith('owner','appointments',expect.objectContaining({reminder_minutes:(props.record||props.initial).reminder_minutes}),props.record?.id));
});
it('waits for the correct owner preferences, then mounts the form with the loaded values',()=>{
 const view=render(node({kind:'exams'},{userId:'other',ready:true,data:prefs}));expect(screen.queryByLabelText('health.name')).not.toBeInTheDocument();expect(screen.getByRole('status')).toBeVisible();
 view.rerender(node({kind:'exams'}));expect(screen.getByLabelText('pushPrefs.minutes:30')).toBeChecked();
});
it('provides legacy defaults for standalone consumers',()=>{
 function Consumer(){const {ready,data}=useNotificationDefaults('owner');return <output>{String(ready)}:{data.finance_reminder_days}</output>;}
 render(<Consumer/>);expect(screen.getByRole('status')).toHaveTextContent('true:3');
});
