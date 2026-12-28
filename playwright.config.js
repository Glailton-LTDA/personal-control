/* global process */
import { defineConfig, devices } from '@playwright/test';

/**
 * @see https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  testDir: './tests-e2e',
  testIgnore: '**/push.spec.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:5173',
    launchOptions: process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : undefined,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    locale: 'pt-BR',
    storageState: {
      origins: [
        {
          origin: 'http://localhost:5173',
          localStorage: [
            { name: 'pc_e2e_test', value: 'true' }
          ]
        }
      ]
    }
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'iphone-webkit',
      testMatch: ['**/trips_checklists.spec.js', '**/responsive.spec.js', '**/actions.spec.js', '**/sync_center.spec.js', '**/performance.spec.js', '**/medical_guide_visual.spec.js', '**/finance_editing.spec.js'],
      use: { ...devices['iPhone 13'], browserName: 'webkit', launchOptions: {} },
    },
  ],

  /* Run your local dev server before starting the tests */
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
  },
});
