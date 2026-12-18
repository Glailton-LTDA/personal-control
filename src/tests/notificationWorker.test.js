import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indexedDB } from 'fake-indexeddb';
import { resolve } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
const source=readFileSync(resolve('public/sw.js'),'utf8');
let listeners, worker, origin;
const health={ownerId:'11111111-1111-4111-8111-111111111111',reminderId:'22222222-2222-4222-8222-222222222222',remindAt:'2026-12-13T10:00:00Z'};
beforeEach(async()=>{
 await new Promise(resolve=>{const request=indexedDB.deleteDatabase("pc-notification-actions");request.onsuccess=resolve;});
 origin='https://app.test';listeners={};worker={location:{origin},addEventListener:(key,fn)=>{listeners[key]=fn;},registration:{showNotification:vi.fn().mockResolvedValue()},clients:{matchAll:vi.fn().mockResolvedValue([]),openWindow:vi.fn().mockResolvedValue({})}};
 vm.runInNewContext(source,{self:worker,URL,indexedDB,crypto:{randomUUID:()=> '33333333-3333-4333-8333-333333333333'}},{filename:resolve('public/sw.js')});
});
async function send(payload,raw=false){let wait;listeners.push({data:{json:()=>{if(raw)throw new Error('bad');return payload;}},waitUntil:p=>{wait=p;}});await wait;return worker.registration.showNotification.mock.calls.at(-1);}
async function click(data,action='',actions=[]){let wait;const close=vi.fn();listeners.notificationclick({notification:{data,actions,close},action,waitUntil:p=>{wait=p;}});await wait;expect(close).toHaveBeenCalledOnce();}
it('shows translated actions only with a valid health reminder and no credentials',async()=>{
 const [,options]=await send({type:'health-reminder',title:'Localized',actions:[null,{action:'take',title:'Registrar dose'},{action:'delete',title:'No'},{action:'snooze',title:'Adiar'}],notificationAction:health,url:'/health/today'});
 expect(options.actions.map(a=>a.action)).toEqual(['take','snooze']);expect(options.data.health).toEqual(health);
 await click(options.data,'take',options.actions);
 const url=new URL(worker.clients.openWindow.mock.calls[0][0]);
 expect(url.origin).toBe(origin);expect(url.pathname).toBe('/health/today');
 const intent=JSON.parse(decodeURIComponent(url.hash.slice('#pc-notification='.length)));
 expect(intent).toMatchObject({...health,action:'take',requestId:expect.any(String)});
});
it('keeps finance and unsupported or malformed notifications as open-only',async()=>{
 expect((await send({},true))[1].actions).toEqual([]);
 await send(null);await send({type:'unknown'});expect(worker.registration.showNotification).toHaveBeenCalledTimes(1);
 const [,options]=await send({type:'mf-reminder',notificationAction:health,actions:[{action:'take',title:'Dose'}]});
 expect(options.actions).toEqual([]);expect(options.data.health).toBeNull();
 await click(options.data);expect(worker.clients.openWindow).toHaveBeenCalledWith(origin+'/');
});
it('rejects external and malformed URLs and strips pre-existing action fragments',async()=>{
 for(const url of ['https://evil.test','http://[','/health/today#pc-notification=forged']){
  const [,options]=await send({url});const target=new URL(options.data.url);expect(target.origin).toBe(origin);expect(target.hash).toBe('');
 }
});
it('focuses an owned window only after navigation succeeds, with a fallback for failures',async()=>{
 const focus=vi.fn();const navigate=vi.fn().mockResolvedValue({});worker.clients.matchAll.mockResolvedValue([{url:'https://other.test',navigate,focus},{url:origin+'/',navigate,focus}]);
 await click({url:'/health/today'});expect(navigate).toHaveBeenCalledOnce();expect(focus).toHaveBeenCalledOnce();expect(worker.clients.openWindow).not.toHaveBeenCalled();
 navigate.mockRejectedValue(new Error('closed'));await click({url:'/health/today'},'unknown');expect(worker.clients.openWindow).toHaveBeenCalledWith(origin+'/health/today');
});
it('retains shell lifecycle and only caches same-origin GET assets',async()=>{
 const cache={addAll:vi.fn().mockResolvedValue(),put:vi.fn().mockResolvedValue()};
 const cached={cached:true}, response={ok:true,clone:()=>({copy:true})};
 const caches={open:vi.fn().mockResolvedValue(cache),keys:vi.fn().mockResolvedValue(['personalcontrol-shell-old','unrelated']),delete:vi.fn().mockResolvedValue(true),match:vi.fn().mockResolvedValue(cached)};
 const fetch=vi.fn().mockResolvedValue(response);worker.skipWaiting=vi.fn().mockResolvedValue();worker.clients.claim=vi.fn().mockResolvedValue();
 vm.runInNewContext(source,{self:worker,URL,indexedDB,crypto:{},caches,fetch},{filename:resolve('public/sw.js')});
 let wait;listeners.install({waitUntil:p=>{wait=p;}});await wait;expect(cache.addAll).toHaveBeenCalled();expect(worker.skipWaiting).toHaveBeenCalled();
 listeners.activate({waitUntil:p=>{wait=p;}});await wait;expect(caches.delete).toHaveBeenCalledWith('personalcontrol-shell-old');expect(caches.delete).not.toHaveBeenCalledWith('unrelated');
 const request={method:'POST',url:origin+'/api'};const respondWith=vi.fn(p=>{wait=p;});
 listeners.fetch({request,respondWith});listeners.fetch({request:{...request,method:'GET',url:'https://api.test'},respondWith});expect(respondWith).not.toHaveBeenCalled();
 listeners.fetch({request:{method:'GET',mode:'navigate',url:origin+'/'},respondWith});expect(await wait).toEqual(response);
 fetch.mockRejectedValueOnce(new Error('offline'));listeners.fetch({request:{method:'GET',mode:'navigate',url:origin+'/'},respondWith});expect(await wait).toEqual(cached);
 listeners.fetch({request:{method:'GET',url:origin+'/asset.js'},respondWith});expect(await wait).toEqual(cached);await Promise.resolve();expect(cache.put).toHaveBeenCalled();
 caches.match.mockResolvedValue(undefined);fetch.mockResolvedValue({ok:false});listeners.fetch({request:{method:'GET',url:origin+'/missing.js'},respondWith});expect(await wait).toEqual({ok:false});
 fetch.mockRejectedValueOnce(new Error('offline'));listeners.fetch({request:{method:'GET',url:origin+'/offline.js'},respondWith});expect(await wait).toBeUndefined();
});
it('opens a generic application reminder for a vehicle without granting medical actions',async()=>{
 const [,options]=await send({type:'app-reminder',title:'Vehicle maintenance',url:'/cars/list?car=vehicle',notificationAction:health,actions:[{action:'take',title:'No'}]});
 expect(options.actions).toEqual([]);expect(options.data.health).toBeNull();expect(options.data.url).toBe(origin+'/cars/list?car=vehicle');
 await click(options.data);expect(worker.clients.openWindow).toHaveBeenCalledWith(origin+'/cars/list?car=vehicle');
});
