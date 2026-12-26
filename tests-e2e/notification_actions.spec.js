import { installNotificationReadMocks } from "./helpers/notificationReadMocks";
import { test, expect } from '@playwright/test';
import { mockResponsiveApp, loginResponsive, responsiveOwner } from './helpers/responsive';
const reminderId='33333333-3333-4333-8333-333333333333';
const medicationId='44444444-4444-4444-8444-444444444444';
async function medicalActions(page) {
  await mockResponsiveApp(page);
  let dismissed=false, remindAt='2026-01-01T08:00:00Z';
  const writes=[];
  const row=()=>({id:reminderId,medication_id:medicationId,medication:{name:'Medicamento de exemplo'},scheduled_at:'2026-01-01T08:00:00Z',remind_at:remindAt,dismissed_at:dismissed?'2026-01-01T08:01:00Z':null});
  await page.route('**/rest/v1/health_reminders*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()==='PATCH') {writes.push({type:'snooze',body:request.postDataJSON()});remindAt=request.postDataJSON().remind_at;return route.fulfill({json:{id:reminderId}});}
    if(url.searchParams.has('id'))return route.fulfill({json:row()});
    return route.fulfill({json:dismissed?[]:[row()],headers:{'content-range':'0-0/1'}});
  });
  await page.route('**/rest/v1/health_doses*',route=>route.fulfill({json:null}));
  await page.route('**/rest/v1/health_medication_schedules*',route=>route.fulfill({json:{dose_text_snapshot:'1 comprimido'}}));
  await page.route('**/rest/v1/rpc/health_dose_record',route=>{writes.push({type:'take',body:route.request().postDataJSON()});dismissed=true;return route.fulfill({json:{row_version:1}});});
  await installNotificationReadMocks(page,{getHealth:()=>dismissed?[]:[row()]});
  return {writes,row};
}
for(const width of [320,768,1440]) {
 test(`central records one dose and retains authenticated actions at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});const {writes}=await medicalActions(page);await loginResponsive(page);
  await page.getByTestId('global-notifications-bell').click();
  await page.getByRole('button',{name:'Registrar dose',exact:true}).click();
  await expect.poll(()=>writes.length).toBe(1);expect(writes[0].body).toMatchObject({p_medication_id:medicationId,p_status:'taken',p_expected_version:0});
  await expect(page.getByText('Dose registrada.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2);
 });
}
test('a push action waits for login and executes the original command once',async({page})=>{
 const {writes,row}=await medicalActions(page);
 const intent={ownerId:responsiveOwner,reminderId,remindAt:row().remind_at,action:'snooze',createdAt:new Date().toISOString(),requestId:'55555555-5555-4555-8555-555555555555'};
 await page.goto('/');
 await page.evaluate(async intent => {
   await new Promise((resolve,reject) => {
     const request=indexedDB.open('pc-notification-actions',1);
     request.onupgradeneeded=()=>request.result.createObjectStore('intents',{keyPath:'requestId'});
     request.onerror=reject;
     request.onsuccess=()=>{const db=request.result;const tx=db.transaction('intents','readwrite');tx.objectStore('intents').put(intent);tx.oncomplete=()=>{db.close();resolve();};};
   });
 }, intent);
 await page.goto('/health/today#pc-notification='+encodeURIComponent(JSON.stringify(intent)));
 await expect(page.locator('input[type=email]')).toBeVisible();expect(writes).toHaveLength(0);
 await page.locator('input[type=email]').fill('responsive@example.test');await page.locator('input[type=password]').fill('synthetic-password');await page.getByRole('button',{name:'Entrar',exact:true}).click();
 await expect(page.getByText('Lembrete adiado por 10 minutos.',{exact:true})).toBeVisible();expect(writes).toHaveLength(1);expect(page.url()).not.toContain('pc-notification');
 await page.reload();await expect(page.getByTestId('health-guide')).toBeVisible();expect(writes).toHaveLength(1);
});
test('a push for another account cannot mutate data after login',async({page})=>{
 const {writes,row}=await medicalActions(page);await loginResponsive(page);
 const intent={ownerId:'66666666-6666-4666-8666-666666666666',reminderId,remindAt:row().remind_at,action:'take',createdAt:new Date().toISOString(),requestId:'55555555-5555-4555-8555-555555555555'};
 await page.goto('/health/today#pc-notification='+encodeURIComponent(JSON.stringify(intent)));
 await expect(page.getByText('Entre na conta que recebeu esta notificação para agir.',{exact:true})).toBeVisible();expect(writes).toHaveLength(0);
});
for(const size of [{width:320,height:900},{width:390,height:450},{width:600,height:900}]) {
 test(`finance FAB leaves every part of More accessible at ${size.width}x${size.height}`,async({page})=>{
  await page.setViewportSize(size);await mockResponsiveApp(page);await loginResponsive(page);await page.goto('/minhasfinancas/transactions');
  const fab=page.getByTestId('mf-new-tx-fab'),nav=page.locator('.bottom-nav');await expect(fab).toBeVisible();
  const fb=await fab.boundingBox(),nb=await nav.boundingBox();expect(fb.y+fb.height).toBeLessThan(nb.y);
  const more=nav.getByRole('button',{name:'Mais',exact:true});
  expect(await more.evaluate(el=>{const r=el.getBoundingClientRect();return [0.15,0.5,0.85].every(f=>el.contains(document.elementFromPoint(r.x+r.width*f,r.y+r.height/2)));})).toBe(true);
  await more.click();await expect(page.locator('.bottom-sheet')).toBeVisible();
 });
}

test('an authenticated user cannot execute a fabricated action URL',async({page})=>{
 const {writes,row}=await medicalActions(page);await loginResponsive(page);
 const intent={ownerId:responsiveOwner,reminderId,remindAt:row().remind_at,action:'take',createdAt:new Date().toISOString(),requestId:'77777777-7777-4777-8777-777777777777'};
 await page.goto('/health/today#pc-notification='+encodeURIComponent(JSON.stringify(intent)));
 await expect(page.getByText('Esta ação expirou. Abra o registro para continuar.',{exact:true})).toBeVisible();expect(writes).toHaveLength(0);
});
