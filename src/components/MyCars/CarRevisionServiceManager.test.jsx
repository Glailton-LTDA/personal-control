import React from "react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RevisionServiceActions,
  RevisionServiceEditor,
  RevisionServiceCopy,
} from "./CarRevisionServiceManager";
import CarRevisionHistory from "./CarRevisionHistory";
import * as api from "../../lib/carData";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key, v) =>
      v?.name ? `${key} ${v.name}` : v?.km ? `${key} ${v.km}` : key,
  }),
}));
vi.mock("../../lib/carData", () => ({
  recordCarRevision: vi.fn(),
  recordCarService: vi.fn(),
  loadCarOverview: vi.fn(),
  loadCarService: vi.fn(),
  listCarRevisions: vi.fn(),
  listCarRevisionItems: vi.fn(),
  listRevisionServiceCandidates: vi.fn(),
  saveCarRevisionServices: vi.fn(),
  addLegacyRevisionServices: vi.fn(),
  listCarDocuments: vi.fn(),
  carDocumentUrl: vi.fn(),
  uploadCarDocument: vi.fn(),
  validateCarFile: vi.fn(),
}));
const car = {
  id: "car",
  user_id: "owner",
  name: "Synthetic car",
  current_km: 60000,
};
const record = {
  id: "current",
  car_id: "car",
  entry_kind: "revision",
  description: "Revision",
  service_date: "2026-12-15",
  km_at_service: 60000,
  amount: "850.10",
  workshop: "Current shop",
  notes: "Current note",
  updated_at: "2026-12-15T12:00:00Z",
  service_items: [],
};
const old = {
  group_key: "legacy:40000",
  source: "legacy",
  service_id: null,
  km: 40000,
  kind: "revision",
  service_date: "2026-01-01",
  first_date: "2026-01-01",
  item_count: 2,
  done_count: 2,
  pending_count: 0,
  skipped_count: 0,
  total_amount: "999.99",
  preview: ["Oil", "Air"],
};
const older = {
  ...old,
  group_key: "service:older",
  source: "service",
  service_id: "older",
  km: 30000,
};
let clients = [];
function mount(ui) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  return {
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
    client,
  };
}
const modern = (items = []) => ({
  source: "service",
  service_id: "current",
  km: 60000,
  record: { ...record, service_items: items },
});
const legacy = { source: "legacy", km: 60000, service_date: "2026-12-15" };
const fill = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
beforeEach(() => {
  vi.clearAllMocks();
  api.listCarRevisions.mockResolvedValue({
    rows: [old, older],
    hasMore: false,
  });
  api.listRevisionServiceCandidates.mockResolvedValue({
    rows: [
      { description: "Oil" },
      { description: "Air" },
      { description: "Brake" },
    ],
    hasMore: false,
  });
  api.saveCarRevisionServices.mockResolvedValue("current");
  api.addLegacyRevisionServices.mockResolvedValue(["new"]);
  api.loadCarService.mockResolvedValue(record);
  api.loadCarOverview.mockResolvedValue({ plans: [], total: 0 });
  api.recordCarRevision.mockResolvedValue("current");
  api.listCarDocuments.mockResolvedValue({ rows: [], hasMore: false });
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
});
it("creates a revision without dummy services, opens that same parent and offers its own add/copy actions", async () => {
  mount(<CarRevisionHistory user={{ id: "owner" }} car={car} canWrite />);
  await screen.findByRole("heading", {
    name: "carCare.revision_history_title",
  });
  fireEvent.click(screen.getByText("carCare.register_revision"));
  await screen.findByRole("dialog");
  expect(screen.queryByLabelText("carCare.service")).toBeNull();
  expect(api.loadCarOverview).not.toHaveBeenCalled();
  fill("carCare.revision_date", "2026-12-15");
  fill("carCare.km", "60000");
  fill("carCare.revision_total_amount", "850.10");
  fireEvent.click(screen.getByRole("button", { name: "carCare.save_service" }));
  await screen.findByText("carCare.revision_empty_services");
  expect(api.recordCarRevision).toHaveBeenCalledTimes(1);
  expect(api.recordCarService).not.toHaveBeenCalled();
  expect(api.recordCarRevision.mock.calls[0][4]).toEqual([]);
  expect(
    api.loadCarService.mock.calls.every((call) => call[2] === "current"),
  ).toBe(true);
  expect(screen.getByText("carCare.revision_add_service")).toBeVisible();
  expect(screen.getByText("carCare.revision_copy_services")).toBeVisible();
});
it("adds a single service to the chosen parent without another revision or a plan/overview read", async () => {
  const saved = vi.fn();
  mount(
    <RevisionServiceEditor
      userId="owner"
      car={car}
      target={modern()}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.service", "Oil");
  fill("carCare.item_notes", "Current specification");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarRevisionServices).toHaveBeenCalledWith(
    "owner",
    "car",
    expect.objectContaining({
      id: "current",
      amount: "850.10",
      service_date: "2026-12-15",
    }),
    [
      expect.objectContaining({
        description: "Oil",
        notes: "Current specification",
        plan_id: null,
        id: expect.any(String),
      }),
    ],
    null,
  );
  expect(api.recordCarRevision).not.toHaveBeenCalled();
  expect(api.loadCarOverview).not.toHaveBeenCalled();
});
it("edits an existing service using a snapshot of its revision and keeps a stable request identity on retries", async () => {
  api.saveCarRevisionServices.mockRejectedValueOnce(
    new Error("carCare.conflict"),
  );
  const saved = vi.fn();
  mount(
    <RevisionServiceEditor
      userId="owner"
      car={car}
      target={modern([
        { description: "Oil", notes: "Original", plan_id: "oil" },
      ])}
      editIndex={0}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  expect(screen.getByLabelText("carCare.service")).toHaveValue("Oil");
  fill("carCare.item_notes", "Updated");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await screen.findByRole("alert");
  const id = api.saveCarRevisionServices.mock.calls[0][3][0].id;
  fireEvent.click(screen.getByText("carCare.save_service"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarRevisionServices.mock.calls[1][3][0]).toMatchObject({
    id,
    plan_id: "oil",
    notes: "Updated",
  });
  expect(api.saveCarRevisionServices.mock.calls[1][4]).toBe(0);
});
it("adds a legacy service with an explicit service date and never creates another revision", async () => {
  const saved = vi.fn();
  mount(
    <RevisionServiceEditor
      userId="owner"
      car={car}
      target={legacy}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.service", "Brake");
  fill("carCare.service_date", "2026-12-14");
  fill("carCare.item_notes", "Current legacy note");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.addLegacyRevisionServices).toHaveBeenCalledWith(
    "owner",
    "car",
    60000,
    "2026-12-14",
    [
      expect.objectContaining({
        description: "Brake",
        notes: "Current legacy note",
        id: expect.any(String),
      }),
    ],
  );
  expect(api.saveCarRevisionServices).not.toHaveBeenCalled();
  expect(api.loadCarOverview).not.toHaveBeenCalled();
});
it("does not make copy queries until opened and loads services only for the selected source", async () => {
  mount(
    <RevisionServiceActions
      userId="owner"
      car={car}
      target={modern()}
      canWrite
    />,
  );
  expect(api.listCarRevisions).not.toHaveBeenCalled();
  expect(api.listRevisionServiceCandidates).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("carCare.revision_copy_services"));
  await screen.findByRole("button", { name: /carCare.revision_at_km 40,000/ });
  expect(api.listRevisionServiceCandidates).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: /carCare.revision_at_km 40,000/ }),
  );
  await screen.findByLabelText("Oil");
  expect(api.listRevisionServiceCandidates).toHaveBeenCalledWith(
    "owner",
    "car",
    old,
    0,
    expect.any(AbortSignal),
  );
  expect(api.loadCarOverview).not.toHaveBeenCalled();
});
it("copies only selected names, disables existing services and never imports old notes, costs or dates", async () => {
  api.listRevisionServiceCandidates.mockResolvedValue({
    rows: [
      {
        description: "Oil",
        notes: "Do not copy",
        amount: 999,
        date: "1990-01-01",
      },
      { description: "Air", notes: "Old air note" },
    ],
    hasMore: false,
  });
  const saved = vi.fn();
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={modern([{ description: "Oil", notes: "Current oil" }])}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  await screen.findByRole("button", { name: /carCare.revision_at_km 40,000/ });
  fireEvent.click(
    screen.getByRole("button", { name: /carCare.revision_at_km 40,000/ }),
  );
  await screen.findByLabelText(/Oil/);
  expect(screen.getByLabelText(/Oil/)).toBeDisabled();
  expect(screen.getByText("carCare.revision_add_selected")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Air"));
  fireEvent.click(screen.getByText("carCare.revision_add_selected"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  const call = api.saveCarRevisionServices.mock.calls[0];
  expect(call[2]).toMatchObject({
    id: "current",
    service_date: "2026-12-15",
    amount: "850.10",
    service_items: [{ description: "Oil", notes: "Current oil" }],
  });
  expect(call[3]).toEqual([
    { id: expect.any(String), description: "Air", notes: "", plan_id: null },
  ]);
});
it("keeps selected names across candidate pages, sends one atomic batch and clears them when changing source", async () => {
  api.listRevisionServiceCandidates.mockImplementation(
    async (_u, _c, _s, page) =>
      page
        ? { rows: [{ description: "Brake" }], hasMore: false }
        : { rows: [{ description: "Air" }], hasMore: true },
  );
  const saved = vi.fn();
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={legacy}
      knownNames={[]}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  await screen.findByRole("button", { name: /carCare.revision_at_km 40,000/ });
  fireEvent.click(
    screen.getByRole("button", { name: /carCare.revision_at_km 40,000/ }),
  );
  await screen.findByLabelText("Air");
  fireEvent.click(screen.getByLabelText("Air"));
  fireEvent.click(screen.getByText("carCare.next"));
  await screen.findByLabelText("Brake");
  fireEvent.click(screen.getByLabelText("Brake"));
  fireEvent.click(screen.getByText("carCare.revision_add_selected"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.addLegacyRevisionServices).toHaveBeenCalledTimes(1);
  expect(
    api.addLegacyRevisionServices.mock.calls[0][4].map((i) => i.description),
  ).toEqual(["Air", "Brake"]);
});
it("limits selections to the remaining space in the revision and hides writes for READ access", async () => {
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={modern(
        Array.from({ length: 29 }, (_, i) => ({
          description: "Existing " + i,
        })),
      )}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await screen.findByRole("button", { name: /carCare.revision_at_km 40,000/ });
  fireEvent.click(
    screen.getByRole("button", { name: /carCare.revision_at_km 40,000/ }),
  );
  await screen.findByLabelText("Air");
  fireEvent.click(screen.getByLabelText("Air"));
  expect(screen.getByLabelText("Brake")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Air"));
  expect(screen.getByLabelText("Brake")).toBeEnabled();
  cleanup();
  mount(
    <RevisionServiceActions
      userId="reader"
      car={car}
      target={modern()}
      canWrite={false}
    />,
  );
  expect(screen.queryByText("carCare.revision_add_service")).toBeNull();
  expect(screen.queryByText("carCare.revision_copy_services")).toBeNull();
});
it("handles empty and failed source reads with retry and an explicit search submit", async () => {
  api.listCarRevisions.mockRejectedValue(new Error("private"));
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={legacy}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await screen.findByRole("alert", {}, { timeout: 4000 });
  api.listCarRevisions.mockResolvedValue({ rows: [], hasMore: false });
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByText("carCare.revision_copy_no_history");
  fill("carCare.revision_search", "Oil");
  const before = api.listCarRevisions.mock.calls.length;
  expect(api.listCarRevisions).toHaveBeenCalledTimes(before);
  fireEvent.click(screen.getByText("carCare.revision_search_action"));
  await waitFor(() =>
    expect(api.listCarRevisions.mock.calls.at(-1)[3].search).toBe("Oil"),
  );
});
it("retries source services failures, supports an empty source and choosing another revision", async () => {
  api.listRevisionServiceCandidates.mockRejectedValue(new Error("private"));
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={legacy}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await screen.findByRole("button", { name: /carCare.revision_at_km 40,000/ });
  fireEvent.click(
    screen.getByRole("button", { name: /carCare.revision_at_km 40,000/ }),
  );
  await screen.findByRole("alert", {}, { timeout: 4000 });
  api.listRevisionServiceCandidates.mockResolvedValue({
    rows: [],
    hasMore: false,
  });
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByText("carCare.revision_copy_no_services");
  fireEvent.click(screen.getByText("carCare.revision_choose_another"));
  await screen.findByRole("button", { name: /carCare.revision_at_km 30,000/ });
});
it("keeps pending saves from being submitted twice and allows cancelling an untouched form", async () => {
  let resolve;
  api.saveCarRevisionServices.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  const saved = vi.fn(),
    close = vi.fn();
  mount(
    <RevisionServiceEditor
      userId="owner"
      car={car}
      target={modern()}
      onClose={close}
      onSaved={saved}
    />,
  );
  fill("carCare.service", "Oil");
  const save = screen.getByText("carCare.save_service");
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() =>
    expect(api.saveCarRevisionServices).toHaveBeenCalledTimes(1),
  );
  expect(screen.getByText("common.cancel")).toBeDisabled();
  resolve("current");
  await waitFor(() => expect(saved).toHaveBeenCalled());
  cleanup();
  mount(
    <RevisionServiceEditor
      userId="owner"
      car={car}
      target={legacy}
      onClose={close}
      onSaved={saved}
    />,
  );
  fireEvent.click(screen.getByText("common.cancel"));
  expect(close).toHaveBeenCalled();
});
it("shows a useful error for a copy conflict without losing the selected names", async () => {
  api.saveCarRevisionServices.mockRejectedValueOnce(
    new Error("carCare.conflict"),
  );
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={modern()}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await screen.findByRole("button", { name: /carCare.revision_at_km 40,000/ });
  fireEvent.click(
    screen.getByRole("button", { name: /carCare.revision_at_km 40,000/ }),
  );
  await screen.findByLabelText("Air");
  fireEvent.click(screen.getByLabelText("Air"));
  fireEvent.click(screen.getByText("carCare.revision_add_selected"));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Air")).toBeChecked();
});

it("finds an older source beyond the first history page and excludes the target revision itself", async () => {
  const current = {
    ...old,
    group_key: "service:current",
    source: "service",
    service_id: "current",
    km: 60000,
  };
  api.listCarRevisions.mockImplementation(async (_u, _c, page) =>
    page
      ? { rows: [older], hasMore: false }
      : { rows: [current], hasMore: true },
  );
  mount(
    <RevisionServiceCopy
      userId="owner"
      car={car}
      target={modern()}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  await screen.findByText("carCare.revision_copy_no_history");
  expect(
    screen.queryByRole("button", { name: /carCare.revision_at_km 60,000/ }),
  ).toBeNull();
  fireEvent.click(screen.getByText("carCare.next"));
  await screen.findByRole("button", { name: /carCare.revision_at_km 30,000/ });
  fireEvent.click(screen.getByText("carCare.previous"));
  await screen.findByText("carCare.revision_copy_no_history");
});
it("does not query sources or allow more services after the revision has reached its capacity", () => {
  mount(
    <RevisionServiceActions
      userId="owner"
      car={car}
      target={modern(
        Array.from({ length: 30 }, (_, i) => ({ description: "Service " + i })),
      )}
      canWrite
    />,
  );
  expect(screen.getByText("carCare.revision_add_service")).toBeDisabled();
  expect(screen.getByText("carCare.revision_copy_services")).toBeDisabled();
  expect(screen.getByText("carCare.revision_limit")).toBeVisible();
  expect(api.listCarRevisions).not.toHaveBeenCalled();
});
