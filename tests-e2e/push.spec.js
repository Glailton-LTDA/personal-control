import notificationConfig from '../supabase/functions/_shared/notification-preferences.json' with {type:'json'};
import { test, expect } from '@playwright/test';
const OWNER = '11111111-1111-4111-8111-111111111111';
async function openSettings(
  page,
  {
    language = 'pt',
    enabled = false,
    blocked = false,
    failDisable = false,
  } = {},
) {
  const user = {
    id: OWNER,
    email: 'push-test@example.com',
    user_metadata: { name: 'Test' },
  };
  let medicationDetails = false;
  let preferences={...notificationConfig.defaults};
  const preferenceReads=[],preferenceWrites=[];
  const privacyWrites = [];
  let row = enabled
    ? {
        id: 'device',
        user_id: OWNER,
        endpoint: 'https://fcm.googleapis.com/device',
        p256dh: 'key',
        auth: 'auth',
        enabled: true,
        language,
      }
    : null;
  const requests = [];
  await page.addInitScript(
    ({ language, enabled, blocked }) => {
      localStorage.setItem('i18nextLng', language);
      localStorage.setItem('personal-control-theme', 'light');
      window.__pushCalls = { permission: 0, subscribe: 0, unsubscribe: 0 };
      let current;
      const create = () => ({
        endpoint: 'https://fcm.googleapis.com/device',
        toJSON: () => ({
          endpoint: 'https://fcm.googleapis.com/device',
          keys: { p256dh: 'key', auth: 'auth' },
        }),
        unsubscribe: async () => {
          window.__pushCalls.unsubscribe++;
          current = null;
          return true;
        },
      });
      current = enabled ? create() : null;
      const registration = {
        pushManager: {
          getSubscription: async () => current,
          subscribe: async () => {
            window.__pushCalls.subscribe++;
            current = create();
            return current;
          },
        },
      };
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: async () => registration,
          register: async () => registration,
          ready: Promise.resolve(registration),
        },
      });
      Object.defineProperty(Notification, 'permission', {
        configurable: true,
        get: () => (blocked ? 'denied' : 'granted'),
      });
      Notification.requestPermission = async () => {
        window.__pushCalls.permission++;
        return blocked ? 'denied' : 'granted';
      };
    },
    { language, enabled, blocked },
  );
  await page.route('**/auth/v1/**', (route) =>
    route.fulfill({
      json: route.request().url().includes('/token')
        ? {
            access_token: 'fake-token',
            token_type: 'bearer',
            expires_in: 3600,
            refresh_token: 'fake-refresh',
            user,
          }
        : user,
    }),
  );
  await page.route('**/rest/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split('/').at(-1);
    if (table === 'push_subscriptions') {
      requests.push({
        url,
        method: request.method(),
        body: request.postDataJSON(),
      });
      if (request.method() === 'POST') {
        row = { ...request.postDataJSON(), id: 'device' };
        return route.fulfill({ json: { id: 'device' } });
      }
      if (request.method() === 'PATCH') {
        if (failDisable && request.postDataJSON().enabled === false)
          return route.fulfill({
            status: 500,
            json: { message: 'test failure' },
          });
        row = { ...row, ...request.postDataJSON() };
        return route.fulfill({ json: { id: 'device' } });
      }
      return route.fulfill({ json: row });
    }
    if (table === 'notification_settings') {
      if(request.method()==='GET' && url.searchParams.get('select')?.includes('push_medications_enabled')) preferenceReads.push(url);
      if(request.method()==='POST' && Object.keys(request.postDataJSON()).some(key=>key in notificationConfig.defaults)){
        preferenceWrites.push(request.postDataJSON());preferences={...preferences,...request.postDataJSON()};
      }
      if (request.method() === 'POST' && 'show_medication_details' in request.postDataJSON()) {
        privacyWrites.push(request.postDataJSON());
        medicationDetails = request.postDataJSON().show_medication_details;
      }
      return route.fulfill({
        json: {
          ...preferences,
          show_medication_details: medicationDetails,
          menu_order: ['launchpad', 'health', 'minhasfinancas', 'settings'],
          visible_modules: [
            'launchpad',
            'health',
            'minhasfinancas',
            'settings',
          ],
        },
      });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/settings/general');
  await page.locator('input[type=email]').fill(user.email);
  await page.locator('input[type=password]').fill('test-password');
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('global-push-settings')).toBeVisible();
  return { requests, getRow: () => row, privacyWrites,preferenceReads,preferenceWrites,getPreferences:()=>preferences };
}
const routeTo = (page, tab) =>
  page.evaluate(
    (tab) =>
      window.dispatchEvent(
        new CustomEvent('set-active-tab', { detail: { tab } }),
      ),
    tab,
  );

for (const width of [320, 768, 1440]) {
  test(`one global toggle in app settings fits ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    const { requests, getRow } = await openSettings(page);
    const toggle = page.getByTestId('global-push-toggle');
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(getRow().enabled).toBe(true);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(getRow().enabled).toBe(false);
    const bad = await page.getByTestId('app-settings').evaluate((root) =>
      [root, ...root.querySelectorAll('*')]
        .filter(
          (el) =>
            el.getClientRects().length &&
            !['INPUT', 'SELECT', 'TEXTAREA', 'svg', 'path'].includes(
              el.tagName,
            ) &&
            // Decorative flag shapes are clipped; their ancestors are checked.
            !['hidden', 'clip'].includes(getComputedStyle(el).overflowX) &&
            getComputedStyle(el).display !== 'inline' &&
            el.scrollWidth > el.clientWidth + 2,
        )
        .map((el) => ({
          tag: el.tagName,
          text: el.textContent.slice(0, 100),
          class: el.className,
          width: el.clientWidth,
          scroll: el.scrollWidth,
          style: el.getAttribute('style'),
        })),
    );
    expect(bad).toEqual([]);
    await routeTo(page, 'health/today');
    await expect(page.getByTestId('health-guide')).toBeVisible();
    await expect(page.getByTestId('global-push-toggle')).toHaveCount(0);
    // Push remains global; the compact guide no longer repeats a settings card.
    await expect(page.getByRole('button', { name: 'Ajustar notificações', exact: true })).toHaveCount(0);
    await routeTo(page, 'settings/general');
    await expect(page.getByTestId('global-push-toggle')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(await page.evaluate(() => window.__pushCalls)).toEqual({
      permission: 1,
      subscribe: 1,
      unsubscribe: 1,
    });
    for (const request of requests) {
      expect(request.url.searchParams.get('select')).not.toContain('*');
      if (request.method === 'GET' || request.method === 'PATCH')
        expect(request.url.searchParams.get('user_id')).toBe(`eq.${OWNER}`);
    }
    if (width === 320)
      await page
        .getByTestId('global-push-settings')
        .screenshot({ path: '/tmp/global-push-settings-mobile.png' });
  });
}
test('a failed global opt-out does not cancel the browser or pretend to be off', async ({
  page,
}) => {
  await openSettings(page, { enabled: true, failDisable: true });
  const toggle = page.getByTestId('global-push-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(
    page.getByText('Não foi possível salvar a preferência. Tente novamente.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect((await page.evaluate(() => window.__pushCalls)).unsubscribe).toBe(0);
});
test('blocked permissions do not prompt or create a subscription', async ({
  page,
}) => {
  const { requests } = await openSettings(page, { blocked: true });
  await expect(page.getByTestId('global-push-toggle')).toBeDisabled();
  expect(await page.evaluate(() => window.__pushCalls.permission)).toBe(0);
  expect(requests.filter((row) => row.method === 'POST')).toHaveLength(0);
});
for (const [language, title, enable] of [
  ['en', 'App notifications', 'Enable on this device'],
  ['es', 'Notificaciones de la aplicación', 'Activar en este dispositivo'],
]) {
  test(`global settings translated to ${language}`, async ({ page }) => {
    await openSettings(page, { language });
    await expect(
      page.getByRole('heading', { name: title, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: enable, exact: true }),
    ).toBeEnabled();
  });
}

for (const width of [320, 768, 1440]) {
  test(`medication notification details require account opt-in at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    const { privacyWrites } = await openSettings(page);
    const checkbox = page.getByRole('checkbox', { name: 'Mostrar detalhes dos medicamentos nas notificações', exact: true });
    await expect(checkbox).toBeEnabled();
    await expect(checkbox).not.toBeChecked();
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    expect(privacyWrites.at(-1)).toEqual({ user_id: OWNER, show_medication_details: true });
    await page.reload();
    await expect(checkbox).toBeChecked();
    await checkbox.click();
    await expect(checkbox).not.toBeChecked();
    expect(privacyWrites.at(-1)).toEqual({ user_id: OWNER, show_medication_details: false });
    await expect(checkbox).toHaveCSS('width', '20px');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByTestId('global-push-settings').screenshot({ path: `test-results/dose-privacy-${width}.png`, animations: 'disabled' });
  });
}

for(const width of [320,768,1440]) test(`account notification preferences persist without extra bootstrap reads at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const state=await openSettings(page);
 const section=page.getByTestId('notification-account-preferences');await expect(section).toBeVisible();
 const medication=section.getByRole('checkbox',{name:'Medicamentos',exact:true});
 await expect(medication).toBeChecked();expect(state.preferenceReads).toHaveLength(1);
 expect(state.preferenceReads[0].searchParams.get('select')).toContain('menu_order');
 await medication.click();await expect(medication).not.toBeChecked();
 await section.getByText('Antecedências padrão',{exact:true}).click();
 await section.getByRole('combobox',{name:'Antes de cada dose',exact:true}).selectOption('15');
 await expect(section.getByRole('combobox',{name:'Antes de cada dose',exact:true})).toHaveValue('15');
 await section.getByRole('combobox',{name:'Antes do vencimento financeiro',exact:true}).selectOption('7');
 await expect(section.getByRole('combobox',{name:'Antes do vencimento financeiro',exact:true})).toHaveValue('7');
 expect(state.preferenceWrites).toHaveLength(3);
 expect(state.getPreferences()).toMatchObject({push_medications_enabled:false,default_medication_reminder_minutes:15,finance_reminder_days:7,push_exams_enabled:true});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 expect(await section.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
 await page.reload();await expect(page.getByTestId('notification-account-preferences').getByRole('checkbox',{name:'Medicamentos',exact:true})).not.toBeChecked();
 expect(state.preferenceReads).toHaveLength(2);
});
