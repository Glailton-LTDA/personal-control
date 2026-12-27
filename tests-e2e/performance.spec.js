import { test, expect } from '@playwright/test';
import { mockResponsiveApp, loginResponsive } from './helpers/responsive';

test.describe('PC-005 request budgets', { tag: '@responsive' }, () => {
  for (const width of [320, 768, 1440])
    test(`authenticated budgets at ${width}px`, async ({ page }) => {
      test.setTimeout(90000);
      await page.setViewportSize({ width, height: 900 });
      await mockResponsiveApp(page);
      const requests = [];
      page.on('request', (request) => {
        if (!request.url().includes('/rest/v1/')) return;
        const url = new URL(request.url());
        requests.push({
          table: url.pathname.split('/').at(-1),
          method: request.method(),
          select: url.searchParams.get('select'),
          owner: url.searchParams.get('user_id'),
          limit: url.searchParams.get('limit'),
        });
      });
      await page.goto('/');
      await expect(page.locator('input[type=email]')).toBeVisible();
      expect(requests).toHaveLength(0);
      await loginResponsive(page);
      await page.waitForLoadState('networkidle');
      expect(
        requests.some((r) =>
          ['finance_categories', 'finance_responsibles'].includes(r.table)
        )
      ).toBe(false);
      await expect
        .poll(
          () =>
            requests.filter((r) =>
              ['mf_transactions', 'health_notification_inbox'].includes(r.table)
            ).length
        )
        .toBe(2);
      // One shared, cached read-state request replaces per-notification reading calls.
      expect(requests.filter(r => r.table === "notification_read_state")).toHaveLength(1);
      expect(requests.some(r => r.table === "car_service_catalog")).toBe(false);
      expect(requests, JSON.stringify(requests)).toHaveLength(7);
      const carsFeed = requests.filter((r) => r.table === 'car_plan_status');
      expect(carsFeed).toHaveLength(1);
      expect(carsFeed[0].owner).toBe('eq.11111111-1111-4111-8111-111111111111');
      expect(carsFeed[0].limit).toBe('51');
      expect(carsFeed[0].select).not.toContain('*');

      requests.length = 0;
      await page.goto('/minhasfinancas/accounts');
      await expect(
        page.getByRole('heading', { name: 'Contas', exact: true })
      ).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect
        .poll(async () =>
          page.evaluate(async () =>
            Boolean(
              await (
                await import('/src/lib/offline/db.js')
              ).db.cache_meta.get(
                'mf-snapshot:11111111-1111-4111-8111-111111111111'
              )
            )
          )
        )
        .toBe(true);
      expect(
        requests.filter(
          (r) => r.table === 'mf_user_prefs' && r.method === 'GET'
        )
      ).toHaveLength(1);
      expect(requests.filter((r) => r.table === 'notification_read_state')).toHaveLength(1);
      // Keep the existing finance budget; account separately for the one shared
      // read-state request added by the global notification center.
      expect(requests.filter((r) => !['car_plan_status', 'notification_read_state'].includes(r.table)).length).toBeLessThanOrEqual(35);
      expect(requests.filter((r) => r.table === 'car_plan_status')).toHaveLength(1);
      expect(
        requests
          .filter((r) => r.table === 'mf_saved_reports')
          .every((r) => !r.select?.includes('*'))
      ).toBe(true);

      requests.length = 0;
      await page.goto('/minhasfinancas/transactions');
      await expect(page.getByTestId('mf-transacoes')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(
        requests.filter((r) => r.table === 'mf_saved_reports')
      ).toHaveLength(0);
      expect(requests.filter((r) => r.table === 'notification_read_state')).toHaveLength(1);
      expect(requests.filter((r) => !['car_plan_status', 'notification_read_state'].includes(r.table)).length).toBeLessThanOrEqual(28);
      expect(requests.filter((r) => r.table === 'car_plan_status')).toHaveLength(1);

      requests.length = 0;
      await page.goto('/cars/list');
      await expect(
        page
          .getByRole('button', { name: 'Adicionar Carro', exact: true })
          .first()
      ).toBeVisible();
      await page.waitForLoadState('networkidle');
      // StrictMode can replay effects; the first request may be aborted before
      // reaching the network. Neither selection nor rendering may add a wave.
      for (const table of ['cars', 'car_shares']) {
        const reads = requests.filter((r) => r.table === table);
        expect(reads.length).toBeGreaterThan(0);
        expect(reads.length).toBeLessThanOrEqual(2);
        expect(reads.every((r) => r.limit === '201' && !r.select?.includes('*'))).toBe(true);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width + 2);
    });
});
