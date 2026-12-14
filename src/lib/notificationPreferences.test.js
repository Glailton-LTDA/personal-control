import {beforeEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({fetch:vi.fn()}));
vi.mock('./supabase',async()=>{const {createClient}=await import('@supabase/supabase-js');return {supabase:createClient('https://prefs.test','synthetic-public-key',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:state.fetch}})};});
import {NOTIFICATION_DEFAULTS as defaults,NOTIFICATION_PREFERENCE_FIELDS,normalizeNotificationPreferences,readNotificationPreferences,saveNotificationPreferences} from './notificationPreferences';
let row;
beforeEach(()=>{vi.clearAllMocks();row={...defaults};state.fetch.mockImplementation(async(raw,init)=>{
 const url=new URL(raw);expect(url.searchParams.get('select')).toBe(NOTIFICATION_PREFERENCE_FIELDS);
 if(init?.method==='POST'){row={...row,...JSON.parse(init.body)};return Response.json(row);}
 expect(url.searchParams.get('user_id')).toBe('eq.owner');return Response.json(row);
});});
it('defaults missing values, preserves valid false and zero, and isolates arrays',()=>{
 const value=normalizeNotificationPreferences({push_exams_enabled:false,finance_reminder_days:0,default_exam_reminders:[60],foreign:'ignored'});
 expect(value).toMatchObject({push_exams_enabled:false,finance_reminder_days:0,default_exam_reminders:[60]});
 expect(value).not.toHaveProperty('foreign');value.default_appointment_reminders.push(99);expect(defaults.default_appointment_reminders).toEqual([1440,120]);
 expect(normalizeNotificationPreferences(null)).toEqual(defaults);
});
it.each([[],[0,0],[null],[1,2,3,4,5],[-1],[10081],['60']])('rejects invalid offset arrays %j',async array=>{
 expect(normalizeNotificationPreferences({default_exam_reminders:array}).default_exam_reminders).toEqual(defaults.default_exam_reminders);
 await expect(saveNotificationPreferences('owner',{default_exam_reminders:array})).rejects.toThrow('invalid');expect(state.fetch).not.toHaveBeenCalled();
});
it.each([{},{unknown:true},{finance_reminder_days:31},{default_medication_reminder_minutes:-1},{push_medications_enabled:0},{finance_reminder_days:1.5}])('rejects invalid patch %j before a request',async patch=>{
 await expect(saveNotificationPreferences('owner',patch)).rejects.toThrow('invalid');expect(state.fetch).not.toHaveBeenCalled();
});
it('requires an owner before reads and writes',async()=>{await expect(readNotificationPreferences(null)).rejects.toThrow('auth_required');await expect(saveNotificationPreferences(null,{})).rejects.toThrow('auth_required');expect(state.fetch).not.toHaveBeenCalled();});
it('reads one projected owner row and handles a missing account row',async()=>{expect(await readNotificationPreferences('owner')).toEqual(defaults);row=null;expect(await readNotificationPreferences('owner')).toEqual(defaults);expect(state.fetch).toHaveBeenCalledTimes(2);});
it('saves only supplied fields without resetting unrelated preferences',async()=>{
 row={...defaults,push_appointments_enabled:false,finance_reminder_days:7};
 const value=await saveNotificationPreferences('owner',{push_exams_enabled:false});
 expect(value).toMatchObject({push_exams_enabled:false,push_appointments_enabled:false,finance_reminder_days:7});
 expect(JSON.parse(state.fetch.mock.calls[0][1].body)).toEqual({user_id:'owner',push_exams_enabled:false});
});
it('accepts valid limits and all offset bounds',async()=>{
 expect(await saveNotificationPreferences('owner',{finance_reminder_days:30,default_medication_reminder_minutes:1440,default_exam_reminders:[0,10080]})).toMatchObject({finance_reminder_days:30,default_medication_reminder_minutes:1440,default_exam_reminders:[0,10080]});
});
it('does not expose server errors or claim success when a write was not returned',async()=>{
 state.fetch.mockResolvedValue(Response.json({message:'private raw failure'},{status:400}));
 await expect(readNotificationPreferences('owner')).rejects.toThrow('notification_preferences_read');
 await expect(saveNotificationPreferences('owner',{push_exams_enabled:false})).rejects.toThrow('notification_preferences_save');
 state.fetch.mockResolvedValue(Response.json(null));await expect(saveNotificationPreferences('owner',{push_exams_enabled:false})).rejects.toThrow('notification_preferences_save');
 state.fetch.mockResolvedValue(Response.json(defaults));await expect(saveNotificationPreferences('owner',{push_exams_enabled:false})).rejects.toThrow('notification_preferences_save');
});
it('formats all lead-time units with translated plurals',async()=>{
 const {notificationOffsetLabel}=await import('./notificationPreferences');const t=vi.fn((key,options)=>({key,...options}));
 expect(notificationOffsetLabel(t,0)).toEqual({key:'pushPrefs.at_time'});
 expect(notificationOffsetLabel(t,60)).toEqual({key:'pushPrefs.hours',count:1});
 expect(notificationOffsetLabel(t,1440)).toEqual({key:'pushPrefs.days',count:1});
 expect(notificationOffsetLabel(t,15)).toEqual({key:'pushPrefs.minutes',count:15});
});
