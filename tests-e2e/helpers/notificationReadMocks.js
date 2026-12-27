// Shared fake backend for the new read-state contract. No real reminders change.
export const syntheticCatalog = [
  {
    id: "catalog-oil",
    user_id: null,
    description: "Troca sintética de óleo",
    labels: {
      pt: "Troca sintética de óleo",
      en: "Synthetic oil change",
      es: "Cambio sintético de aceite",
    },
    category: "engine",
    source_file: "manual-sintetico.pdf",
    source_page: 10,
  },
  {
    id: "catalog-brakes",
    user_id: null,
    description: "Inspeção sintética dos freios",
    labels: {
      pt: "Inspeção sintética dos freios",
      en: "Synthetic brake inspection",
      es: "Inspección sintética de frenos",
    },
    category: "brakes",
    source_file: "manual-sintetico.pdf",
    source_page: 11,
  },
];
export async function installNotificationReadMocks(
  page,
  { getHealth = () => [] } = {},
) {
  const state = { watermarks: {}, receipts: [] },
    calls = [],
    catalog = syntheticCatalog.map((row) => ({ ...row }));
  const now = () => new Date().toISOString();
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, apikey, x-client-info, content-type, api-version",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  };
  const handle = (handler) => async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    return handler(route);
  };
  const reply = (route, json) => route.fulfill({ headers, json });
  await page.route(
    "**/rest/v1/rpc/notification_read_state",
    handle((route) => reply(route, state)),
  );
  await page.route(
    "**/rest/v1/rpc/notification_mark_read",
    handle(async (route) => {
      const body = route.request().postDataJSON();
      calls.push(body);
      if (body.p_sources) {
        const stamp = await now();
        for (const source of body.p_sources) state.watermarks[source] = stamp;
        state.receipts = state.receipts.filter(
          (row) => !body.p_sources.includes(row.source),
        );
      } else
        for (const item of body.p_items) {
          state.receipts = state.receipts.filter(
            (row) => row.source !== item.source || row.key !== item.key,
          );
          state.receipts.push(item);
        }
      return reply(route, state);
    }),
  );
  await page.route(
    "**/rest/v1/rpc/health_notification_inbox",
    handle(async (route) => {
      const stamp = await now(),
        pageNumber = route.request().postDataJSON().p_page || 0;
      const rows = getHealth()
        .filter((row) => !row.dismissed_at)
        .map((row) => ({
          ...row,
          event_at:
            row.event_at ||
            (row.remind_at <= stamp
              ? row.remind_at
              : row.inbox_created_at || "2026-01-01T00:00:00Z"),
        }))
        .filter(
          (row) =>
            !(
              state.watermarks.health && row.event_at <= state.watermarks.health
            ) &&
            !state.receipts.some(
              (read) =>
                read.source === "health" &&
                read.key === `health:${row.id}` &&
                read.event_at >= row.event_at,
            ),
        );
      rows.sort((a, b) => a.remind_at.localeCompare(b.remind_at));
      return reply(route, {
        rows: rows.slice(pageNumber * 20, pageNumber * 20 + 20),
        total: rows.length,
        hasNext: rows.length > (pageNumber + 1) * 20,
      });
    }),
  );
  await page.route(
    "**/rest/v1/car_service_catalog*",
    handle(async (route) => {
      if (route.request().method() === "POST") {
        const row = {
          id: `custom-${catalog.length}`,
          ...route.request().postDataJSON(),
          labels: {},
          source_page: null,
          source_file: null,
        };
        catalog.push(row);
        return reply(route, row);
      }
      return reply(route, catalog);
    }),
  );
  return { state, calls, catalog };
}
