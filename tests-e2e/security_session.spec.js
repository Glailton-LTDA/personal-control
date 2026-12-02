import { test, expect } from '@playwright/test';
import { mockResponsiveApp, loginResponsive, responsiveOwner } from './helpers/responsive';

test('private drafts survive refresh but logout removes access without deleting unsent work', async ({ page }) => {
  await mockResponsiveApp(page);
  await page.route('**/auth/v1/logout*', (route) => route.fulfill({ status: 204 }));
  await page.goto('/');
  await loginResponsive(page);
  await page.waitForLoadState('networkidle');
  await page.evaluate(async (owner) => {
    sessionStorage.setItem('draft_finance_transaction_form', JSON.stringify({ description: 'Private synthetic draft' }));
    sessionStorage.setItem('music-session-state', JSON.stringify({ selectedSong: { title: 'Private synthetic song' } }));
    const { db } = await import('/src/lib/offline/db.js');
    const { saveSheet } = await import('/src/lib/offline/sheetCache.js');
    await saveSheet(owner,'same-song',new Blob(['synthetic PDF']),'private.pdf');
    await db.sync_queue.add({ owner_id: owner, table_name: 'mf_accounts', record_id: 'unsent', action: 'update', payload: { user_id: owner }, attempts: 0 });
  }, responsiveOwner);
  await page.reload();
  await expect(page.getByTestId('welcome-message')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => sessionStorage.getItem('draft_finance_transaction_form'))).toContain('Private synthetic draft');
  await page.evaluate(async () => {
    const { supabase } = await import('/src/lib/supabase.js');
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) throw error;
  });
  await expect(page.locator('input[type=email]')).toBeVisible();
  const result = await page.evaluate(async () => {
    const { offlineIdentity } = await import('/src/lib/offline/owner.js');
    const { db } = await import('/src/lib/offline/db.js');
    const {readSheet}=await import('/src/lib/offline/sheetCache.js');
    let blocked=false;try{await readSheet('11111111-1111-4111-8111-111111111111','same-song');}catch{blocked=true;}
    return { blocked, blobs: await db.sheet_blobs.count(), owner: await offlineIdentity(), draft: sessionStorage.getItem('draft_finance_transaction_form'), music: sessionStorage.getItem('music-session-state'), queue: await db.sync_queue.count() };
  });
  expect(result).toEqual({ blocked: true, blobs: 1, owner: null, draft: null, music: null, queue: 1 });
});
