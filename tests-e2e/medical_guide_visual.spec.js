import { test, expect } from "@playwright/test";
import {
  mockResponsiveApp,
  loginResponsive,
  layoutProblems,
} from "./helpers/responsive";

async function mockTreatments(page, theme) {
  // Real timers keep navigation animations and session expiry intact. Choose a
  // real timezone with room for past and future doses on the same local day.
  const now = new Date(),
    offset = now.getUTCHours() < 4 || now.getUTCHours() > 20 ? 12 : 0;
  const timezone = offset ? "Etc/GMT-12" : "UTC";
  const local = new Date(now.getTime() + offset * 3600000),
    hour = local.getUTCHours();
  const today = local.toISOString().slice(0, 10);
  const day = (shift) =>
    new Date(Date.parse(`${today}T12:00:00Z`) + shift * 86400000)
      .toISOString()
      .slice(0, 10);
  const times = {
    first: `${String(hour - 3).padStart(2, "0")}:00`,
    late: `${String(hour - 1).padStart(2, "0")}:00`,
    future: `${String(hour + 1).padStart(2, "0")}:00`,
  };
  const instant = (date, time) =>
    new Date(
      Date.parse(`${date}T${time}:00Z`) - offset * 3600000,
    ).toISOString();
  const lateInstant = instant(today, times.late);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return ["localhost", "127.0.0.1"].includes(url.hostname)
      ? route.fallback()
      : route.fulfill({ json: [] });
  });
  await mockResponsiveApp(page, { theme });
  const requests = [],
    writes = [];
  let taken = false,
    version = 0;
  const slots = () => [
    {
      scheduled_at: instant(today, times.first),
      status: "taken",
      record_version: 1,
      planned_amount: "1 gota",
    },
    {
      scheduled_at: lateInstant,
      status: taken ? "taken" : "missed",
      record_version: version,
      planned_amount: "1 gota",
    },
    {
      scheduled_at: instant(today, times.future),
      status: "scheduled",
      record_version: 0,
      planned_amount: "1 gota",
    },
  ];
  const finite = () => ({
    id: "synthetic-med",
    name: "Tobrex",
    dose: "1 gota",
    status: "active",
    row_version: 1,
    timezone,
    starts_on: day(-2),
    ends_on: day(1),
    notes: "Observação sintética preservada.",
    total_predicted: 12,
    taken_total: taken ? 8 : 7,
    schedule: {
      mode: "daily_times",
      local_times: [times.first, times.late, times.future],
      local_start_date: day(-2),
      timezone,
      anchor_at: instant(day(-2), times.first),
      duration_kind: "finite",
      duration_days: 4,
    },
    today: { planned: 3, taken: taken ? 2 : 1, slots: slots() },
    next_at: instant(today, times.future),
  });
  const rows = () => [
    finite(),
    ...["Addera D3", "Ciscatela"].map((name, i) => ({
      id: `continuous-${i}`,
      name,
      dose: "1 unidade",
      status: "active",
      timezone,
      row_version: 1,
      total_predicted: null,
      taken_total: 164,
      schedule: {
        mode: "daily_times",
        local_times: [times.first],
        timezone,
        duration_kind: "continuous",
      },
      today: {
        planned: 1,
        taken: 1,
        slots: [
          {
            scheduled_at: instant(today, times.first),
            status: "taken",
            record_version: 1,
          },
        ],
      },
      next_at: instant(day(1), times.first),
    })),
  ];
  await page.route("**/rest/v1/rpc/health_*", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1);
    const body = route.request().postDataJSON();
    requests.push({ name, body });
    let data = {};
    if (name === "health_treatment_list")
      data = { rows: rows(), has_more: false };
    if (name === "health_treatment_dashboard")
      data = {
        active_count: 3,
        continuous_count: 2,
        timezone,
        today: { planned: 5, taken: taken ? 4 : 3 },
        next: { name: "Tobrex", scheduled_at: instant(today, times.future) },
      };
    if (name === "health_treatment_detail")
      data = {
        medication: finite(),
        schedule: finite().schedule,
        stats: {
          total_predicted: 12,
          taken_total: taken ? 8 : 7,
          skipped_total: 0,
          overdue: taken ? 0 : 1,
          taken_due: taken ? 8 : 7,
          due_recent: 8,
        },
        today: slots(),
        next: [{ scheduled_at: instant(today, times.future) }],
      };
    if (name === "health_treatment_calendar")
      data = {
        days: [
          { date: day(-2), slots: [{ status: "taken" }] },
          { date: day(-1), slots: [{ status: "taken" }] },
          { date: today, slots: slots() },
        ],
      };
    if (name === "health_treatment_history")
      data = {
        rows: slots().filter(
          (slot) => body.p_filter === "all" || body.p_filter === slot.status,
        ),
        has_more: false,
      };
    if (["health_dose_record", "health_dose_undo"].includes(name)) {
      writes.push({ name, body });
      taken = name === "health_dose_record";
      version++;
      data = { row_version: version };
    }
    return route.fulfill({ json: data });
  });
  await loginResponsive(page);
  await page.goto("/health/medications");
  await expect(
    page.getByRole("button", { name: "Tobrex", exact: true }),
  ).toBeVisible();
  return { requests, writes, times, lateInstant };
}

async function fits(page, width) {
  await expect(
    page.locator("main").first().locator(":scope > div").first(),
  ).toHaveCSS("opacity", "1");
  const result = await layoutProblems(page);
  expect(result.document).toBeLessThanOrEqual(width + 2);
  expect(result.outside, JSON.stringify(result.outside)).toEqual([]);
}

test.describe("medical guide visual refresh", { tag: "@responsive" }, () => {
  for (const [width, theme] of [
    [320, "light"],
    [768, "dark"],
    [1440, "light"],
    [390, "dark"],
  ]) {
    test(`medication progress and dose actions fit ${width}px in ${theme}`, async ({
      page,
    }) => {
      test.setTimeout(120000);
      await page.setViewportSize({ width, height: 950 });
      const dialogs = [];
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("dialog", (dialog) => {
        dialogs.push(dialog.type());
        dialog.dismiss();
      });
      const { requests, writes, times, lateInstant } = await mockTreatments(
        page,
        theme,
      );
      const card = page
        .locator(".health-medication-row")
        .filter({ hasText: "Tobrex" });
      await expect(card.getByRole("progressbar")).toHaveAttribute("value", "7");
      await expect(card.getByRole("progressbar")).toHaveAttribute("max", "12");
      await expect(
        page
          .locator(".health-medication-row")
          .filter({ hasText: "Addera D3" })
          .getByRole("progressbar"),
      ).toHaveCount(0);
      expect(
        requests.filter((r) =>
          [
            "health_treatment_detail",
            "health_treatment_calendar",
            "health_treatment_history",
          ].includes(r.name),
        ),
      ).toHaveLength(0);
      expect(
        requests.filter((r) => r.name === "health_treatment_list").length,
      ).toBeLessThanOrEqual(2);
      await fits(page, width);
      await page.screenshot({
        path: `/tmp/health-refresh-list-${width}-${theme}.png`,
      });
      await card
        .getByRole("button", { name: `${times.late} — Atrasada`, exact: true })
        .click();
      await expect(card.getByRole("progressbar")).toHaveAttribute("value", "8");
      await card
        .getByRole("button", { name: `${times.late} — Tomada`, exact: true })
        .click();
      await expect(card.getByRole("progressbar")).toHaveAttribute("value", "7");
      expect(writes.map((w) => w.name)).toEqual([
        "health_dose_record",
        "health_dose_undo",
      ]);
      expect(writes[0].body).toMatchObject({
        p_scheduled_at: lateInstant,
        p_expected_version: 0,
        p_amount: "1 gota",
      });
      await card
        .getByRole("button", {
          name: `${times.future} — Agendada`,
          exact: true,
        })
        .isDisabled()
        .then((disabled) => expect(disabled).toBe(true));
      await card.getByRole("button", { name: "Tobrex", exact: true }).click();
      await expect(page).toHaveURL(/\/health\/medications\/synthetic-med$/);
      await expect.poll(() => pageErrors).toEqual([]);
      await expect(
        page.getByRole("heading", { name: "Tobrex", exact: true }),
      ).toBeVisible();
      await expect(page.getByText("Dia 3 de 4", { exact: true })).toBeVisible();
      await expect(
        page.getByText("Observação sintética preservada."),
      ).not.toBeVisible();
      await fits(page, width);
      if (width < 600)
        await expect(
          page.getByRole("button", {
            name: `${times.late} — Atrasada`,
            exact: true,
          }),
        ).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: `/tmp/health-refresh-detail-${width}-${theme}.png`,
      });
      await page
        .getByRole("button", { name: `${times.late} — Atrasada`, exact: true })
        .click();
      await expect(page.getByRole("progressbar")).toHaveAttribute("value", "8");
      expect(dialogs).toEqual([]);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page
        .getByRole("button", { name: "Calendário", exact: true })
        .click();
      await expect(page.locator(".health-treatment-calendar")).toBeVisible();
      await expect(
        page.locator(".health-treatment-calendar button[aria-pressed=true]"),
      ).toHaveAttribute("data-day-state", "partial");
      await fits(page, width);
      await page.screenshot({
        path: `/tmp/health-refresh-calendar-${width}-${theme}.png`,
      });
      const calendarReads = requests.filter(
        (r) => r.name === "health_treatment_calendar",
      ).length;
      await page
        .getByRole("button", { name: "Histórico", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Histórico", exact: true }),
      ).toBeVisible();
      await expect(
        page.locator(".health-dose-history .health-treatment-slot"),
      ).toHaveCount(3);
      expect(
        requests.filter((r) => r.name === "health_treatment_calendar"),
      ).toHaveLength(calendarReads);
      await fits(page, width);
      await page.screenshot({
        path: `/tmp/health-refresh-history-${width}-${theme}.png`,
      });
    });
  }
});
