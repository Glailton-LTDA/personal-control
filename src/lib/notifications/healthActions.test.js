import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../supabase';
import { recordDose } from '../treatments';
import { createNotificationIntent, readNotificationIntent, runHealthNotificationAction, validNotificationIntent } from './healthActions';
vi.mock('../treatments', () => ({ recordDose: vi.fn() }));
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
let queue, calls;
const row = { id: '33333333-3333-4333-8333-333333333333', medication_id: other,
  remind_at: '2026-12-13T10:00:00Z', scheduled_at: '2026-12-13T10:00:00Z' };
const intent = action => ({ ...createNotificationIntent(owner, row, action), createdAt: '2026-12-13T10:01:00Z' });
beforeEach(() => {
  vi.restoreAllMocks(); vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-13T10:02:00Z'));
  queue = [{ data: row }, { data: null }, { data: { dose_text_snapshot: '1 comprimido' } }]; calls = [];
  supabase.auth.getUser.mockResolvedValue({ data: { user: { id: owner } } });
  supabase.from.mockImplementation(table => {
    const chain = {};
    for (const name of ['select','eq','is','lte','order','limit','update']) chain[name] = vi.fn((...args) => { calls.push([table,name,...args]); return chain; });
    chain.maybeSingle = vi.fn(async () => queue.shift());
    return chain;
  });
  recordDose.mockResolvedValue({ data: {} });
});
describe('authenticated notification commands', () => {
  it('parses bounded valid fragments and rejects malformed or unrecognized actions', () => {
    const value = intent('take');
    expect(validNotificationIntent(value)).toBe(true);
    expect(readNotificationIntent('#pc-notification=' + encodeURIComponent(JSON.stringify(value)))).toEqual(value);
    for (const hash of ['', '#other', '#pc-notification=%', '#pc-notification=' + 'a'.repeat(2049), '#pc-notification={}']) expect(readNotificationIntent(hash)).toBeNull();
    for (const patch of [{action:'delete'}, {ownerId:'wrong'}, {reminderId:null}, {requestId:null}, {remindAt:'bad'}, {createdAt:'bad'}]) expect(validNotificationIntent({...value,...patch})).toBe(false);
  });
  it.each([null,other])('rejects a missing or different owner before any remote access (%s)', async uid => {
    await expect(runHealthNotificationAction(uid,intent('take'))).rejects.toThrow('notification_wrong_account');
    expect(supabase.auth.getUser).not.toHaveBeenCalled(); expect(supabase.from).not.toHaveBeenCalled();
  });
  it.each(['2026-12-13T09:00:00Z','2026-12-13T11:00:00Z'])('rejects expired or future commands %s', async createdAt => {
    await expect(runHealthNotificationAction(owner,{...intent('take'),createdAt})).rejects.toThrow('notification_action_expired');
    expect(supabase.auth.getUser).not.toHaveBeenCalled();
  });
  it('requires server-validated authentication before reading a reminder', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: other } } });
    await expect(runHealthNotificationAction(owner,intent('take'))).rejects.toThrow('notification_wrong_account');
    expect(supabase.from).not.toHaveBeenCalled();
  });
  it.each([null,{...row,dismissed_at:'2026-12-13T10:01:00Z'},{...row,remind_at:'2026-12-13T10:03:00Z'}])('does not repeat a missing, dismissed or changed reminder', async value => {
    queue=[{data:value}]; expect(await runHealthNotificationAction(owner,intent('take'))).toBe('already_handled');
    expect(recordDose).not.toHaveBeenCalled();
  });
  it('refuses early actions and does not disclose database errors', async () => {
    queue=[{data:{...row,remind_at:'2026-12-13T10:03:00Z'}}];
    await expect(runHealthNotificationAction(owner,{...intent('take'),remindAt:'2026-12-13T10:03:00Z'})).rejects.toThrow('notification_action_unavailable');
    queue=[{error:{message:'private server detail'}}];
    await expect(runHealthNotificationAction(owner,intent('take'))).rejects.toThrow('notification_action_failed');
  });
  it('records the schedule snapshot with a stable command and no overwritten dose', async () => {
    const command=intent('take'); expect(await runHealthNotificationAction(owner,command)).toBe('taken');
    expect(recordDose).toHaveBeenCalledWith(owner,other,row.scheduled_at,'taken',{
      takenAt:command.createdAt,amount:'1 comprimido',expectedVersion:0,p_request_id:command.requestId,
    });
    expect(calls.filter(c=>c[1]==='select').every(c=>!c[2].includes('*'))).toBe(true);
    for (const table of ['health_reminders','health_doses','health_medication_schedules']) expect(calls).toContainEqual([table,'eq','user_id',owner]);
    expect(calls).toContainEqual(['health_medication_schedules','limit',1]);
  });
  it('never overwrites an existing dose', async () => {
    queue=[{data:row},{data:{id:other}}]; expect(await runHealthNotificationAction(owner,intent('take'))).toBe('already_handled'); expect(recordDose).not.toHaveBeenCalled();
  });
  it.each([{...row,medication_id:null},{...row,scheduled_at:'2026-12-13T11:00:00Z'}])('does not take non-medication or future reminders', async value => {
    queue=[{data:value}]; await expect(runHealthNotificationAction(owner,intent('take'))).rejects.toThrow('notification_action_unavailable');
  });
  it.each([null,{dose_text_snapshot:'1',effective_until:row.scheduled_at}])('rejects absent or superseded schedules', async value => {
    queue=[{data:row},{data:null},{data:value}]; await expect(runHealthNotificationAction(owner,intent('take'))).rejects.toThrow('notification_action_unavailable');
  });
  it('preserves concurrency errors instead of silently overwriting', async () => {
    recordDose.mockResolvedValue({error:'version_conflict'});
    await expect(runHealthNotificationAction(owner,intent('take'))).rejects.toThrow('notification_action_failed');
  });
  it.each([true,false])('snoozes once with owner and timestamp compare-and-set, updated=%s', async updated => {
    queue=[{data:row},{data:updated?{id:row.id}:null}];
    expect(await runHealthNotificationAction(owner,intent('snooze'))).toBe(updated?'snoozed':'already_handled');
    expect(calls).toContainEqual(['health_reminders','eq','remind_at',row.remind_at]);
    expect(calls).toContainEqual(['health_reminders','update',{remind_at:'2026-12-13T10:11:00.000Z'}]);
    expect(recordDose).not.toHaveBeenCalled();
  });
});

it('allows a retry after an Auth network failure without reading any data', async () => {
 supabase.auth.getUser.mockResolvedValue({error:new Error('network unavailable')});
 await expect(runHealthNotificationAction(owner,intent('take'))).rejects.toThrow('notification_action_failed');
 expect(supabase.from).not.toHaveBeenCalled();
});
