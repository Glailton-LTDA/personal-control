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
    const existing = state.services.find((row) => row.id === body.p_request_id);
    if (existing && p.edit && p.expected_updated_at !== existing.updated_at)
      return route.fulfill({
        status: 409,
        json: { message: "request_conflict" },
      });
    const items = p.items.map((item) => ({
      description: item.description,
      notes: item.notes || "",
      plan_id:
        item.plan_id ||
        (item.match_plan
          ? state.plans.find(
              (plan) =>
                plan.enabled &&
                plan.description.trim().toLowerCase() ===
                  item.description.trim().toLowerCase(),
            )?.id
          : null) ||
        null,
    }));
    const values = {
      id: body.p_request_id,
      car_id: car.id,
      entry_kind: p.kind,
      description: p.description,
      service_date: p.date,
      km_at_service: p.km,
      amount: p.amount,
      notes: p.notes,
      workshop: p.workshop,
      service_items: items,
      updated_at: new Date(
        Date.UTC(2026, 11, 15, 12, 0, state.writes.length),
      ).toISOString(),
    };
    if (existing) Object.assign(existing, values);
    else state.services.push(values);
    for (const item of items) {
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
      json: id
        ? state.services.find((row) => row.id === id)
        : state.services.filter((row) => row.entry_kind === "service"),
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
  await page.route(
    "**/rest/v1/rpc/car_revision_service_candidates",
    (route) => {
      const body = route.request().postDataJSON();
      const names =
        body.p_source === "legacy"
          ? state.legacy
              .filter(
                (row) =>
                  row.km_milestone === body.p_km &&
                  row.status === "DONE" &&
                  row.description !== "Custo Total da Revisão",
              )
              .map((row) => row.description)
          : state.services
              .find((row) => row.id === body.p_service_id)
              ?.service_items.map((item) => item.description) || [];
      const rows = [...new Set(names)]
        .sort()
        .map((description) => ({ description }));
      return route.fulfill({
        json: rows.slice(body.p_page * 20, body.p_page * 20 + 21),
      });
    },
  );
  await page.route(
    "**/rest/v1/rpc/car_legacy_revision_add_services",
    (route) => {
      const body = route.request().postDataJSON();
      if (
        body.p_items.some((item) =>
          state.legacy.some(
            (row) =>
              row.km_milestone === body.p_km &&
              row.description.trim().toLowerCase() ===
                item.description.trim().toLowerCase() &&
              row.id !== item.id,
          ),
        )
      )
        return route.fulfill({
          status: 400,
          json: { message: "duplicate_service" },
        });
      for (const item of body.p_items)
        if (!state.legacy.some((row) => row.id === item.id))
          state.legacy.push({
            id: item.id,
            car_id: car.id,
            km_milestone: body.p_km,
            description: item.description,
            notes: item.notes,
            service_date: body.p_date,
            status: "DONE",
            completed: true,
            amount: 0,
          });
      return route.fulfill({ json: body.p_items.map((item) => item.id) });
    },
  );
  state.extractions = [];
  state.legacyTotals = {};
  state.totalVersions = {};
  await page.route("**/rest/v1/rpc/car_legacy_revision_items", (route) => {
    const p = route.request().postDataJSON();
    state.detailCalls.push(p.p_km);
    const rows = state.legacy.filter(
      (row) =>
        row.km_milestone === p.p_km &&
        row.description.trim().toLowerCase() !== "custo total da revisão",
    );
    rows.forEach((row) => {
      row.updated_at ||= "2026-12-15T12:00:00Z";
    });
    return route.fulfill({
      json: rows.slice(p.p_page * 20, p.p_page * 20 + 21),
    });
  });
  await page.route("**/rest/v1/rpc/car_legacy_revision_financials", (route) => {
    const p = route.request().postDataJSON();
    return route.fulfill({
      json: {
        amount: state.legacyTotals[p.p_km] || "850.00",
        version: String(state.totalVersions[p.p_km] || 1),
        notes: [],
      },
    });
  });
  await page.route("**/rest/v1/rpc/car_legacy_revision_set_total", (route) => {
    const p = route.request().postDataJSON();
    state.legacyTotals[p.p_km] = p.p_amount;
    state.totalVersions[p.p_km] = (state.totalVersions[p.p_km] || 1) + 1;
    return route.fulfill({ json: null });
  });
  await page.route(
    "**/rest/v1/rpc/car_legacy_revision_remove_service",
    (route) => {
      const p = route.request().postDataJSON();
      state.legacy = state.legacy.filter((row) => row.id !== p.p_item_id);
      return route.fulfill({ json: null });
    },
  );
  await page.route("**/rest/v1/car_plan_items*", (route) => {
    if (route.request().method() === "POST") {
      const rows = route.request().postDataJSON();
      state.plans.push(...rows);
      return route.fulfill({ json: rows.map((row) => ({ id: row.id })) });
    }
    return route.fulfill({ json: state.plans });
  });
  await page.route("**/functions/v1/car-manual-extract", (route) => {
    state.extractions.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        result: {
          vehicle_match: true,
          vehicle_note: "Modelo conferido no manual de teste.",
          items: [
            {
              description: "Substituir correia sincronizadora",
              interval_km: null,
              interval_months: 180,
              source_page: 217,
              evidence: "Substituir a correia a cada 240.000 km ou 15 anos.",
            },
            {
              description: "Inspecionar correia",
              interval_km: 20000,
              interval_months: 12,
              source_page: 13,
              evidence: "Inspecionar a correia a cada 20.000 km ou 12 meses.",
            },
          ],
        },
      },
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
          total_amount: state.legacyTotals[km] || "850.00",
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
      const serviceId = url.searchParams.get("service_id")?.slice(3),
        kind = url.searchParams.get("kind")?.slice(3);
      rows = state.documents.filter(
        (d) =>
          d.ready &&
          (!serviceId || d.service_id === serviceId) &&
          (!kind || d.kind === kind),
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
    await page
      .getByRole("button", { name: "Registrar revisão", exact: true })
      .click();
    let dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Serviço", { exact: true })).toHaveCount(0);
    await dialog
      .getByLabel("Data da revisão", { exact: true })
      .fill("2026-12-15");
    await dialog.getByLabel("Quilometragem", { exact: true }).fill("48600");
    await dialog
      .getByLabel("Valor total da revisão (BRL)", { exact: true })
      .fill("650,00");
    await dialog
      .getByLabel("Observação geral", { exact: true })
      .fill("Garantia de 90 dias.");
    await dialog.getByLabel(/Anexar fotos ou comprovantes/).setInputFiles({
      name: "nota-fiscal.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7 synthetic"),
    });
    await expect(
      dialog.getByRole("button", { name: "Salvar", exact: true }),
    ).toBeInViewport();
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    const detail = page.locator(".car-revision-detail");
    await expect(
      detail.getByText(/Esta revisão ainda não tem serviços/),
    ).toBeVisible();
    expect(state.services).toHaveLength(1);
    expect(state.services[0].service_items).toHaveLength(0);
    expect(state.plans[0].next_km).toBe(50000);
    const revisionId = state.services[0].id;
    await detail
      .getByRole("button", { name: "Adicionar serviço", exact: true })
      .click();
    dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Serviço", { exact: true })
      .fill("Troca de óleo e filtro");
    await dialog
      .getByLabel("Observações deste serviço", { exact: true })
      .fill("Óleo especificado no manual.");
    await expect(
      dialog.getByRole("button", { name: "Salvar", exact: true }),
    ).toBeInViewport();
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(
      detail.getByText("Óleo especificado no manual."),
    ).toBeVisible();
    await detail
      .getByRole("button", { name: "Adicionar serviço", exact: true })
      .click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Serviço", { exact: true }).fill("Reparo do vidro");
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(
      detail.getByText("Reparo do vidro", { exact: true }),
    ).toBeVisible();
    expect(state.services).toHaveLength(1);
    expect(state.services[0]).toMatchObject({
      id: revisionId,
      amount: "650.00",
      service_date: "2026-12-15",
    });
    expect(state.services[0].service_items).toHaveLength(2);
    expect(
      state.writes.every((write) => write.p_request_id === revisionId),
    ).toBe(true);
    expect(state.plans[0].next_km).toBe(58600);
    expect(state.plans[1].next_km).toBe(60000);
    await expect(detail.getByText("nota-fiscal.pdf")).toBeVisible();
    await expect(detail.getByText("Garantia de 90 dias.")).toBeVisible();
    expect(state.documents[0]).toMatchObject({
      ready: true,
      kind: "receipt",
      service_id: revisionId,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `/workspace/artifacts/car-revision-services-2.18/revision-${width}-${theme}.png`,
      fullPage: true,
    });
    await page
      .locator(".car-section-tabs")
      .getByRole("button", { name: "Avulsos", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Serviços avulsos", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Nenhum registro neste histórico."),
    ).toBeVisible();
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
  await expect(dialog.getByText(/catálogo geral/)).toBeVisible();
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
      .fill("óleo");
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

for (const width of [390, 1024])
  test(`selects previous services into the chosen revision without copying its old data at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: 950 });
    const state = await setup(page);
    state.legacy = [
      {
        id: "old-oil",
        car_id: "car",
        km_milestone: 40000,
        description: "Troca de óleo e filtro",
        status: "DONE",
        service_date: "2026-01-01",
        notes: "Comentário antigo que não deve ser copiado.",
        amount: 999,
      },
      {
        id: "old-air",
        car_id: "car",
        km_milestone: 40000,
        description: "Filtro de ar",
        status: "DONE",
        service_date: "2026-01-01",
        notes: "Outra observação antiga.",
        amount: 333,
      },
      {
        id: "old-brake",
        car_id: "car",
        km_milestone: 40000,
        description: "Fluido de freio",
        status: "DONE",
        service_date: "2026-01-01",
        amount: 444,
      },
      {
        id: "old-pending",
        car_id: "car",
        km_milestone: 40000,
        description: "Serviço pendente",
        status: "PENDING",
        service_date: "2026-01-01",
      },
    ];
    await page
      .getByRole("button", { name: "Registrar revisão", exact: true })
      .click();
    let dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Data da revisão", { exact: true })
      .fill("2026-12-15");
    await dialog.getByLabel("Quilometragem", { exact: true }).fill("60000");
    await dialog
      .getByLabel("Valor total da revisão (BRL)", { exact: true })
      .fill("850,10");
    await dialog
      .getByLabel("Observação geral", { exact: true })
      .fill("Comentário atual da revisão.");
    await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
    const detail = page.locator(".car-revision-detail");
    await expect(
      detail.getByText(/Esta revisão ainda não tem serviços/),
    ).toBeVisible();
    const parentId = state.services[0].id;
    await detail
      .getByRole("button", { name: "Copiar de outra revisão", exact: true })
      .click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Revisão de 40.000 km/ }).click();
    await expect(
      dialog.getByLabel("Troca de óleo e filtro", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByLabel("Serviço pendente", { exact: true }),
    ).toHaveCount(0);
    await dialog.getByLabel("Troca de óleo e filtro", { exact: true }).check();
    await dialog.getByLabel("Filtro de ar", { exact: true }).check();
    await expect(
      dialog.getByRole("button", {
        name: "Adicionar selecionados",
        exact: true,
      }),
    ).toBeInViewport();
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: `/workspace/artifacts/car-revision-services-2.18/copy-${width}.png`,
      fullPage: true,
    });
    await dialog
      .getByRole("button", { name: "Adicionar selecionados", exact: true })
      .click();
    await expect(
      detail.getByText("Troca de óleo e filtro", { exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByText("Filtro de ar", { exact: true }),
    ).toBeVisible();
    await expect(
      detail.getByText("Fluido de freio", { exact: true }),
    ).toHaveCount(0);
    await expect(
      detail.getByText("Comentário antigo que não deve ser copiado."),
    ).toHaveCount(0);
    await expect(
      detail.getByText("Comentário atual da revisão."),
    ).toBeVisible();
    expect(state.services).toHaveLength(1);
    expect(state.services[0]).toMatchObject({
      id: parentId,
      amount: "850.10",
      service_date: "2026-12-15",
    });
    expect(
      state.services[0].service_items.map((item) => item.description).sort(),
    ).toEqual(["Filtro de ar", "Troca de óleo e filtro"]);
    expect(
      state.services[0].service_items.every((item) => item.notes === ""),
    ).toBe(true);
    expect(state.legacy[0].notes).toBe(
      "Comentário antigo que não deve ser copiado.",
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
test("adds and records services inside an old revision without creating a new visit", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 950 });
  const state = await setup(page);
  state.legacy = [
    {
      id: "wash",
      description: "Lavagem",
      km_milestone: 60000,
      service_date: "2026-12-15",
      status: "DONE",
      notes: "Comentário preservado.",
    },
    {
      id: "pending",
      description: "Troca de óleo",
      km_milestone: 60000,
      service_date: null,
      status: "PENDING",
      notes: "Óleo recomendado no manual.",
    },
  ];
  await page.getByRole("button", { name: "Revisões", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Ver detalhes: Revisão de 60.000 km",
      exact: true,
    })
    .click();
  const detail = page.locator(".car-revision-detail");
  await detail
    .getByRole("button", { name: "Adicionar serviço", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Serviço", { exact: true }).fill("Alinhamento");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(detail.getByText("Alinhamento", { exact: true })).toBeVisible();
  expect(state.services).toHaveLength(0);
  expect(state.legacy.filter((row) => row.km_milestone === 60000)).toHaveLength(
    3,
  );
  await detail
    .getByRole("button", {
      name: "Registrar serviço: Troca de óleo",
      exact: true,
    })
    .click();
  const item = detail
    .locator(".car-revision-item")
    .filter({ hasText: "Óleo recomendado no manual." });
  await item.getByLabel("Data do serviço", { exact: true }).fill("2026-12-15");
  await item.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(item.getByText("Concluída", { exact: true })).toBeVisible();
  expect(state.legacy.find((row) => row.id === "pending")).toMatchObject({
    status: "DONE",
    completed: true,
    service_date: "2026-12-15",
    notes: "Óleo recomendado no manual.",
  });
  expect(state.services).toHaveLength(0);
  expect(state.legacy.find((row) => row.id === "wash").notes).toBe(
    "Comentário preservado.",
  );
});

for (const width of [390, 768, 1440]) {
 test(`selects general catalogue services for one revision without AI at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:950});const state=await setup(page,width===768?'light':'dark');
  await page.getByRole('button',{name:'Catálogo de serviços',exact:true}).click();
  let dialog=page.getByRole('dialog');await expect(dialog.getByText('Troca sintética de óleo',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.getByRole('button',{name:'Registrar revisão',exact:true}).click();dialog=page.getByRole('dialog');
  await dialog.getByLabel('Data da revisão',{exact:true}).fill('2026-12-25');await dialog.getByLabel('Quilometragem',{exact:true}).fill('60000');
  await dialog.getByRole('button',{name:'Salvar',exact:true}).click();
  const detail=page.locator('.car-revision-detail');await detail.getByRole('button',{name:'Adicionar serviço',exact:true}).click();dialog=page.getByRole('dialog');
  await dialog.getByRole('checkbox',{name:'Troca sintética de óleo',exact:true}).check();
  await dialog.getByRole('checkbox',{name:'Inspeção sintética dos freios',exact:true}).check();
  await dialog.getByText('Observações deste serviço',{exact:true}).first().click();
  await dialog.getByLabel('Observações: Troca sintética de óleo',{exact:true}).fill('Óleo especificado no veículo de teste.');
  await dialog.getByLabel('Serviço',{exact:true}).fill('Serviço pessoal de teste');
  await dialog.getByRole('button',{name:'Cadastrar serviço',exact:true}).click();
  await expect(dialog.getByRole('checkbox',{name:'Serviço pessoal de teste',exact:true})).toBeChecked();
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await expect(dialog.getByRole('button',{name:'Salvar',exact:true})).toBeInViewport();
  await page.screenshot({path:`/workspace/artifacts/service-catalog-2.21/catalog-${width}.png`});
  await dialog.getByRole('button',{name:'Salvar',exact:true}).click();
  await expect(detail.getByText('Troca sintética de óleo',{exact:true})).toBeVisible();
  expect(state.services).toHaveLength(1);expect(state.services[0].service_items).toHaveLength(3);
  expect(state.services[0].service_items[0].notes).toBe('Óleo especificado no veículo de teste.');
  expect(state.extractions).toHaveLength(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 });
}
test("deletes a service from a revision while retaining its identity, total and receipt", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const state = await setup(page);
  state.services.push({
    id: "revision-delete",
    car_id: "car",
    entry_kind: "revision",
    description: "Revisão de teste",
    service_date: "2026-12-15",
    km_at_service: 48600,
    amount: "650.00",
    notes: "Nota geral",
    workshop: "Oficina de teste",
    updated_at: "2026-12-15T12:00:00Z",
    service_items: [
      { description: "Troca de óleo", notes: "Nota do óleo", plan_id: null },
      { description: "Filtro de ar", notes: "", plan_id: null },
    ],
  });
  state.documents.push({
    id: "receipt-delete",
    car_id: "car",
    service_id: "revision-delete",
    kind: "receipt",
    ready: true,
    file_name: "nota-preservada.pdf",
  });
  await page.getByRole("button", { name: "Revisões", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Ver detalhes: Revisão de 48.600 km",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Excluir serviço: Troca de óleo",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Excluir “Troca de óleo” desta revisão?", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Excluir serviço", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  const detail = page.locator(".car-revision-detail");
  await expect(detail.locator(".car-revision-item")).toHaveCount(1);
  await expect(detail.getByText("nota-preservada.pdf")).toBeVisible();
  expect(state.services[0].amount).toBe("650.00");
  expect(state.services[0].id).toBe("revision-delete");
  expect(state.services[0].service_items[0].description).toBe("Filtro de ar");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("edits the legacy revision total separately from services", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const state = await setup(page);
  state.legacy.push({
    id: "old-oil",
    car_id: "car",
    description: "Troca de óleo",
    km_milestone: 60000,
    service_date: "2026-12-15",
    updated_at: "2026-12-15T12:00:00Z",
    status: "DONE",
    completed: true,
    notes: "Nota preservada",
  });
  await page.getByRole("button", { name: "Revisões", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Ver detalhes: Revisão de 60.000 km",
      exact: true,
    })
    .click();
  const detail = page.locator(".car-revision-detail");
  await expect(
    detail.getByText("Nota preservada", { exact: true }),
  ).toBeVisible();
  await expect(detail.getByText("Valor total informado")).toHaveCount(0);
  await detail
    .getByRole("button", { name: "Editar valor total", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Valor total da revisão (BRL)", { exact: true })
    .fill("720,35");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(detail.locator(".car-revision-total")).toContainText("720,35");
  await expect(detail.locator(".car-revision-item")).toHaveCount(1);
  await page.screenshot({
    path: "/workspace/artifacts/car-manual-import-2.19/legacy-total-390.png",
    fullPage: false,
  });
});

for (const width of [320, 768, 1440])
  test(
    `selects all 37 catalogue services without a quantity ceiling at ${width}px`,
    { tag: "@responsive" },
    async ({ page }) => {
      test.setTimeout(60000);
      await page.setViewportSize({ width, height: 950 });
      const state = await setup(page, width === 768 ? "light" : "dark");
      const catalogue = Array.from({ length: 37 }, (_, i) => ({
        id: `catalogue-${i}`,
        user_id: null,
        description: `Operação sintética ${i + 1}`,
        labels: {
          pt: `Operação sintética ${i + 1}`,
          en: `Synthetic operation ${i + 1}`,
          es: `Operación sintética ${i + 1}`,
        },
        category: "engine",
        source_page: 217,
        source_file: "manual-sintetico.pdf",
      }));
      let reads = 0;
      await page.route("**/rest/v1/car_service_catalog*", (route) => {
        reads++;
        return route.fulfill({ json: catalogue });
      });
      await page
        .getByRole("button", { name: "Registrar revisão", exact: true })
        .click();
      let dialog = page.getByRole("dialog");
      await dialog
        .getByLabel("Data da revisão", { exact: true })
        .fill("2026-12-25");
      await dialog.getByLabel("Quilometragem", { exact: true }).fill("60000");
      await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
      const detail = page.locator(".car-revision-detail");
      await detail
        .getByRole("button", { name: "Adicionar serviço", exact: true })
        .click();
      dialog = page.getByRole("dialog");
      await dialog
        .getByRole("button", { name: "Selecionar todos", exact: true })
        .click();
      await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(
        37,
      );
      expect(reads).toBe(1);
      await dialog
        .getByRole("button", { name: "Desmarcar todos", exact: true })
        .click();
      await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(
        0,
      );
      await dialog
        .getByRole("button", { name: "Selecionar todos", exact: true })
        .click();
      await expect(
        dialog.getByRole("button", { name: "Salvar", exact: true }),
      ).toBeInViewport();
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await page.screenshot({
        path: `/workspace/artifacts/finance-services-2.22/catalogue-${width}.png`,
      });
      await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(state.services).toHaveLength(1);
      expect(state.services[0].service_items).toHaveLength(37);
      expect(reads).toBe(1);
      expect(state.extractions).toHaveLength(0);
    },
  );
