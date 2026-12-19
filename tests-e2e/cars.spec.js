import { Buffer } from "node:buffer";
import { test, expect } from "@playwright/test";
import { mockResponsiveApp, loginResponsive } from "./helpers/responsive";

async function setup(page, theme = "dark") {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return ["localhost", "127.0.0.1"].includes(url.hostname)
      ? route.fallback()
      : route.fulfill({ json: [] });
  });
  const table = await mockResponsiveApp(page, { theme });
  const car = table.cars[0];
  car.current_km = 48600;
  const state = {
    writes: [],
    legacy: [],
    historyCalls: [],
    detailCalls: [],
    documents: [],
    services: [],
    plans: [
      {
        id: "oil",
        car_id: "car",
        description: "Troca de óleo e filtro",
        interval_km: 10000,
        interval_months: 12,
        enabled: true,
        reminders_enabled: true,
        current_km: 48600,
        reference_date: "2026-01-10",
        reference_km: 40000,
        last_service_date: "2026-01-10",
        last_service_km: 40000,
        next_date: "2027-01-10",
        next_km: 50000,
      },
      {
        id: "air",
        car_id: "car",
        description: "Filtro de ar",
        interval_km: 20000,
        enabled: true,
        reminders_enabled: true,
        current_km: 48600,
        last_service_date: "2026-01-10",
        last_service_km: 40000,
        next_date: null,
        next_km: 60000,
      },
    ],
  };
  await page.route("**/rest/v1/rpc/car_maintenance_overview", (route) =>
    route.fulfill({
      json: {
        plans: state.plans,
        total: state.services.reduce((n, s) => n + Number(s.amount), 0),
        current_km: car.current_km,
        manuals: state.documents.filter((d) => d.kind === "manual" && d.ready),
      },
    }),
  );
  await page.route("**/rest/v1/rpc/car_record_service", async (route) => {
    const body = route.request().postDataJSON(),
      p = body.p_payload;
    state.writes.push(body);
    if (!state.services.some((s) => s.id === body.p_request_id))
      state.services.push({
        id: body.p_request_id,
        car_id: "car",
        entry_kind: p.kind,
        description: p.description,
        service_date: p.date,
        km_at_service: p.km,
        amount: p.amount,
        notes: p.notes,
        workshop: p.workshop,
        service_items: p.items,
        updated_at: "2026-12-15T12:00:00Z",
      });
    for (const item of p.items) {
      const plan = state.plans.find((row) => row.id === item.plan_id);
      if (plan) {
        plan.next_km = p.km + plan.interval_km;
        plan.next_date = "2027-12-15";
        plan.last_service_date = p.date;
        plan.last_service_km = p.km;
      }
    }
    car.current_km = Math.max(car.current_km, p.km);
    await route.fulfill({ json: body.p_request_id });
  });
  await page.route("**/rest/v1/car_services*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id")?.slice(3);
    if (id) state.detailCalls.push(id);
    return route.fulfill({
      json: id ? state.services.find((row) => row.id === id) : state.services,
    });
  });
  await page.route("**/rest/v1/car_maintenance*", (route) => {
    const url = new URL(route.request().url());
    const km = Number(url.searchParams.get("km_milestone")?.slice(3));
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = Number(url.searchParams.get("limit") || 21);
    const id = url.searchParams.get("id")?.slice(3);
    if (route.request().method() === "PATCH") {
      const rows = state.legacy.filter((row) => row.id === id);
      rows.forEach((row) => Object.assign(row, route.request().postDataJSON()));
      return route.fulfill({ json: rows.map((row) => ({ id: row.id })) });
    }
    state.detailCalls.push(km);
    return route.fulfill({
      json: state.legacy
        .filter((row) => row.km_milestone === km)
        .slice(offset, offset + limit),
    });
  });
  await page.route("**/rest/v1/rpc/car_revision_history", (route) => {
    const params = route.request().postDataJSON();
    state.historyCalls.push(params);
    let rows = [...new Set(state.legacy.map((row) => row.km_milestone))].map(
      (km) => {
        const items = state.legacy.filter((row) => row.km_milestone === km);
        return {
          group_key: `legacy:${km}`,
          source: "legacy",
          service_id: null,
          km,
          kind: "revision",
          description: null,
          service_date: items[0].service_date,
          first_date: items[0].service_date,
          workshop: null,
          total_amount: "850.00",
          item_count: items.length,
          done_count: items.filter((row) => row.status === "DONE").length,
          pending_count: items.filter((row) => row.status === "PENDING").length,
          skipped_count: 0,
          preview: items.slice(0, 3).map((row) => row.description),
          has_notes: true,
        };
      },
    );
    rows.push(
      ...state.services.map((row) => ({
        group_key: `service:${row.id}`,
        source: "service",
        service_id: row.id,
        km: row.km_at_service,
        kind: row.entry_kind,
        description: row.description,
        service_date: row.service_date,
        first_date: row.service_date,
        workshop: row.workshop,
        total_amount: row.amount,
        item_count: row.service_items.length,
        done_count: row.service_items.length,
        pending_count: 0,
        skipped_count: 0,
        preview: row.service_items.slice(0, 3).map((item) => item.description),
        has_notes: Boolean(row.notes),
      })),
    );
    rows = rows.filter(
      (row) =>
        (params.p_kind === "all" || row.kind === params.p_kind) &&
        (params.p_km === null || row.km === params.p_km) &&
        (!params.p_search ||
          row.preview.some((name) =>
            name.toLowerCase().includes(params.p_search.toLowerCase()),
          ) ||
          row.km.toString().includes(params.p_search)),
    );
    rows.sort(
      (a, b) => b.service_date.localeCompare(a.service_date) || b.km - a.km,
    );
    return route.fulfill({
      json: rows.slice(params.p_page * 20, params.p_page * 20 + 21),
    });
  });
  await page.route("**/rest/v1/car_documents*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    let rows = state.documents;
    if (req.method() === "POST") {
      rows = [req.postDataJSON()];
      state.documents.push(...rows);
    }
    if (req.method() === "PATCH") {
      const id = url.searchParams.get("id")?.slice(3);
      rows = state.documents.filter((d) => d.id === id);
      rows.forEach((d) => Object.assign(d, req.postDataJSON()));
    }
    if (req.method() === "GET") {
      const serviceId = url.searchParams.get("service_id")?.slice(3);
      rows = state.documents.filter(
        (d) => d.ready && (!serviceId || d.service_id === serviceId),
      );
    }
    return route.fulfill({
      json: (req.headers().accept || "").includes("vnd.pgrst.object")
        ? rows[0] || null
        : rows,
    });
  });
  await page.route("**/storage/v1/**", (route) =>
    route.fulfill({
      json: { Key: "synthetic", signedURL: "/object/sign/synthetic" },
    }),
  );
  await loginResponsive(page);
  await page.goto("/cars/list");
  await expect(page.getByTestId("car-name")).toBeVisible({ timeout: 20000 });
  await expect(
    page.getByRole("heading", { name: "Próximas manutenções" }),
  ).toBeVisible();
  return state;
}
for (const { width, theme } of [
  { width: 320, theme: "dark" },
  { width: 768, theme: "dark" },
  { width: 1440, theme: "dark" },
  { width: 390, theme: "light" },
])
  test(`records a complete revision without overflow at ${width}px in ${theme}`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 950 });
    const state = await setup(page, theme);
    const oil = page
      .locator(".car-care-plan-card")
      .filter({ hasText: "Troca de óleo e filtro" });
    await oil
      .getByRole("button", { name: "Registrar serviço", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Salvar", exact: true }),
    ).toBeInViewport();
    await dialog.getByText("Detalhes e comentários", { exact: true }).click();
    await dialog
      .getByLabel("Observações deste serviço", { exact: true })
      .fill("Óleo especificado no manual.");
    await dialog
      .getByLabel("Adicionar outro serviço", { exact: true })
      .fill("Reparo do vidro");
    await dialog
      .getByRole("button", { name: "Criar “Reparo do vidro”" })
      .click();
    await dialog
      .getByLabel("Data do serviço", { exact: true })
      .fill("2026-12-15");
    await dialog.getByLabel("Quilometragem", { exact: true }).fill("48600");
    await dialog
      .getByLabel("Valor total do serviço (BRL)", { exact: true })
      .fill("650,00");
    await dialog
      .getByLabel("Observação geral", { exact: true })
      .fill("Garantia de 90 dias.");
    await dialog.getByLabel(/Anexar fotos ou comprovantes/).setInputFiles({
      name: "nota-fiscal.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7 synthetic"),
    });
    await expect(dialog.getByText("nota-fiscal.pdf")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    const sizing = await dialog.evaluate((el) => ({
      client: el.clientWidth,
      scroll: el.scrollWidth,
      children: [...el.querySelectorAll("*")]
        .map((child) => ({
          tag: child.tagName,
          cls: child.className,
          left: child.getBoundingClientRect().left,
          right: child.getBoundingClientRect().right,
          width: child.getBoundingClientRect().width,
        }))
        .filter((child) => child.right > el.getBoundingClientRect().right - 1),
    }));
    expect(sizing.scroll, JSON.stringify(sizing)).toBeLessThanOrEqual(
      sizing.client,
    );
    await page.screenshot({ path: `/tmp/car-revision-${width}-${theme}.png` });
    const save = dialog.getByRole("button", { name: "Salvar", exact: true });
    await expect(save).toBeVisible();
    await save.click();
    await expect(
      page.getByRole("status").filter({ hasText: "Serviço registrado." }),
    ).toBeVisible();
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].p_payload.items).toHaveLength(2);
    expect(state.writes[0].p_payload.amount).toBe("650.00");
    expect(state.plans[0].next_km).toBe(58600);
    expect(state.plans[1].next_km).toBe(60000);
    expect(state.documents[0]).toMatchObject({
      ready: true,
      kind: "receipt",
      service_id: state.services[0].id,
    });
    await page.getByRole("button", { name: "Serviços", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Histórico de serviços" }),
    ).toBeVisible();
    await page.locator(".car-care-history summary").click();
    await expect(page.getByText("Óleo especificado no manual.")).toBeVisible();
    await expect(page.getByText("Garantia de 90 dias.")).toBeVisible();
    await expect(page.getByText("nota-fiscal.pdf")).toBeVisible();
    await page.screenshot({
      path: `/tmp/car-care-${width}-${theme}.png`,
      fullPage: true,
    });
  });
test("keeps the vehicle action menu within a narrow viewport and hides closed actions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await setup(page);
  const menu = page.locator(".car-care-menu");
  const actions = menu.locator("button");
  for (const action of await actions.all()) {
    expect(await action.boundingBox()).toBeNull();
  }
  await menu.locator("summary").click();
  for (const action of await actions.all()) {
    await expect(action).toBeInViewport({ ratio: 1 });
    await action.click({ trial: true });
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await menu.locator("summary").click();
  for (const action of await actions.all()) {
    expect(await action.boundingBox()).toBeNull();
  }
});
test("keeps one-off services independent and opens manual/plan configuration on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page);
  await page
    .getByRole("button", { name: "Registrar serviço avulso", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Serviço", { exact: true }).fill("Reparo do pneu");
  await dialog
    .getByLabel("Valor total do serviço (BRL)", { exact: true })
    .fill("80,00");
  await dialog
    .getByLabel("Observações deste serviço", { exact: true })
    .fill("Traseiro direito.");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(state.writes[0].p_payload.items[0].plan_id).toBeNull();
  expect(state.plans[0].next_km).toBe(50000);
  await page
    .getByRole("button", { name: "Adicionar manual", exact: true })
    .click();
  dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Montadora", { exact: true })
    .fill("Montadora de teste");
  await dialog.getByLabel("Modelo", { exact: true }).fill("Hatch");
  await dialog.getByLabel("Ano do modelo", { exact: true }).fill("2022");
  await expect(
    dialog.getByRole("link", { name: "Buscar manual online" }),
  ).toHaveAttribute("target", "_blank");
  await expect(dialog.getByText(/não há extração automática/)).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.getByRole("button", { name: "Editar plano", exact: true }).click();
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Página do manual (opcional)").first(),
  ).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
});

for (const { width, theme } of [
  { width: 320, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 768, theme: "dark" },
  { width: 1024, theme: "light" },
  { width: 1440, theme: "dark" },
])
  test(`groups old revisions and opens only the chosen visit at ${width}px in ${theme}`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 950 });
    const state = await setup(page, theme);
    state.legacy = Array.from({ length: 25 }, (_, i) => ({
      id: `legacy-${i}`,
      car_id: "car",
      description: i === 0 ? "Troca de óleo" : `Serviço de teste ${i + 1}`,
      km_milestone: 60000,
      service_date: "2026-12-15",
      status: i === 0 ? "DONE" : "PENDING",
      notes: i === 0 ? "Óleo 5W-30. Filtro substituído." : null,
    }));
    state.legacy.push({
      id: "old-revision",
      description: "Alinhamento",
      km_milestone: 50000,
      service_date: "2026-06-20",
      status: "DONE",
      notes: "Pneus conferidos.",
    });
    state.services.push({
      id: "battery",
      car_id: "car",
      description: "Troca de bateria",
      entry_kind: "service",
      km_at_service: 46200,
      service_date: "2026-03-10",
      amount: "480.00",
      service_items: [
        { description: "Bateria 60 Ah", notes: "Garantia de 18 meses." },
      ],
      notes: "Comprovante da compra.",
      workshop: "Oficina Central",
    });
    state.documents.push({
      id: "receipt",
      car_id: "car",
      service_id: "battery",
      kind: "receipt",
      ready: true,
      file_name: "nota-oficina.pdf",
    });
    await page.getByRole("button", { name: "Revisões", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Histórico de revisões" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Revisão de 60.000 km" }),
    ).toBeVisible();
    await expect(page.locator(".car-revision-card")).toHaveCount(3);
    expect(state.historyCalls).toHaveLength(1);
    expect(state.detailCalls).toHaveLength(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `/workspace/artifacts/car-revision-history/history-${width}-${theme}.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", {
        name: "Ver detalhes: Revisão de 60.000 km",
        exact: true,
      })
      .click();
    const detail = page.locator(".car-revision-detail");
    await expect(
      detail.getByText("Óleo 5W-30. Filtro substituído."),
    ).toBeVisible();
    expect(state.detailCalls).toEqual([60000]);
    await expect(detail.locator(".car-revision-item")).toHaveCount(20);
    await detail.getByRole("button", { name: "Próxima", exact: true }).click();
    await expect(detail.locator(".car-revision-item")).toHaveCount(5);
    expect(state.detailCalls).toEqual([60000, 60000]);
    await detail.getByRole("button", { name: "Anterior", exact: true }).click();
    await expect(
      detail.getByText("Óleo 5W-30. Filtro substituído."),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `/workspace/artifacts/car-revision-history/details-${width}-${theme}.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Voltar ao histórico", exact: true })
      .click();
    await page
      .getByLabel("Buscar serviço ou revisão", { exact: true })
      .fill("Troca");
    expect(state.historyCalls).toHaveLength(1);
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.locator(".car-revision-card")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Limpar filtros", exact: true })
      .click();
    await expect(page.locator(".car-revision-card")).toHaveCount(3);
    await page
      .getByRole("button", {
        name: "Ver detalhes: Troca de bateria",
        exact: true,
      })
      .click();
    await expect(detail.getByText("Garantia de 18 meses.")).toBeVisible();
    await expect(detail.getByText("nota-oficina.pdf")).toBeVisible();
    expect(state.detailCalls).toContain("battery");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
