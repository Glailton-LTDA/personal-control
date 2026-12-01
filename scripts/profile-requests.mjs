// Local production-build benchmark with synthetic, isolated data only.
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { mockResponsiveApp } from '../tests-e2e/helpers/responsive.js';

const baseURL = new URL(process.env.PC_PROFILE_URL || 'http://127.0.0.1:4173');
if (!['localhost', '127.0.0.1', '[::1]'].includes(baseURL.hostname))
  throw new Error('The benchmark only supports a loopback server');
const output =
  process.env.PC_PROFILE_OUTPUT ||
  path.join(os.tmpdir(), 'personal-control-profile.json');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    serviceWorkers: 'block',
  });
  // Page fixture routes fulfill auth/data requests. Any other external request is blocked.
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL.origin
      ? route.continue()
      : route.abort()
  );
  const page = await context.newPage();
  await mockResponsiveApp(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let log = [];
  const pending = new Set();
  let lastActivity = Date.now();
  page.on('request', (r) => {
    pending.add(r);
    lastActivity = Date.now();
  });
  for (const event of ['requestfinished', 'requestfailed'])
    page.on(event, (r) => {
      pending.delete(r);
      lastActivity = Date.now();
    });
  const settle = () =>
    expect
      .poll(() => pending.size === 0 && Date.now() - lastActivity > 600, {
        timeout: 15000,
      })
      .toBe(true);
  page.on('request', (r) => {
    if (r.url().includes('/rest/v1/')) {
      const u = new URL(r.url());
      log.push({
        endpoint: u.pathname.split('/').at(-1),
        method: r.method(),
        select: u.searchParams.get('select'),
        paginated: u.searchParams.has('limit') || Boolean(r.headers().range),
        hasOwner: u.searchParams.has('user_id'),
      });
    }
  });
  await page.goto(new URL('/', baseURL).href);
  await settle();
  const unsigned = { requests: log.length };
  await page.locator('input[type=email]').fill('responsive@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByTestId('welcome-message').waitFor();
  await settle();
  const baseline = {
    requests: log.length,
    byEndpoint: Object.fromEntries(
      [...new Set(log.map((r) => r.endpoint))].map((k) => [
        k,
        log.filter((r) => r.endpoint === k).length,
      ])
    ),
  };
  const routes = [];
  for (const route of [
    'myday',
    'minhasfinancas/accounts',
    'minhasfinancas/transactions',
    'health/today',
    'health/appointments',
    'trips/list',
    'music/repertoire',
    'investments/dashboard',
    'cars/list',
    'settings/sync',
    'health/appointments',
  ]) {
    log = [];
    const start = Date.now();
    await page.goto(new URL('/', baseURL).href + route);
    await page.locator('main').first().waitFor();
    await expect(
      page.locator('main').first().locator(':scope > div').first()
    ).toHaveCSS('opacity', '1');
    await settle();
    routes.push({
      route,
      local_settle_ms: Date.now() - start,
      requests: log.length,
      byEndpoint: Object.fromEntries(
        [...new Set(log.map((r) => r.endpoint))].map((k) => [
          k,
          log.filter((r) => r.endpoint === k).length,
        ])
      ),
      requests_detail: log.slice(),
    });
  }
  await page.goto(new URL('/launchpad', baseURL).href);
  await page.getByTestId('welcome-message').waitFor();
  await settle();
  log = [];
  const idleStart = Date.now();
  await page.evaluate(
    () => new Promise((resolve) => setTimeout(resolve, 60000))
  );
  await settle();
  const idle = {
    observed_ms: Date.now() - idleStart,
    requests: log.length,
    byEndpoint: Object.fromEntries(
      [...new Set(log.map((r) => r.endpoint))].map((k) => [
        k,
        log.filter((r) => r.endpoint === k).length,
      ])
    ),
  };
  const result = {
    method:
      'production build, synthetic API responses, desktop full page navigation (cold React Query cache); settle includes a network-quiescence observation window, not production latency',
    unsigned,
    baseline,
    routes,
    idle,
    errors,
  };
  fs.writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify(
      { ...result, routes: routes.map(({ requests_detail, ...r }) => r) },
      null,
      2
    )
  );
  console.log(`Saved benchmark: ${output}`);
  if (errors.length)
    throw new Error('The benchmark observed application errors');
} finally {
  await browser.close();
}
