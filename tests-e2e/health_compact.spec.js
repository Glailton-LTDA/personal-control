import { test, expect } from '@playwright/test';
import { mockResponsiveApp, loginResponsive } from './helpers/responsive';

for (const width of [320, 768, 1440]) {
  test(`compact guide, scrolling tabs and one-tap doses at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    await mockResponsiveApp(page);
    let status = null, recordVersion = 0;
    const writes = [];
    const scheduled = '2026-01-01T08:00:00Z';
    const row = () => ({ id: 'compact-test', name: 'Medicamento de exemplo', dose: '1 comprimido',
      status: 'active', row_version: 1, timezone: 'UTC',
      schedule: { mode: 'interval', timezone: 'UTC', interval_minutes: 1440 },
      total_predicted: 90, taken_total: status === 'taken' ? 1 : 0, next_at: scheduled,
      today: { slots: [{ scheduled_at: scheduled, status: status || 'missed', record_version: status ? recordVersion : 0, planned_amount: '1 comprimido' }] } });
    await page.route('**/rest/v1/rpc/health_treatment_list', route => route.fulfill({ json: { rows: [row()], has_more: false } }));
    await page.route('**/rest/v1/rpc/health_treatment_dashboard', route => route.fulfill({ json: { today: { planned: 1, taken: status === 'taken' ? 1 : 0 } } }));
    for (const [rpc, value] of [['health_dose_record', true], ['health_dose_undo', false]]) {
      await page.route(`**/rest/v1/rpc/${rpc}`, route => {
        writes.push(route.request().postDataJSON()); status = value ? route.request().postDataJSON().p_status : null; recordVersion++;
        return route.fulfill({ json: { row_version: recordVersion } });
      });
    }
    await loginResponsive(page);
    await page.goto('/health/medications');
    const card = page.locator('.health-dose-card');
    await expect(card.getByText('Medicamento de exemplo')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Encerrar', exact: true })).toBeHidden();
    await expect(card.getByRole('progressbar', { name: 'Progresso das doses tomadas' })).toHaveAttribute('max', '90');
    await expect(card.locator('progress')).toHaveAttribute('value', '0');
    await card.locator('.health-dose-button').click();
    await expect(card.locator('.health-dose-button')).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('progress')).toHaveAttribute('value', '1');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await card.locator('.health-dose-button').click();
    await expect(card.locator('.health-dose-button')).toHaveAttribute('aria-pressed', 'false');
    await expect(card.locator('progress')).toHaveAttribute('value', '0');
    await expect(card.locator('.health-dose-button')).toHaveClass(/health-dose-skipped/);
    await card.locator('.health-dose-button').click();
    await expect(card.locator('.health-dose-button')).toHaveClass(/health-dose-missed/);
    expect(writes).toHaveLength(3);
    expect(writes[1].p_status).toBe('skipped');
    await card.locator('summary').click();
    await expect(card.getByRole('button', { name: 'Encerrar', exact: true })).toBeVisible();
    await card.locator('summary').press('Escape');
    await expect(card.getByRole('button', { name: 'Encerrar', exact: true })).toBeHidden();
    const nav = page.locator('.health-module-tabs');
    await nav.getByRole('link', { name: 'Documentos', exact: true }).click();
    await expect(nav.getByRole('link', { name: 'Documentos', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Documentos', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 2);
    await nav.getByRole('link', { name: 'Hoje', exact: true }).click();
    await expect(page.locator('.health-today-layout .health-dose-card')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('guide-today.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 2);
  });
}
