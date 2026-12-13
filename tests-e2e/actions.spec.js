import { test, expect } from '@playwright/test';
import { mockResponsiveApp, loginResponsive } from './helpers/responsive';

async function inViewport(locator, page) {
  await expect(locator).toBeVisible();
  const rect = await locator.boundingBox();
  const size = page.viewportSize();
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(size.width + 1);
  expect(rect.y + rect.height).toBeLessThanOrEqual(size.height + 1);
}

test.describe('PC-003 persistent actions', { tag: '@responsive' }, () => {
  for (const width of [320, 768, 1440])
    for (const theme of ['light', 'dark']) {
      test(`record actions survive scrolling at ${width}px in ${theme}`, async ({
        page,
      }) => {
        test.setTimeout(90000);
        await page.setViewportSize({ width, height: 760 });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const tables = await mockResponsiveApp(page, { theme });
        tables.health_appointments[0].notes =
          'Observações sintéticas para acompanhamento da consulta. '.repeat(90);
        await loginResponsive(page);
        for (const route of [
          'health/appointments/appointment',
          'health/medications/medication',
          'minhasfinancas/accounts/account',
          'settings/general',
        ]) {
          await page.goto('/' + route);
          await page.waitForLoadState('networkidle');
          expect(errors, `Page errors on ${route}`).toEqual([]);
          if (route === 'health/medications/medication') {
            // Medication secondary actions now live in a compact disclosure.
            await inViewport(page.locator('.health-secondary-actions > summary'), page);
            continue;
          }
          const bar = page.locator('.action-bar[data-context=page]');
          await inViewport(bar, page);
          await page.evaluate(() =>
            window.scrollTo(0, document.documentElement.scrollHeight)
          );
          await inViewport(bar, page);
          if (width < 768) {
            const nav = await page.locator('.bottom-nav').boundingBox();
            const rect = await bar.boundingBox();
            expect(rect.y + rect.height).toBeLessThanOrEqual(nav.y);
          }
          for (const control of await bar.locator('button').all())
            await inViewport(control, page);
        }
        await page.goto('/health/appointments/appointment');
        await page.getByRole('button', { name: 'Editar', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page
          .getByRole('button', { name: 'Salvar', exact: true })
          .scrollIntoViewIfNeeded();
        const dialog = page.getByRole('dialog');
        await inViewport(
          dialog.getByRole('button', { name: 'Salvar', exact: true }),
          page
        );
        await dialog
          .getByRole('button', { name: 'Cancelar', exact: true })
          .click();
      });
    }
  for (const { width, height } of [
    { width: 320, height: 640 },
    { width: 768, height: 900 },
    { width: 390, height: 400 },
  ]) {
    test(`form actions visible before scrolling and after at ${width}x${height}`, async ({
      page,
    }) => {
      test.setTimeout(90000);
      await page.setViewportSize({ width, height });
      await mockResponsiveApp(page);
      await loginResponsive(page);
      for (const kind of ['car', 'investment', 'appointment']) {
        await page.goto(
          kind === 'car'
            ? '/cars/list'
            : kind === 'investment'
              ? '/investments/list'
              : '/health/appointments/appointment'
        );
        if (kind === 'car')
          await page
            .getByRole('button', { name: 'Adicionar Carro', exact: true })
            .first()
            .click();
        else if (kind === 'investment')
          await page.getByTitle('Novo Registro', { exact: true }).click();
        else
          await page
            .getByRole('button', { name: 'Editar', exact: true })
            .click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        if (kind === 'investment') {
          await expect(
            dialog.locator('.investment-record-header p')
          ).toHaveCount(0);
          expect(
            (await dialog.locator('.investment-record-header').boundingBox())
              .height
          ).toBeLessThanOrEqual(90);
        }
        await expect(dialog).toHaveCSS('opacity', '1');
        const submit =
          kind === 'car'
            ? dialog.locator('button.btn-primary').last()
            : dialog.locator('.action-bar button.btn-primary');
        await inViewport(submit, page);
        await submit.click({ trial: true });
        const last = dialog
          .locator(
            'input:not([type=checkbox]):visible,textarea:visible,select:visible'
          )
          .last();
        await last.scrollIntoViewIfNeeded();
        await last.focus();
        await inViewport(submit, page);
        const field = await last.boundingBox(),
          bar = await dialog.locator('.action-bar').boundingBox();
        expect(field.y + field.height).toBeLessThanOrEqual(bar.y + 1);
        const close = dialog.getByRole('button', {
          name: 'Fechar',
          exact: true,
        });
        await close.click();
        await expect(dialog).not.toBeVisible();
      }
    });
  }
  test('keyboard geometry moves the dock and shrinks dialogs without data requests', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.addInitScript(() => {
      const viewport = new EventTarget();
      viewport.height = innerHeight;
      viewport.offsetTop = 0;
      Object.defineProperty(window, 'visualViewport', {
        value: viewport,
        configurable: true,
      });
    });
    await mockResponsiveApp(page);
    await loginResponsive(page);
    await page.goto('/health/appointments/appointment');
    await page.waitForLoadState('networkidle');
    const requests = [];
    page.on('request', (r) => {
      if (r.url().includes('/rest/v1/')) requests.push(r.url());
    });
    await page.evaluate(() => {
      visualViewport.height = 320;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await expect(page.locator('html')).toHaveCSS(
      '--visible-viewport-height',
      '320px'
    );
    const bar = page.locator('.action-bar[data-context=page]');
    const rect = await bar.boundingBox();
    expect(rect.y + rect.height).toBeLessThanOrEqual(320);
    expect(requests).toHaveLength(0);
    await page.getByRole('button', { name: 'Editar', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(
      (await page.getByRole('dialog').boundingBox()).height
    ).toBeLessThanOrEqual(288);
    await inViewport(
      page
        .getByRole('dialog')
        .getByRole('button', { name: 'Salvar', exact: true }),
      page
    );
  });
});
