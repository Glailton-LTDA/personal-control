import { test, expect } from '@playwright/test';
import {
  mockResponsiveApp,
  loginResponsive,
  responsiveOwner,
  layoutProblems,
} from './helpers/responsive';

test.describe('PC-004 sync center', { tag: '@responsive' }, () => {
  for (const width of [320, 768, 1440])
    for (const theme of ['light', 'dark']) {
      test(`local queue and safe retry at ${width}px in ${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 860 });
        await mockResponsiveApp(page, { theme });
        await loginResponsive(page);
        await page.goto('/settings/sync');
        await expect(page.getByTestId('sync-center')).toBeVisible();
        await expect(
          page.getByText('Nenhuma alteração pendente neste aparelho.', {
            exact: false,
          })
        ).toBeVisible();
        await page.waitForLoadState('networkidle');
        const requests = [];
        page.on('request', (request) => {
          if (request.url().includes('/rest/v1/')) requests.push(request);
        });
        await page.evaluate(async (owner) => {
          const { db } = await import('/src/lib/offline/db.js');
          await db.sync_queue.clear();
          await db.sync_queue.bulkAdd([
            {
              owner_id: owner,
              table_name: 'mf_accounts',
              record_id: 'synthetic',
              action: 'update',
              attempts: 5,
              created_at: '2026-11-30T12:00:00Z',
              payload: { id: 'synthetic', user_id: owner, name: 'Synthetic' },
            },
            {
              owner_id: 'other',
              table_name: 'music_songs',
              record_id: 'foreign',
              action: 'update',
              attempts: 5,
              payload: { title: 'Foreign private title' },
            },
            {
              table_name: 'music_songs',
              record_id: 'legacy',
              action: 'update',
              attempts: 5,
            },
          ]);
        }, responsiveOwner);
        await expect(page.getByRole('listitem')).toHaveCount(1);
        await expect(
          page.getByText('Requer nova tentativa', { exact: true })
        ).toBeVisible();
        await expect(page.getByText('Foreign private title')).toHaveCount(0);
        await page
          .getByRole('combobox', { name: 'Módulo' })
          .selectOption('music');
        await expect(
          page.getByText('Nenhuma pendência neste módulo.')
        ).toBeVisible();
        await page
          .getByRole('combobox', { name: 'Módulo' })
          .selectOption('all');
        await page.context().setOffline(true);
        await expect(
          page.getByRole('button', { name: 'Tentar novamente', exact: true })
        ).toBeDisabled();
        await expect(
          page.getByText('Sem conexão.', { exact: false })
        ).toBeVisible();
        await page.context().setOffline(false);
        await expect(
          page.getByRole('button', { name: 'Tentar novamente', exact: true })
        ).toBeEnabled();
        const layout = await layoutProblems(page);
        expect(layout.document).toBeLessThanOrEqual(width + 2);
        expect(layout.outside).toEqual([]);
        const action = await page
          .getByRole('button', {
            name: 'Enviar pendências (até 100)',
            exact: true,
          })
          .boundingBox();
        expect(action.y + action.height).toBeLessThanOrEqual(860);
        expect(requests).toHaveLength(0);
        await page
          .getByRole('button', { name: 'Tentar novamente', exact: true })
          .dblclick();
        await expect(page.getByRole('listitem')).toHaveCount(0);
        const sends = requests.filter((request) => request.method() === 'POST');
        expect(sends).toHaveLength(1);
        expect(sends[0].url()).toContain('/mf_accounts');
        expect(
          requests.filter((request) => request.method() === 'GET')
        ).toHaveLength(0);
        const remaining = await page.evaluate(async () =>
          (await import('/src/lib/offline/db.js')).db.sync_queue.count()
        );
        expect(remaining).toBe(2);
      });
    }
  test('two tabs serialize a pending write using the same browser lock', async ({ page, context }) => {
    await mockResponsiveApp(page);
    await loginResponsive(page);
    await page.goto('/settings/sync');
    await expect(page.getByTestId('sync-center')).toBeVisible();
    await page.evaluate(async (owner) => {
      const { db } = await import('/src/lib/offline/db.js');
      await db.sync_queue.clear();
      await db.sync_queue.add({ owner_id: owner, table_name: 'mf_accounts', record_id: 'synthetic', action: 'update', attempts: 5, payload: { id: 'synthetic', user_id: owner } });
    }, responsiveOwner);
    const second = await context.newPage();
    await mockResponsiveApp(second);
    await second.goto('/settings/sync');
    await expect(second.getByRole('listitem')).toHaveCount(1);
    let release, started, sends = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    const requestStarted = new Promise((resolve) => { started = resolve; });
    for (const tab of [page, second]) await tab.route('**/rest/v1/mf_accounts*', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sends += 1; started();
      await gate;
      await route.fulfill({ json: [] });
    });
    await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await requestStarted;
    await second.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await expect(second.getByRole('button', { name: 'Enviando…', exact: true })).toBeDisabled();
    release();
    await expect(page.getByRole('listitem')).toHaveCount(0);
    await expect(second.getByRole('listitem')).toHaveCount(0);
    expect(sends).toBe(1);
    await second.close();
  });
  test('signed-out access does not read or send module data', async ({
    page,
  }) => {
    await mockResponsiveApp(page);
    const requests = [];
    page.on('request', (request) => {
      if (request.url().includes('/rest/v1/')) requests.push(request.url());
    });
    await page.goto('/settings/sync');
    await expect(page.locator('input[type=email]')).toBeVisible();
    await expect(page.getByTestId('sync-center')).toHaveCount(0);
    expect(requests).toHaveLength(0);
  });
});
