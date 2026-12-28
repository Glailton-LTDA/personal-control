import React, { useState } from "react";
import { beforeEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CatalogDialog, { CarServiceCatalog } from "./CarServiceCatalog";
import * as api from "../../lib/carServiceCatalog";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (k, p) => (p?.name ? `${k}:${p.name}` : k),
    i18n: { language: "en" },
  }),
}));
vi.mock("../../lib/carServiceCatalog", async (original) => ({
  ...(await original()),
  listCarServiceCatalog: vi.fn(),
  createCarCatalogService: vi.fn(),
}));
const rows = [
  {
    id: "oil",
    description: "Óleo",
    labels: { pt: "Óleo", en: "Oil" },
    category: "engine",
    source_page: 217,
  },
  {
    id: "brake",
    description: "Freios",
    labels: { en: "Brakes" },
    category: "brakes",
    source_page: 218,
  },
];
let client, onChange;
function Controlled(props) {
  const [selected, setSelected] = useState([]);
  return (
    <CarServiceCatalog
      userId="owner"
      selected={selected}
      onChange={(items) => {
        setSelected(items);
        onChange(items);
      }}
      {...props}
    />
  );
}
function mount(props = {}, dialog = false) {
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  onChange = vi.fn();
  return render(
    <QueryClientProvider client={client}>
      {dialog ? (
        <CatalogDialog userId="owner" onClose={props.onClose} />
      ) : (
        <Controlled {...props} />
      )}
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  api.listCarServiceCatalog.mockResolvedValue(rows);
  api.createCarCatalogService.mockResolvedValue({
    id: "custom",
    user_id: "owner",
    description: "Synthetic custom",
    category: "custom",
    labels: {},
  });
});
it("shows all manual operations, filters categories/text and preserves notes for selected services", async () => {
  mount();
  await screen.findByLabelText("Oil");
  expect(api.listCarServiceCatalog).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText("Oil"));
  fireEvent.click(screen.getByText("carCare.item_notes"));
  fireEvent.change(screen.getByLabelText("carCare.catalog_notes_for:Oil"), {
    target: { value: "Synthetic oil note" },
  });
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({
      description: "Oil",
      notes: "Synthetic oil note",
    }),
  ]);
  fireEvent.change(screen.getByLabelText("carCare.catalog_category"), {
    target: { value: "brakes" },
  });
  expect(screen.queryByLabelText("Oil")).toBeNull();
  expect(screen.getByLabelText("Brakes")).toBeVisible();
  fireEvent.change(screen.getByLabelText("carCare.catalog_search"), {
    target: { value: "missing" },
  });
  expect(screen.getByText("carCare.catalog_empty")).toBeVisible();
});
it("limits selection, allows deselection and prevents names already present in any translated form", async () => {
  mount({ limit: 1 });
  await screen.findByLabelText("Oil");
  fireEvent.click(screen.getByLabelText("Oil"));
  expect(screen.getByLabelText("Brakes")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Oil"));
  expect(screen.getByLabelText("Brakes")).not.toBeDisabled();
});
it("disables entries already in the revision and blocks changes while saving", async () => {
  mount({ knownNames: [" óleo "], busy: true });
  await screen.findByText("Oil");
  expect(screen.getByLabelText(/Oil/)).toBeDisabled();
  expect(screen.getByLabelText("Brakes")).toBeDisabled();
  expect(screen.getByText("carCare.revision_already_present")).toBeVisible();
});
it("creates one private reusable service, adds it to the selection and updates cache without a second list query", async () => {
  mount();
  await screen.findByLabelText("Oil");
  fireEvent.change(screen.getByLabelText("carCare.service"), {
    target: { value: "Synthetic custom" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.catalog_create" }),
  );
  await screen.findByLabelText("Synthetic custom");
  expect(api.createCarCatalogService).toHaveBeenCalledWith(
    "owner",
    "Synthetic custom",
  );
  expect(api.listCarServiceCatalog).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenLastCalledWith([
    expect.objectContaining({ description: "Synthetic custom" }),
  ]);
  expect(client.getQueryData(api.carCatalogKey("owner"))).toHaveLength(3);
});
it("retains typed data on a create failure and retries without leaking backend errors", async () => {
  api.createCarCatalogService.mockRejectedValueOnce(
    new Error("carCare.duplicate_service"),
  );
  mount();
  await screen.findByLabelText("Oil");
  fireEvent.change(screen.getByLabelText("carCare.service"), {
    target: { value: "Synthetic custom" },
  });
  fireEvent.click(screen.getByText("carCare.catalog_create"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "carCare.duplicate_service",
  );
  expect(screen.getByLabelText("carCare.service")).toHaveValue(
    "Synthetic custom",
  );
  fireEvent.click(screen.getByText("carCare.catalog_create"));
  await screen.findByLabelText("Synthetic custom");
});
it("shows catalogue failures with a retry and does not read anonymously", async () => {
  api.listCarServiceCatalog.mockRejectedValue(
    new Error("carCare.catalog_error"),
  );
  const root = mount();
  await screen.findByRole("alert");
  api.listCarServiceCatalog.mockResolvedValue(rows);
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByLabelText("Oil");
  root.unmount();
  api.listCarServiceCatalog.mockClear();
  mount({ userId: null });
  expect(api.listCarServiceCatalog).not.toHaveBeenCalled();
});
it("supports managing the same catalogue outside a revision without selecting performed work", async () => {
  const close = vi.fn();
  mount({ onClose: close }, true);
  await screen.findByText("Oil");
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  expect(screen.getByLabelText("carCare.catalog_custom_name")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "common.close" }));
  expect(close).toHaveBeenCalledOnce();
});
it("uses accent-insensitive search and does not double-submit a pending creation", async () => {
  let finish;
  api.createCarCatalogService.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mount();
  await screen.findByLabelText("Oil");
  fireEvent.change(screen.getByLabelText("carCare.catalog_search"), {
    target: { value: "oíl" },
  });
  expect(screen.getByLabelText("Oil")).toBeVisible();
  fireEvent.change(screen.getByLabelText("carCare.service"), {
    target: { value: "Synthetic custom" },
  });
  const button = screen.getByText("carCare.catalog_create");
  fireEvent.click(button);
  fireEvent.click(button);
  expect(api.createCarCatalogService).toHaveBeenCalledOnce();
  finish({
    id: "custom",
    description: "Synthetic custom",
    user_id: "owner",
    category: "custom",
  });
  await waitFor(() => expect(onChange).toHaveBeenCalled());
});

it("selects all 37 services in one click without additional requests and clears them", async () => {
  api.listCarServiceCatalog.mockResolvedValue(
    Array.from({ length: 37 }, (_, i) => ({
      id: String(i),
      description: `Service ${i}`,
      category: "custom",
      labels: {},
    })),
  );
  mount();
  fireEvent.click(await screen.findByText("carCare.catalog_select_all"));
  expect(onChange.mock.calls.at(-1)[0]).toHaveLength(37);
  expect(screen.getByText("carCare.catalog_select_all")).toBeDisabled();
  expect(api.listCarServiceCatalog).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("carCare.catalog_clear_all"));
  expect(onChange).toHaveBeenLastCalledWith([]);
});
it("selects only visible options, skips recorded names and preserves previous notes across filters", async () => {
  mount({ knownNames: ["Freios"] });
  fireEvent.click(await screen.findByText("carCare.catalog_select_all"));
  expect(onChange.mock.calls.at(-1)[0].map((row) => row.description)).toEqual([
    "Oil",
  ]);
  fireEvent.click(screen.getByText("carCare.item_notes"));
  fireEvent.change(screen.getByLabelText("carCare.catalog_notes_for:Oil"), {
    target: { value: "Keep this" },
  });
  fireEvent.change(screen.getByLabelText("carCare.catalog_search"), {
    target: { value: "brak" },
  });
  expect(screen.getByText("carCare.catalog_select_visible")).toBeDisabled();
  expect(screen.getByText("carCare.catalog_clear_visible")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("carCare.catalog_search"), {
    target: { value: "oil" },
  });
  expect(onChange.mock.calls.at(-1)[0][0].notes).toBe("Keep this");
  fireEvent.click(screen.getByText("carCare.catalog_clear_visible"));
  expect(onChange).toHaveBeenLastCalledWith([]);
});
