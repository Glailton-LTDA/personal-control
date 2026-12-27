import { test, expect } from "@playwright/test";
import { mockResponsiveApp, loginResponsive } from "./helpers/responsive";
for (const width of [320, 768, 1440])
  test(`marks all 55 notices as read across pages without changing doses or push at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 950 });
    const table = await mockResponsiveApp(page);
    table.health_reminders = Array.from({ length: 55 }, (_, i) => ({
      id: `reminder-${i}`,
      medication_id: "medication",
      medication: { name: `Medicamento sintético ${i}` },
      scheduled_at: "2026-01-01T08:00:00Z",
      remind_at: `2026-01-01T08:${String(i).padStart(2, "0")}:00Z`,
      inbox_created_at: "2026-01-01T00:00:00Z",
      dismissed_at: null,
      delivered_at: null,
    }));
    const business = [];
    page.on("request", (request) => {
      if (
        request.method() !== "GET" &&
        /health_dose_record|health_reminders\?|mf_atomic|mf_save_tx/.test(
          request.url(),
        )
      )
        business.push(request.url());
    });
    await loginResponsive(page);
    const bell = page.getByTestId("global-notifications-bell");
    await expect(
      bell.getByLabel("55 notificações", { exact: true }),
    ).toBeVisible();
    await bell.click();
    const dialog = page.getByRole("dialog", {
      name: "Notificações",
      exact: true,
    });
    await expect(dialog.getByTestId(/^notification-health:/)).toHaveCount(20);
    await expect(
      dialog.getByRole("button", {
        name: "Marcar todas como lidas",
        exact: true,
      }),
    ).toBeInViewport();
    await dialog
      .getByRole("button", { name: "Marcar todas como lidas", exact: true })
      .click();
    await expect(
      dialog.getByText(
        "Notificações marcadas como lidas. Os lembretes continuam programados.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog.getByTestId(/^notification-health:/)).toHaveCount(0);
    expect(table._notificationReads.calls).toHaveLength(1);
    expect(table._notificationReads.calls[0].p_sources.sort()).toEqual([
      "cars",
      "health",
      "minhasfinancas",
    ]);
    expect(business).toEqual([]);
    expect(
      table.health_reminders.every(
        (row) => row.dismissed_at === null && row.delivered_at === null,
      ),
    ).toBe(true);
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: `/workspace/artifacts/service-catalog-2.21/read-all-${width}.png`,
    });
    await page.reload();
    await expect(bell).toBeVisible({ timeout: 15000 });
    await bell.click();
    await expect(page.getByTestId(/^notification-health:/)).toHaveCount(0);
  });
test("marks one notice as read without opening a record and preserves all remaining notices", async ({
  page,
}) => {
  const table = await mockResponsiveApp(page);
  table.health_reminders = [
    {
      id: "one",
      appointment_id: "appointment",
      appointment: { name: "Consulta sintética" },
      scheduled_at: "2026-01-01T08:00:00Z",
      remind_at: "2026-01-01T08:00:00Z",
    },
    {
      id: "two",
      exam_id: "exam",
      exam: { name: "Exame sintético" },
      scheduled_at: "2026-01-01T09:00:00Z",
      remind_at: "2026-01-01T09:00:00Z",
    },
  ];
  await loginResponsive(page);
  const bell = page.getByTestId("global-notifications-bell");
  await expect(
    bell.getByLabel("2 notificações", { exact: true }),
  ).toBeVisible();
  await bell.click();
  const before = page.url();
  await page
    .getByTestId("notification-health:one")
    .getByRole("button", { name: "Marcar como lida", exact: true })
    .click();
  await expect(page.getByTestId("notification-health:one")).toHaveCount(0);
  await expect(page.getByTestId("notification-health:two")).toBeVisible();
  expect(page.url()).toBe(before);
  expect(table._notificationReads.calls[0].p_items[0].key).toBe("health:one");
});
