import React from "react";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CarRevisionHistory from "./CarRevisionHistory";
import {
  LegacyRevisionDetails,
  RecordedRevisionDetails,
  RevisionForm,
} from "./CarRevisionDetails";
import * as api from "../../lib/carData";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key, v) =>
      v?.km
        ? `${key} ${v.km}`
        : v?.name
          ? `${key} ${v.name}`
          : v?.names
            ? `${key} ${v.names} ${v.count}`
            : key,
  }),
}));
vi.mock("../../lib/carData", () => ({
  listCarRevisions: vi.fn(),
  listCarRevisionItems: vi.fn(),
  loadCarService: vi.fn(),
  updateCarRevisionItem: vi.fn(),
  listCarDocuments: vi.fn(),
  carDocumentUrl: vi.fn(),
  loadCarOverview: vi.fn(),
}));
vi.mock("./CarServiceForm", () => ({
  default: ({ entry, onSaved, onClose, kind }) => (
    <div role="dialog">
      <span>{entry ? "edit form" : `create ${kind}`}</span>
      <button onClick={onSaved}>Save service form</button>
      <button onClick={onClose}>Close form</button>
    </div>
  ),
}));
vi.mock("./CarPlanForm", () => ({
  default: ({ onSaved, onClose }) => (
    <div role="dialog">
      Plan form<button onClick={onSaved}>Save plan form</button>
      <button onClick={onClose}>Close form</button>
    </div>
  ),
}));
const car = { id: "car", user_id: "owner", name: "Synthetic car" };
const group = {
  group_key: "legacy:60000",
  source: "legacy",
  service_id: null,
  km: 60000,
  kind: "revision",
  description: null,
  service_date: "2026-12-15",
  first_date: "2026-12-15",
  workshop: null,
  total_amount: "850.10",
  item_count: 45,
  done_count: 44,
  pending_count: 1,
  skipped_count: 0,
  preview: ["Oil", "Air", "Brakes"],
  has_notes: true,
};
const visit = {
  ...group,
  group_key: "service:s",
  source: "service",
  service_id: "s",
  km: 50000,
  workshop: "Workshop",
  first_date: "2026-06-14",
  service_date: "2026-06-15",
  item_count: 1,
  done_count: 1,
  preview: ["Recorded oil"],
};
const item = {
  id: "oil",
  description: "Legacy oil",
  km_milestone: 60000,
  service_date: "2026-12-15",
  status: "DONE",
  notes: "Original item note",
};
const record = {
  id: "s",
  description: "Recorded visit",
  service_items: [{ description: "Recorded oil", notes: "Item specification" }],
  notes: "General warranty",
  workshop: "Workshop",
};
let clients = [];
function mount(
  ui = <CarRevisionHistory user={{ id: "owner" }} car={car} canWrite />,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  return {
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
    client,
  };
}
const open = (name = "60,000") =>
  fireEvent.click(
    screen.getByRole("button", {
      name: new RegExp(`carCare.revision_open_named.*${name}`),
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  api.listCarRevisions.mockResolvedValue({
    rows: [group, visit],
    hasMore: false,
  });
  api.listCarRevisionItems.mockResolvedValue({ rows: [item], hasMore: false });
  api.loadCarService.mockResolvedValue(record);
  api.updateCarRevisionItem.mockResolvedValue();
  api.listCarDocuments.mockResolvedValue({
    rows: [{ id: "pdf", file_name: "receipt.pdf" }],
    hasMore: false,
  });
  api.loadCarOverview.mockResolvedValue({ plans: [] });
});
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients = [];
});
it("loads just one summary page and opens a complete chosen milestone without loading other revisions or documents", async () => {
  mount();
  await screen.findByText("carCare.revision_at_km 60,000");
  expect(api.listCarRevisions).toHaveBeenCalledTimes(1);
  expect(api.listCarRevisionItems).not.toHaveBeenCalled();
  expect(api.loadCarService).not.toHaveBeenCalled();
  expect(api.listCarDocuments).not.toHaveBeenCalled();
  expect(api.loadCarOverview).not.toHaveBeenCalled();
  expect(
    screen.getByText(/carCare.revision_preview_more Oil, Air, Brakes 42/),
  ).toBeVisible();
  const button = screen.getByRole("button", {
    name: /carCare.revision_open_named.*60,000/,
  });
  open();
  await screen.findByText("Legacy oil");
  expect(api.listCarRevisionItems).toHaveBeenCalledWith(
    "owner",
    "car",
    60000,
    0,
    expect.any(AbortSignal),
  );
  expect(api.listCarDocuments).not.toHaveBeenCalled();
  expect(
    screen.getByRole("heading", {
      name: "carCare.revision_at_km 60,000",
      level: 3,
    }),
  ).toHaveFocus();
  fireEvent.click(screen.getByText("carCare.revision_back"));
  expect(button).toHaveFocus();
  expect(screen.queryByText("Legacy oil")).not.toBeInTheDocument();
});
it("opens recorded services with item/general notes and private receipts only on selection, then edits with lazy overview", async () => {
  mount();
  await screen.findByText("carCare.revision_at_km 50,000");
  open("50,000");
  await screen.findByText("Item specification");
  await screen.findByText("receipt.pdf");
  expect(screen.getByText("General warranty")).toBeVisible();
  expect(api.loadCarService).toHaveBeenCalledWith(
    "owner",
    "car",
    "s",
    expect.any(AbortSignal),
  );
  expect(api.loadCarOverview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("carCare.edit_service"));
  await screen.findByRole("dialog");
  expect(screen.getByText("edit form")).toBeVisible();
  fireEvent.click(screen.getByText("Save service form"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.loadCarOverview).toHaveBeenCalledTimes(1);
});
it("searches on explicit submit, resets group pagination and supports type/mileage filters and clearing", async () => {
  api.listCarRevisions.mockResolvedValue({ rows: [group], hasMore: true });
  mount();
  await screen.findByText("carCare.revision_at_km 60,000");
  fireEvent.click(screen.getByText("carCare.next"));
  await waitFor(() =>
    expect(api.listCarRevisions).toHaveBeenLastCalledWith(
      "owner",
      "car",
      1,
      expect.anything(),
      expect.any(AbortSignal),
    ),
  );
  fireEvent.change(screen.getByLabelText("carCare.revision_search"), {
    target: { value: "Oil_%" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.revision_filters" }),
  );
  fireEvent.change(screen.getByLabelText("carCare.revision_km_filter"), {
    target: { value: "60000" },
  });
  expect(api.listCarRevisions).toHaveBeenCalledTimes(2);
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.revision_search_action" }),
  );
  await waitFor(() =>
    expect(api.listCarRevisions).toHaveBeenLastCalledWith(
      "owner",
      "car",
      0,
      { search: "Oil_%", km: "60000", kind: "all" },
      expect.any(AbortSignal),
    ),
  );
  fireEvent.click(screen.getByText("carCare.revision_filter_revision"));
  await waitFor(() =>
    expect(api.listCarRevisions.mock.calls.at(-1)[3].kind).toBe("revision"),
  );
  fireEvent.click(screen.getByText("carCare.revision_clear_filters"));
  await waitFor(() =>
    expect(api.listCarRevisions.mock.calls.at(-1)[3]).toEqual({
      search: "",
      km: "",
      kind: "all",
    }),
  );
  expect(screen.getByLabelText("carCare.revision_search")).toHaveValue("");
  expect(screen.getByLabelText("carCare.revision_km_filter")).toHaveValue(null);
});
it("renders all summary states and keeps one-offs distinct with their descriptions and mileage", async () => {
  const rows = [
    { ...group, item_count: 0, done_count: 0, preview: [] },
    { ...visit, group_key: "pending", done_count: 0, pending_count: 1 },
    { ...visit, group_key: "skip", done_count: 0, skipped_count: 1 },
    { ...visit, group_key: "done" },
    { ...visit, group_key: "single", kind: "service", description: "Battery" },
  ];
  api.listCarRevisions.mockResolvedValue({ rows, hasMore: false });
  mount();
  await screen.findByText("Battery");
  for (const status of ["RECORDED", "PENDING", "SKIPPED", "DONE"])
    expect(screen.getByText(`carCare.revision_status_${status}`)).toBeVisible();
  expect(screen.getByText("carCare.revision_single")).toBeVisible();
});
it("paginates legacy items within a chosen revision and saves comments/status without losing history", async () => {
  api.listCarRevisionItems
    .mockResolvedValueOnce({ rows: [item], hasMore: true })
    .mockResolvedValueOnce({
      rows: [
        {
          ...item,
          id: "air",
          description: "Legacy air",
          notes: null,
          status: "SKIPPED",
        },
      ],
      hasMore: false,
    })
    .mockResolvedValue({ rows: [item], hasMore: true });
  const { client } = mount(
    <LegacyRevisionDetails userId="owner" carId="car" km={60000} canWrite />,
  );
  const invalidation = vi.spyOn(client, "invalidateQueries");
  await screen.findByText("Legacy oil");
  fireEvent.click(screen.getByText("carCare.next"));
  await screen.findByText("Legacy air");
  fireEvent.click(screen.getByText("carCare.previous"));
  await screen.findByText("Legacy oil");
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.edit_revision_item" }),
  );
  fireEvent.change(screen.getByLabelText("carCare.item_notes"), {
    target: { value: "Edited note" },
  });
  fireEvent.change(screen.getByLabelText("carCare.revision_item_status"), {
    target: { value: "PENDING" },
  });
  fireEvent.click(screen.getByText("common.save"));
  await waitFor(() =>
    expect(api.updateCarRevisionItem).toHaveBeenCalledWith(
      "owner",
      "car",
      "oil",
      { notes: "Edited note", status: "PENDING" },
    ),
  );
  expect(invalidation).toHaveBeenCalledWith({
    queryKey: ["cars", "owner", "car"],
  });
  expect(invalidation).toHaveBeenCalledWith({
    queryKey: ["car-notifications", "owner"],
  });
});
it("keeps editing failures visible, allows cancel and does not treat legacy total rows as performed services", async () => {
  api.listCarRevisionItems.mockResolvedValue({
    rows: [
      {
        ...item,
        description: "Custo Total da Revisão",
        status: null,
        completed: false,
      },
    ],
    hasMore: false,
  });
  api.updateCarRevisionItem.mockRejectedValueOnce(new Error("private"));
  mount(
    <LegacyRevisionDetails userId="owner" carId="car" km={60000} canWrite />,
  );
  await screen.findByText("carCare.revision_total_record");
  expect(screen.queryByText("carCare.revision_status_PENDING")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.edit_revision_item" }),
  );
  expect(screen.queryByLabelText("carCare.revision_item_status")).toBeNull();
  fireEvent.click(screen.getByText("common.save"));
  await screen.findByRole("alert");
  expect(api.updateCarRevisionItem).toHaveBeenLastCalledWith(
    "owner",
    "car",
    "oil",
    { notes: "Original item note" },
  );
  fireEvent.click(screen.getByText("common.cancel"));
  expect(screen.queryByRole("textbox")).toBeNull();
});
it("shows empty history, pages backwards, handles server errors and retries", async () => {
  api.listCarRevisions
    .mockResolvedValueOnce({ rows: [group], hasMore: true })
    .mockResolvedValue({ rows: [], hasMore: false });
  mount();
  await screen.findByText("carCare.revision_at_km 60,000");
  fireEvent.click(screen.getByText("carCare.next"));
  await screen.findByText("carCare.revision_empty");
  fireEvent.click(screen.getByText("carCare.previous"));
  await waitFor(() =>
    expect(api.listCarRevisions.mock.calls.at(-1)[2]).toBe(0),
  );
  cleanup();
  api.listCarRevisions.mockRejectedValue(new Error("private"));
  mount();
  await screen.findByRole("alert", {}, { timeout: 4000 });
  api.listCarRevisions.mockResolvedValue({ rows: [], hasMore: false });
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByText("carCare.revision_empty");
});
it("handles detail errors and empty legacy results and retries within the selected revision", async () => {
  api.listCarRevisionItems.mockRejectedValue(new Error("private"));
  mount(<LegacyRevisionDetails userId="owner" carId="car" km={60000} />);
  await screen.findByRole("alert", {}, { timeout: 4000 });
  api.listCarRevisionItems.mockResolvedValue({ rows: [], hasMore: false });
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByText("carCare.empty_history");
  cleanup();
  api.loadCarService.mockRejectedValue(new Error("private"));
  mount(<RecordedRevisionDetails userId="owner" car={car} serviceId="s" />);
  await screen.findByRole("alert", {}, { timeout: 4000 });
  api.loadCarService.mockResolvedValue({
    ...record,
    notes: null,
    service_items: [],
  });
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByText("Recorded visit");
  expect(screen.queryByText("carCare.edit_service")).toBeNull();
});
it("does not show write controls for READ access and never requests a history without authentication", async () => {
  const ui = (user) => (
    <CarRevisionHistory user={user} car={car} canWrite={false} />
  );
  mount(ui({ id: "reader" }));
  await screen.findByText("carCare.revision_at_km 60,000");
  expect(screen.queryByText("carCare.register_revision")).toBeNull();
  open();
  await screen.findByText("Legacy oil");
  expect(
    screen.queryByRole("button", { name: "carCare.edit_revision_item" }),
  ).toBeNull();
  cleanup();
  vi.clearAllMocks();
  mount(ui(null));
  expect(api.listCarRevisions).not.toHaveBeenCalled();
  expect(api.listCarRevisionItems).not.toHaveBeenCalled();
});
it("creates a revision or edits its plan from the history without eager data calls", async () => {
  mount();
  await screen.findByText("carCare.revision_at_km 60,000");
  expect(api.loadCarOverview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("carCare.register_revision"));
  await screen.findByText("create revision");
  fireEvent.click(screen.getByText("Close form"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "carCare.edit_plan" }));
  await screen.findByText("Plan form");
  fireEvent.click(screen.getByText("Save plan form"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("keeps unavailable editor context from opening a blank service form", async () => {
  const close = vi.fn();
  api.loadCarOverview.mockRejectedValue(new Error("private"));
  mount(
    <RevisionForm userId="owner" car={car} mode="service" onClose={close} />,
  );
  await screen.findByRole("alert", {}, { timeout: 4000 });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("common.cancel"));
  expect(close).toHaveBeenCalled();
});
it("preserves date-less legacy statuses and cancels an item edit", async () => {
  api.listCarRevisionItems.mockResolvedValue({
    rows: [
      {
        ...item,
        status: null,
        completed: true,
        service_date: null,
        notes: null,
      },
      {
        ...item,
        id: "pending",
        description: "Not yet done",
        status: null,
        completed: false,
      },
    ],
    hasMore: false,
  });
  mount(
    <LegacyRevisionDetails userId="owner" carId="car" km={60000} canWrite />,
  );
  await screen.findByText("Not yet done");
  const row = screen.getByText("Not yet done").closest("li");
  expect(
    within(row).getByText("carCare.revision_status_PENDING"),
  ).toBeVisible();
  fireEvent.click(
    within(row).getByRole("button", { name: /carCare.revision_record_named/ }),
  );
  fireEvent.click(within(row).getByText("common.cancel"));
  expect(api.updateCarRevisionItem).not.toHaveBeenCalled();
});

it("does not invent a missing service date when editing only the comment on a completed legacy item", async () => {
  api.listCarRevisionItems.mockResolvedValue({
    rows: [{ ...item, status: "DONE", completed: true, service_date: null }],
    hasMore: false,
  });
  mount(
    <LegacyRevisionDetails userId="owner" carId="car" km={60000} canWrite />,
  );
  await screen.findByText("Legacy oil");
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.edit_revision_item" }),
  );
  expect(screen.getByLabelText("carCare.service_date")).toHaveValue("");
  expect(screen.getByLabelText("carCare.service_date")).not.toBeRequired();
  fireEvent.change(screen.getByLabelText("carCare.item_notes"), {
    target: { value: "Preserved undated service" },
  });
  fireEvent.click(screen.getByText("common.save"));
  await waitFor(() =>
    expect(api.updateCarRevisionItem).toHaveBeenCalledWith(
      "owner",
      "car",
      "oil",
      { notes: "Preserved undated service", status: "DONE" },
    ),
  );
});
