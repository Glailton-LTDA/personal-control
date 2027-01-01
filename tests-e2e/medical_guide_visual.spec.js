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
    future: `${String(hour + 2).padStart(2, "0")}:00`,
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
  let taken = false, skipped = false,
    version = 0;
  const slots = () => [
    {
      scheduled_at: instant(today, times.first),
      status: "taken",
      record_version: 1,
      taken_at: instant(today, times.first),
      planned_amount: "1 gota",
    },
    {
      scheduled_at: lateInstant,
      status: taken ? "taken" : skipped ? "skipped" : "missed",
      record_version: taken || skipped ? version : 0,
      taken_at: taken ? new Date().toISOString() : null,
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
      end_exclusive_at: instant(day(2), "00:00"),
      effective_from: instant(day(-2), "00:00"),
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
    // The global inbox belongs to the shared notification fixture. This
    // treatment-only override must not replace its paginated response with {}.
    if (name === "health_notification_inbox") return route.fallback();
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
        schedule: { ...finite().schedule, last_slot: instant(day(1), times.future) },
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
          { date: day(-1), slots: [
            { ...slots()[0], scheduled_at: instant(day(-1), times.first), taken_at: instant(day(-1), times.first) },
            { ...slots()[1], scheduled_at: instant(day(-1), times.late), status: "skipped", taken_at: null, record_version: 1 },
            { ...slots()[1], scheduled_at: instant(day(-1), times.future), status: "missed", taken_at: null, record_version: 0 },
          ] },
          { date: today, slots: slots() },
          { date: day(1), slots: slots().map(slot => ({ ...slot, scheduled_at: instant(day(1), slot.scheduled_at === lateInstant ? times.late : slot.scheduled_at === instant(today, times.first) ? times.first : times.future), status: "scheduled", taken_at: null, record_version: 0 })) },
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
      taken = name === "health_dose_record" && body.p_status === "taken";
      skipped = name === "health_dose_record" && body.p_status === "skipped";
      version++;
      data = { row_version: version };
    }
    return route.fulfill({ json: data });
  });
  await loginResponsive(page);
  await page.waitForLoadState("networkidle");
  await page.goto("/health/medications");
  await expect(
    page.getByRole("button", { name: "Tobrex", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  const label = date => new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  return {
    requests, writes, times, lateInstant,
    today: label(today), yesterday: label(day(-1)), tomorrow: label(day(1)),
    yesterdayOffset: day(-1).slice(0, 7) === today.slice(0, 7) ? 0 : -1,
    tomorrowOffset: day(1).slice(0, 7) === today.slice(0, 7) ? 0 : 1,
  };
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
    [1024, "dark"],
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
      const { requests, writes, times, lateInstant, today, yesterday, tomorrow, yesterdayOffset, tomorrowOffset } = await mockTreatments(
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
      await expect(card.getByText("Última dose prevista", { exact: true })).toBeVisible();
      await expect(card.getByText("Fim do período", { exact: true })).toBeVisible();
      await fits(page, width);
      await page.screenshot({
        path: `artifacts/medical-treatment-2.20/health-refresh-list-${width}-${theme}.png`,
      });
      await card
        .getByRole("button", { name: `${times.late} — Atrasada`, exact: true })
        .click();
      await expect(card.getByRole("progressbar")).toHaveAttribute("value", "8");
      await card
        .getByRole("button", { name: `${times.late} — Tomada`, exact: true })
        .click();
      await expect(card.getByRole("progressbar")).toHaveAttribute("value", "7");
      await card.getByRole("button", { name: `${times.late} — Não tomada`, exact: true }).click();
      await expect(card.getByRole("button", { name: `${times.late} — Atrasada`, exact: true })).toBeVisible();
      expect(writes.map((w) => w.name)).toEqual([
        "health_dose_record",
        "health_dose_record",
        "health_dose_undo",
      ]);
      expect(writes[1].body.p_status).toBe("skipped");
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
        .then((disabled) => expect(disabled).toBe(false));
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
        path: `artifacts/medical-treatment-2.20/health-refresh-detail-${width}-${theme}.png`,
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
        path: `artifacts/medical-treatment-2.20/health-refresh-calendar-${width}-${theme}.png`,
      });
      let calendarReads = requests.filter(
        (r) => r.name === "health_treatment_calendar",
      ).length;
      let visibleMonth = 0;
      const selectDate = async (date, offset = 0) => {
        while (visibleMonth !== offset) {
          const forward = visibleMonth < offset;
          await page.getByRole("button", { name: forward ? "Próximo mês" : "Mês anterior", exact: true }).click();
          visibleMonth += forward ? 1 : -1;
        }
        // Day 2 must not also match days 12/22; month abbreviations contain dots.
        const datePrefix = date.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const button = page.locator(".health-treatment-calendar").getByRole("button", { name: new RegExp(`^${datePrefix}:`) });
        await expect(button).toBeVisible();
        const reads = requests.filter(r => r.name === "health_treatment_calendar").length;
        await button.click();
        expect(requests.filter(r => r.name === "health_treatment_calendar")).toHaveLength(reads);
        return page.getByRole("region", { name: `Doses de ${date}`, exact: true });
      };
      const past = await selectDate(yesterday, yesterdayOffset);
      await expect(past.getByRole("listitem")).toHaveCount(3);
      await expect(past.getByText("Tomada", { exact: true })).toBeVisible();
      await expect(past.getByText("Não tomada", { exact: true })).toBeVisible();
      await expect(past.getByText("Atrasada", { exact: true })).toBeVisible();
      await fits(page, width);
      await page.screenshot({ path: `artifacts/medical-treatment-2.20/selected-past-${width}-${theme}.png` });
      const future = await selectDate(tomorrow, tomorrowOffset);
      await expect(future.getByRole("listitem")).toHaveCount(3);
      await expect(future.getByRole("button", { name: "Registrar dose tomada", exact: true })).toHaveCount(3);
      const selectedToday = await selectDate(today);
      await expect(selectedToday.getByRole("listitem")).toHaveCount(3);
      const late = selectedToday.getByRole("listitem").nth(1);
      await late.getByRole("button", { name: "Marcar como não tomada", exact: true }).click();
      await expect(late.getByText("Não tomada", { exact: true })).toBeVisible();
      await late.getByRole("button", { name: "Limpar registro", exact: true }).click();
      await expect(late.getByText("Atrasada", { exact: true })).toBeVisible();
      await late.getByRole("button", { name: "Registrar dose tomada", exact: true }).click();
      await expect(late.getByText("Tomada", { exact: true })).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(dialogs).toEqual([]);
      calendarReads = requests.filter(r => r.name === "health_treatment_calendar").length;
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
        path: `artifacts/medical-treatment-2.20/health-refresh-history-${width}-${theme}.png`,
      });
    });
  }
});
