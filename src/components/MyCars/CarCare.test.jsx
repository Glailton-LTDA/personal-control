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
import CarServiceForm from "./CarServiceForm";
import CarPlanForm from "./CarPlanForm";
import CarManualForm from "./CarManualForm";
import CarMaintenancePanel, { CarPlanCard } from "./CarMaintenancePanel";
import CarServiceHistory from "./CarServiceHistory";
import { CarDocument, CarPreviousNotes, CarDate } from "./CarCareUI";
import * as api from "../../lib/carData";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, values) => (values?.name ? `${key} ${values.name}` : key),
    i18n: { language: "en" },
  }),
}));
vi.mock("../../lib/carData", () => ({
  recordCarService: vi.fn(),
  uploadCarDocument: vi.fn(),
  validateCarFile: vi.fn(),
  saveCarPlan: vi.fn(),
  saveCarManualLink: vi.fn(),
  loadCarOverview: vi.fn(),
  listCarServices: vi.fn(),
  listCarDocuments: vi.fn(),
  carDocumentUrl: vi.fn(),
  listCarPreviousNotes: vi.fn(),
}));
const car = {
  id: "car",
  name: "Synthetic car",
  plate: "AAA0000",
  current_km: 48600,
  user_id: "owner",
};
const plan = {
  id: "oil",
  description: "Oil",
  enabled: true,
  reminders_enabled: true,
  interval_km: 10000,
  interval_months: 12,
  last_service_date: "2026-01-10",
  last_service_km: 40000,
  next_km: 50000,
  next_date: "2027-01-10",
  current_km: 48600,
  reference_date: "2026-01-10",
  reference_km: 40000,
};
const entry = {
  id: "service",
  car_id: "car",
  service_date: "2026-12-15",
  km_at_service: 48600,
  description: "Synthetic visit",
  amount: 650,
  notes: "General note",
  workshop: "Synthetic shop",
  entry_kind: "revision",
  service_items: [{ description: "Oil", plan_id: "oil", notes: "Item note" }],
  updated_at: "2026-12-15T12:00:00Z",
};
let clients = [];
function mount(ui) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  return {
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
    client,
  };
}
const fill = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const toggleDetails = (el) => {
  el.open = true;
  fireEvent(el, new Event("toggle"));
};
beforeEach(() => {
  vi.clearAllMocks();
  api.recordCarService.mockResolvedValue("service");
  api.uploadCarDocument.mockResolvedValue("doc");
  api.validateCarFile.mockResolvedValue("pdf");
  api.saveCarPlan.mockResolvedValue();
  api.saveCarManualLink.mockResolvedValue();
  api.loadCarOverview.mockResolvedValue({
    plans: [plan],
    total: 650,
    current_km: 48600,
    manuals: [],
  });
  api.listCarServices.mockResolvedValue({ rows: [{...entry,entry_kind:"service"}], hasMore: false });
  api.listCarDocuments.mockResolvedValue({ rows: [], hasMore: false });
  api.carDocumentUrl.mockResolvedValue("https://example.test/signed");
  api.listCarPreviousNotes.mockResolvedValue([
    {
      id: "old",
      date: "2025-01-01",
      km: 40000,
      notes: "Earlier synthetic comment",
    },
  ]);
});
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients = [];
});
it("registers several selected services with item notes, general notes and a new catalog item", async () => {
  const saved = vi.fn(),
    close = vi.fn();
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      plans={[plan]}
      initialPlanId="oil"
      catalog={["Brake fluid"]}
      onClose={close}
      onSaved={saved}
    />,
  );
  expect(api.listCarPreviousNotes).not.toHaveBeenCalled();
  toggleDetails(screen.getByText("carCare.details_notes").closest("details"));
  fill("carCare.item_notes", "Oil specification");
  fireEvent.click(screen.getByText("carCare.previous_notes"));
  await screen.findByText("Earlier synthetic comment");
  fill("carCare.add_service", "Battery");
  fireEvent.click(screen.getByText("carCare.create_service Battery"));
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  fill("carCare.add_service", "Brake");
  fireEvent.click(screen.getByRole("button", { name: "Brake fluid" }));
  fill("carCare.total_amount", "650,00");
  fill("carCare.workshop", "Workshop");
  fill("carCare.general_notes", "General warranty");
  fireEvent.click(screen.getByRole("button", { name: "carCare.save_service" }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith("service"));
  expect(api.recordCarService).toHaveBeenCalledWith(
    "owner",
    "car",
    expect.any(String),
    expect.objectContaining({ notes: "General warranty", amount: "650,00" }),
    expect.arrayContaining([
      expect.objectContaining({
        description: "Oil",
        notes: "Oil specification",
      }),
      expect.objectContaining({ description: "Battery", selected: true }),
    ]),
  );
});
it("records an optional recurring one-off and allows editing an existing service", async () => {
  const saved = vi.fn();
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      kind="service"
      plans={[]}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.service", "Tire repair");
  fill("carCare.item_notes", "Rear tire");
  fireEvent.click(screen.getByLabelText("carCare.include_plan"));
  fill("carCare.interval_km", "5000");
  fill("carCare.interval_months", "12");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.recordCarService.mock.calls[0][4][0]).toMatchObject({
    include_plan: true,
    interval_km: "5000",
    interval_months: "12",
  });
  cleanup();
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      entry={entry}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.general_notes", "Updated");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await waitFor(() => expect(api.recordCarService).toHaveBeenCalledTimes(2));
  expect(api.recordCarService.mock.calls[1][2]).toBe("service");
  expect(api.recordCarService.mock.calls[1][3]).toMatchObject({
    edit: true,
    expected_updated_at: entry.updated_at,
  });
});
it("retries failed attachments with the same request ID and does not duplicate the service", async () => {
  const saved = vi.fn();
  api.uploadCarDocument.mockRejectedValueOnce(new Error("network"));
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      initialPlanId="oil"
      plans={[plan]}
      onSaved={saved}
      onClose={() => {}}
    />,
  );
  const file = new File(["%PDF-1.7"], "synthetic.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(screen.getByLabelText("carCare.attach_receipts"), {
    target: { files: [file] },
  });
  await screen.findByText("synthetic.pdf");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await screen.findByText("carCare.attachment_retry");
  expect(saved).not.toHaveBeenCalled();
  expect(screen.getByLabelText("carCare.general_notes")).toBeDisabled();
  fireEvent.click(screen.getByText("carCare.retry_attachments"));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(api.recordCarService).toHaveBeenCalledTimes(1);
});
it("rejects invalid files and surfaces safe save errors; prevents concurrent saves", async () => {
  let resolve;
  api.recordCarService.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  api.validateCarFile.mockRejectedValueOnce(new Error("carCare.file_invalid"));
  const saved = vi.fn();
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      plans={[plan]}
      initialPlanId="oil"
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fireEvent.change(screen.getByLabelText("carCare.attach_receipts"), {
    target: { files: [new File(["x"], "bad.html")] },
  });
  await screen.findByText("carCare.file_invalid");
  const button = screen.getByText("carCare.save_service");
  fireEvent.click(button);
  fireEvent.submit(button.closest("form"));
  expect(api.recordCarService).toHaveBeenCalledTimes(1);
  resolve("service");
  await waitFor(() => expect(saved).toHaveBeenCalled());
  cleanup();
  api.recordCarService.mockRejectedValueOnce(new Error("private server error"));
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      kind="service"
      entry={{ ...entry, service_items: [], entry_kind: "service" }}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fireEvent.click(screen.getByText("carCare.save_service"));
  await screen.findByText("carCare.error");
  expect(screen.queryByText("private server error")).not.toBeInTheDocument();
});
it("lets users remove selected files before saving", async () => {
  mount(
    <CarServiceForm
      userId="owner"
      car={car}
      plans={[]}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("carCare.attach_receipts"), {
    target: { files: [new File(["pdf"], "file.pdf")] },
  });
  await screen.findByText("file.pdf");
  fireEvent.click(screen.getByText("carCare.remove_file"));
  expect(screen.queryByText("file.pdf")).not.toBeInTheDocument();
});
it("edits per-vehicle intervals, reference date, source page and reminder settings", async () => {
  const saved = vi.fn();
  mount(
    <CarPlanForm
      userId="owner"
      car={car}
      plans={[plan]}
      catalog={["Oil", "Battery"]}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.interval_months", "6");
  fill("carCare.last_date", "2026-01-15");
  fill("carCare.last_km", "40001");
  fill("carCare.source_page", "47");
  fireEvent.click(screen.getByLabelText("carCare.reminders_enabled"));
  fireEvent.click(screen.getByText("carCare.add_service"));
  const fields = screen.getAllByLabelText("carCare.service");
  fireEvent.change(fields[1], { target: { value: "Battery" } });
  fireEvent.change(screen.getAllByLabelText("carCare.interval_months")[1], {
    target: { value: "24" },
  });
  fireEvent.click(screen.getByText("carCare.confirm_plan"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarPlan.mock.calls[0][2][0]).toMatchObject({
    interval_months: "6",
    reference_date: "2026-01-15",
    source_page: "47",
    reminders_enabled: false,
  });
});
it("allows creating and removing new plan rows and preserves existing rows when disabled", async () => {
  const saved = vi.fn();
  mount(
    <CarPlanForm
      userId="owner"
      car={car}
      plans={[]}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.service", "Oil");
  fill("carCare.interval_km", "10000");
  fireEvent.click(screen.getByText("carCare.add_service"));
  fireEvent.click(screen.getAllByText("carCare.remove_plan_item")[1]);
  expect(screen.getAllByLabelText("carCare.service")).toHaveLength(1);
  api.saveCarPlan.mockRejectedValueOnce(new Error("carCare.interval_required"));
  fireEvent.click(screen.getByText("carCare.confirm_plan"));
  await screen.findByText("carCare.interval_required");
  fireEvent.click(screen.getByText("carCare.confirm_plan"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
});
it("searches an official manual, saves a link/PDF and requires user review", async () => {
  const saved = vi.fn();
  mount(
    <CarManualForm
      userId="owner"
      car={car}
      isOwner
      documents={[]}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  fill("carCare.manufacturer", "Synthetic");
  fill("carCare.model", "Hatch");
  fill("carCare.model_year", "2022");
  fill("carCare.engine", "1.0");
  expect(screen.getByText("carCare.search_manual_online").href).toContain(
    "Synthetic",
  );
  fill("carCare.manual_url", "https://example.test/manual.pdf");
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: {
      files: [new File(["%PDF"], "manual.pdf", { type: "application/pdf" })],
    },
  });
  await screen.findByText("manual.pdf");
  fireEvent.click(screen.getByText("carCare.use_manual"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarManualLink).toHaveBeenCalledWith(
    "owner",
    "car",
    expect.objectContaining({ model: "Hatch" }),
  );
  expect(api.uploadCarDocument).toHaveBeenCalledWith(
    "owner",
    "car",
    expect.any(File),
    { kind: "manual" },
  );
});
it("shared writers can attach manuals without changing owner metadata, and failures stay controlled", async () => {
  const saved = vi.fn();
  mount(
    <CarManualForm
      userId="writer"
      car={car}
      isOwner={false}
      onClose={() => {}}
      onSaved={saved}
    />,
  );
  expect(screen.getByLabelText("carCare.manual_url")).toBeDisabled();
  expect(screen.getByText("carCare.use_manual")).toBeDisabled();
  api.validateCarFile.mockRejectedValueOnce(new Error("carCare.file_invalid"));
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: { files: [new File(["x"], "bad.pdf")] },
  });
  await screen.findByText("carCare.file_invalid");
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: {
      files: [new File(["%PDF"], "manual.pdf", { type: "application/pdf" })],
    },
  });
  await screen.findByText("manual.pdf");
  fireEvent.click(screen.getByText("carCare.use_manual"));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarManualLink).not.toHaveBeenCalled();
});
it("shows summary and plan forms, preserves owner actions and allows selecting a vehicle", async () => {
  const select = vi.fn(),
    edit = vi.fn();
  mount(
    <CarMaintenancePanel
      user={{ id: "owner" }}
      car={car}
      cars={[car, { ...car, id: "other", name: "Other" }]}
      canWrite
      isOwner
      onSelect={select}
      onEdit={edit}
      onShare={() => {}}
      onArchive={() => {}}
      onDelete={() => {}}
      onCarSaved={() => {}}
    />,
  );
  await screen.findByText("Oil");
  expect(screen.getByTestId("car-km")).toBeVisible();
  fill("carCare.select_vehicle", "other");
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: "other" }));
  fireEvent.click(screen.getByText("carCare.update_km"));
  expect(edit).toHaveBeenCalled();
  fireEvent.click(screen.getByText("carCare.edit_plan"));
  expect(screen.getByRole("dialog")).toBeVisible();
  fireEvent.click(screen.getByText("common.cancel"));
  fireEvent.click(screen.getByText("carCare.register_single"));
  fill("carCare.service", "Tire repair");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await screen.findByText("carCare.saved_revision");
});
it("supports an empty plan, view-only access, unknown baselines and controlled load failures", async () => {
  api.loadCarOverview.mockResolvedValueOnce({ plans: [], total: 0 });
  mount(
    <CarMaintenancePanel
      user={{ id: "owner" }}
      car={car}
      canWrite
      isOwner
      onCarSaved={() => {}}
    />,
  );
  await screen.findByText("carCare.empty_plan");
  fireEvent.click(screen.getByText("carCare.configure_plan"));
  expect(screen.getByRole("dialog")).toBeVisible();
  cleanup();
  api.loadCarOverview
    .mockRejectedValueOnce(new Error("private"))
    .mockRejectedValueOnce(new Error("private"));
  mount(
    <CarMaintenancePanel
      user={{ id: "reader" }}
      car={car}
      canWrite={false}
      isOwner={false}
    />,
  );
  await screen.findByText("carCare.error", {}, { timeout: 4000 });
  api.loadCarOverview.mockResolvedValue({
    plans: [{ ...plan, next_date: null, next_km: null }],
    total: 0,
  });
  fireEvent.click(screen.getByText("carCare.retry"));
  await screen.findByText("carCare.baseline_needed");
  expect(
    screen.queryByText("carCare.register_revision"),
  ).not.toBeInTheDocument();
});
it("shows plan dates, mileage-only and source information without claiming unknown items are up to date", () => {
  mount(
    <>
      <CarPlanCard
        plan={{ ...plan, source_page: 47, next_date: null, next_km: 48000 }}
        canWrite
        onRegister={() => {}}
      />
      <CarPlanCard
        plan={{
          ...plan,
          id: "other",
          last_service_date: null,
          last_service_km: null,
          next_date: "2026-01-01",
          next_km: null,
        }}
      />
      <CarDate value={null} />
    </>,
  );
  expect(screen.getAllByText("carCare.first_due")).toHaveLength(2);
  expect(screen.getByText("carCare.source_page_value")).toBeVisible();
});
it("loads history documents only when details are opened, supports pagination and edits", async () => {
  api.listCarServices
    .mockResolvedValueOnce({ rows: [{...entry,entry_kind:"service"}], hasMore: true })
    .mockResolvedValueOnce({ rows: [], hasMore: false });
  const { container } = mount(
    <CarServiceHistory user={{ id: "owner" }} car={car} canWrite />,
  );
  await screen.findByText("Synthetic visit");
  expect(api.listCarDocuments).not.toHaveBeenCalled();
  toggleDetails(container.querySelector("details"));
  await waitFor(() =>
    expect(api.listCarDocuments).toHaveBeenCalledWith(
      "owner",
      "car",
      "service",
      0,
    ),
  );
  fireEvent.click(screen.getByText("carCare.next"));
  await screen.findByText("carCare.empty_history");
  fireEvent.click(screen.getByText("carCare.previous"));
  await screen.findByText("Synthetic visit");
  fireEvent.click(screen.getByText("carCare.edit_service"));
  await screen.findByLabelText("carCare.general_notes");
  fill("carCare.general_notes", "Edited history note");
  fireEvent.click(screen.getByText("carCare.save_service"));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});
it("shows earlier notes only on demand, handles empty/error states and download failures", async () => {
  api.listCarPreviousNotes.mockResolvedValueOnce([]);
  mount(
    <CarPreviousNotes
      userId="owner"
      carId="car"
      item={{ description: "Oil" }}
    />,
  );
  expect(api.listCarPreviousNotes).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("carCare.previous_notes"));
  await screen.findByText("carCare.no_notes");
  cleanup();
  api.carDocumentUrl.mockRejectedValueOnce(new Error("private"));
  mount(
    <CarDocument
      userId="owner"
      document={{ id: "doc", file_name: "file.pdf", storage_path: "path" }}
    />,
  );
  fireEvent.click(screen.getByText("carCare.download"));
  await screen.findByText("carCare.error");
});
it('explicitly links a one-off to an existing maintenance without creating a duplicate plan',async()=>{
 const saved=vi.fn();mount(<CarServiceForm userId="owner" car={car} plans={[plan]} kind="service" onClose={()=>{}} onSaved={saved}/>);
 fill('carCare.service','Oil');fireEvent.click(screen.getByLabelText('carCare.include_plan'));expect(screen.getByLabelText('carCare.include_plan')).toBeChecked();expect(screen.queryByLabelText('carCare.interval_months')).not.toBeInTheDocument();fireEvent.click(screen.getByText('carCare.save_service'));await waitFor(()=>expect(saved).toHaveBeenCalled());expect(api.recordCarService.mock.calls[0][4][0]).toMatchObject({plan_id:'oil',include_plan:false});
});
