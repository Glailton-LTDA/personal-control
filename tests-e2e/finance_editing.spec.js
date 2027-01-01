import { test, expect } from "@playwright/test";
import {
  mockResponsiveApp,
  loginResponsive,
  responsiveOwner,
} from "./helpers/responsive";
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization,apikey,x-client-info,content-type,api-version",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
};
for (const width of [320, 768, 1440])
  test(
    `recent amount badges and transfer destination editing at ${width}px`,
    { tag: "@responsive" },
    async ({ page }) => {
      test.setTimeout(90000);
      await page.setViewportSize({ width, height: 950 });
      const table = await mockResponsiveApp(page, {
        theme: width === 768 ? "light" : "dark",
      });
      const today = new Date().toISOString().slice(0, 10);
      table.mf_accounts = ["A", "B", "C"].map((name, i) => ({
        id: `bank-${name}`,
        name: `Conta ${name}`,
        user_id: responsiveOwner,
        currency: "BRL",
        account_type: "CORRENTE",
        initial_balance: 100,
        sort_order: i,
      }));
      table.mf_accounts.push({
        id: "usd",
        name: "Conta USD",
        user_id: responsiveOwner,
        currency: "USD",
        account_type: "CORRENTE",
      });
      table.mf_transactions = [32, 30, 28].map((amount, i) => ({
        id: `water-${i}`,
        user_id: responsiveOwner,
        account_id: "bank-A",
        type: "DESPESA",
        description: "Água",
        amount,
        payment_date: `2026-01-0${3 - i}`,
        status: "PAGO",
        recurrence: "NONE",
      }));
      table.mf_transactions.push({
        id: "transfer",
        user_id: responsiveOwner,
        account_id: "bank-A",
        transfer_account_id: "bank-B",
        type: "TRANSFERENCIA",
        description: "Transferência sintética",
        amount: 12.34,
        payment_date: today,
        effective_date: today,
        status: "PAGO",
        recurrence: "NONE",
        notes: "Preservar observação",
      });
      const recent = [],
        updates = [],
        creations = [];
      await page.route("**/rest/v1/rpc/mf_recent_amounts", async (route) => {
        if (route.request().method() === "OPTIONS")
          return route.fulfill({ status: 204, headers });
        const args = route.request().postDataJSON();
        recent.push(args);
        const rows = table.mf_transactions
          .filter(
            (row) =>
              row.description === args.p_description &&
              row.type === args.p_type &&
              row.status !== "CANCELADO" &&
              row.amount > 0 &&
              row.payment_date <= args.p_before &&
              table.mf_accounts.find((a) => a.id === row.account_id)
                ?.currency === args.p_currency,
          )
          .sort((a, b) => b.payment_date.localeCompare(a.payment_date))
          .slice(0, 3);
        return route.fulfill({
          headers,
          json: rows.map((row) => ({
            id: row.id,
            amount: row.amount.toFixed(2),
            payment_date: row.payment_date,
          })),
        });
      });
      await page.route("**/rest/v1/mf_transactions*", async (route) => {
        if (route.request().method() === "POST")
          creations.push(route.request().postDataJSON());
        if (route.request().method() !== "PATCH") return route.fallback();
        const id = new URL(route.request().url()).searchParams
            .get("id")
            ?.slice(3),
          patch = route.request().postDataJSON();
        updates.push({ id, patch });
        const row = table.mf_transactions.find((row) => row.id === id);
        Object.assign(row, patch);
        return route.fulfill({ headers, json: row });
      });
      await page.goto("/");
      await expect(page.locator("input[type=email]")).toBeVisible();
      expect(recent).toHaveLength(0);
      await loginResponsive(page);
      await page.goto("/minhasfinancas/transactions");
      await expect(page.getByTestId("mf-transacoes")).toBeVisible();
      const openExpense = async () => {
        const add = page.getByTestId("mf-new-tx");
        if (await add.isVisible()) await add.click();
        else await page.getByTestId("mf-new-tx-fab").click();
        await page.getByTestId("mf-add-opt-expense").click();
      };
      await openExpense();
      await page.getByTestId("mf-tx-description").fill("Ag");
      await expect(page.getByTestId("mf-tx-suggest-item-0")).toBeVisible();
      expect(recent).toHaveLength(0);
      await page.getByTestId("mf-tx-suggest-item-0").click();
      await expect(page.getByTestId("mf-recent-amount")).toHaveCount(3);
      await expect(page.getByTestId("mf-tx-amount")).toHaveValue("");
      await page.getByTestId("mf-recent-amount").nth(1).click();
      await expect(page.getByTestId("mf-tx-amount")).toHaveValue("30,00");
      expect(recent).toHaveLength(1);
      expect(recent[0]).toMatchObject({
        p_description: "Água",
        p_type: "DESPESA",
        p_currency: "BRL",
      });
      await expect(page.getByTestId("mf-tx-save")).toBeInViewport();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `/workspace/artifacts/finance-services-2.22/amounts-${width}.png`,
      });
      await page.getByTestId("mf-tx-cancel").click();
      await openExpense();
      await page.getByTestId("mf-tx-description").fill("Ag");
      await page.getByTestId("mf-tx-suggest-item-0").click();
      await expect(page.getByTestId("mf-recent-amount")).toHaveCount(3);
      expect(recent).toHaveLength(1);
      await page.getByTestId("mf-tx-cancel").click();
      const edit = page.getByTestId("mf-tx-edit-transfer");
      if (await edit.isVisible()) await edit.click();
      else await page.getByTestId("mf-tx-open-transfer").click();
      await page.getByTestId("mf-tx-detail-edit").click();
      await expect(
        page.getByRole("heading", {
          name: "Editar transferência",
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByTestId("mf-tx-transfer-from")).toContainText(
        "Conta A",
      );
      await expect(page.getByTestId("mf-tx-transfer-to")).toContainText(
        "Conta B",
      );
      await page.getByTestId("mf-tx-transfer-to").click();
      await expect(
        page.getByTestId("mf-tx-transfer-to-option-usd"),
      ).toHaveCount(0);
      await page.getByTestId("mf-tx-transfer-to-option-bank-C").click();
      await expect(page.getByTestId("mf-tx-amount")).toHaveValue("12,34");
      await expect(page.getByTestId("mf-tx-save")).toBeInViewport();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `/workspace/artifacts/finance-services-2.22/transfer-${width}.png`,
      });
      await page.getByTestId("mf-tx-save").click();
      await expect(page.getByTestId("mf-tx-screen")).toBeHidden();
      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatchObject({
        id: "transfer",
        patch: {
          type: "TRANSFERENCIA",
          account_id: "bank-A",
          transfer_account_id: "bank-C",
          status: "PAGO",
          amount: 12.34,
          effective_date: today,
          notes: "Preservar observação",
        },
      });
      expect(creations).toHaveLength(0);
      expect(recent).toHaveLength(1);
      expect(table.mf_transactions).toHaveLength(4);
    },
  );

for (const width of [320, 768, 1440])
  test(
    `anticipation fields stay aligned with wrapping labels at ${width}px`,
    { tag: "@responsive" },
    async ({ page }) => {
      test.setTimeout(90000);
      await page.setViewportSize({ width, height: 950 });
      const table = await mockResponsiveApp(page, {
        theme: width === 768 ? "light" : "dark",
      });
      const today = new Date().toISOString().slice(0, 10);
      table.mf_accounts.push({
        id: "test-card",
        user_id: responsiveOwner,
        name: "Cartão de teste",
        account_type: "CARTAO",
        currency: "BRL",
        closing_day: 10,
        due_day: 20,
        linked_account_id: "account",
        sort_order: 2,
      });
      table.mf_transactions = Array.from({ length: 6 }, (_, index) => {
        const date = new Date(`${today}T12:00:00Z`);
        date.setUTCMonth(date.getUTCMonth() + index - 2);
        return {
          id: `purchase-${index + 1}`,
          user_id: responsiveOwner,
          account_id: "test-card",
          type: "DESPESA",
          description: "Compra sintética parcelada",
          amount: 33.3,
          payment_date: date.toISOString().slice(0, 10),
          status: "PAGO",
          installments_current: index + 1,
          installments_total: 6,
          parent_transaction_id: index ? "purchase-1" : null,
          invoice_close: `${date.toISOString().slice(0, 7)}-10`,
        };
      });
      await loginResponsive(page);
      await page.goto("/minhasfinancas/transactions");
      await expect(page.getByTestId("mf-transacoes")).toBeVisible();
      await page
        .getByTestId(
          width <= 768 ? "mf-tx-open-purchase-3" : "mf-tx-edit-purchase-3",
        )
        .click();
      await page.getByTestId("mf-tx-detail-menu").click();
      await page.getByTestId("mf-tx-detail-menu-anticipate").click();
      const modal = page.getByTestId("mf-card-anticipate-modal");
      const count = modal.getByTestId("mf-card-anticipate-count");
      const discount = modal.getByTestId("mf-card-anticipate-discount");
      await expect(count).toHaveValue("3");
      await discount.fill("166");
      await expect(discount).toHaveValue("1,66");
      // Exercise enlarged text too: the longer quantity label must wrap,
      // while controls in the same row still share their top/bottom edges.
      await page.addStyleTag({
        content:
          '[data-testid="mf-card-anticipate-modal"] .input-group label { font-size: 20px; }',
      });
      for (const locale of ["pt", "en", "es"]) {
        await page.evaluate(async (language) => {
          const { default: i18n } = await import("/src/i18n.js");
          await i18n.changeLanguage(language);
        }, locale);
        await expect
          .poll(async () => {
            const a = await count.boundingBox(),
              b = await discount.boundingBox();
            if (!a || !b) return false;
            if (width <= 600)
              return (
                b.y >= a.y + a.height &&
                Math.abs(a.x - b.x) < 1 &&
                Math.abs(a.width - b.width) < 1
              );
            return Math.abs(a.y - b.y) < 1 && Math.abs(a.height - b.height) < 1;
          })
          .toBe(true);
        if (width > 600 && locale === "pt") {
          const heights = await modal
            .locator(".form-grid label")
            .evaluateAll((labels) =>
              labels.map((el) => el.getBoundingClientRect().height),
            );
          expect(heights[0]).toBeGreaterThan(heights[1]);
        }
        await expect(
          modal.getByTestId("mf-card-anticipate-confirm"),
        ).toBeInViewport();
        expect(
          await modal
            .locator(".modal-content")
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true);
        if (locale === "pt")
          await page.screenshot({
            path: `/workspace/artifacts/card-anticipation-2.22.1/aligned-${width}.png`,
          });
      }
      await modal.getByTestId("mf-card-anticipate-cancel").click();
      await expect(modal).toBeHidden();
      expect(table.mf_transactions).toHaveLength(6);
    },
  );
