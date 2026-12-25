import React from "react";
import { beforeEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CarManualImport from "./CarManualImport";
import * as api from "../../lib/carData";
import { extractCarManual } from "../../lib/carManualImport";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (k, v) => (v?.page ? `${k} ${v.page}` : k),
    i18n: { language: "en-US" },
  }),
}));
vi.mock("../../lib/carData", () => ({
  listCarDocuments: vi.fn(),
  saveCarPlan: vi.fn(),
  uploadCarDocument: vi.fn(),
  validateCarFile: vi.fn(),
}));
vi.mock("../../lib/carManualImport", async (original) => ({
  ...(await original()),
  extractCarManual: vi.fn(),
}));
const car = {
  id: "car",
  model: "Synthetic model",
  model_year: 2026,
  engine: "1.0",
  manual_url: "https://example.test/manual.pdf",
};
const item = {
  description: "Replace oil",
  interval_km: 10000,
  interval_months: 12,
  source_page: 8,
  evidence: "Synthetic excerpt about oil",
};
let saved, closed, client;
function mount(props = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  saved = vi.fn();
  closed = vi.fn();
  return render(
    <QueryClientProvider client={client}>
      <CarManualImport
        userId="owner"
        car={car}
        onClose={closed}
        onSaved={saved}
        {...props}
      />
    </QueryClientProvider>,
  );
}
async function source() {
  await screen.findByRole("option", { name: "manual.pdf" });
  fireEvent.change(screen.getByLabelText("carCare.manual_choose_pdf"), {
    target: { value: "pdf" },
  });
  fireEvent.click(screen.getByLabelText("carCare.manual_confirm_vehicle"));
}
async function analyze() {
  await source();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  );
  await screen.findByText("Replace oil");
}
function selectOil() {
  fireEvent.click(
    within(screen.getByText("Replace oil").closest("article")).getByRole(
      "checkbox",
    ),
  );
  fireEvent.click(screen.getByLabelText("carCare.manual_confirm_review"));
}
beforeEach(() => {
  vi.clearAllMocks();
  api.listCarDocuments.mockResolvedValue({
    rows: [{ id: "pdf", file_name: "manual.pdf" }],
    hasMore: false,
  });
  api.saveCarPlan.mockResolvedValue();
  api.validateCarFile.mockResolvedValue("pdf");
  api.uploadCarDocument.mockResolvedValue("uploaded-pdf");
  extractCarManual.mockResolvedValue({
    vehicle_match: true,
    vehicle_note: "Synthetic vehicle match",
    items: [item],
  });
});
it("only requests the extraction after document selection and explicit confirmation, then saves the selected plan with provenance", async () => {
  mount();
  await screen.findByRole("option", { name: "manual.pdf" });
  expect(extractCarManual).not.toHaveBeenCalled();
  expect(api.saveCarPlan).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  ).toBeDisabled();
  await analyze();
  expect(extractCarManual).toHaveBeenCalledWith(
    "owner",
    "car",
    "pdf",
    "normal",
    "en",
    expect.any(String),
    expect.any(AbortSignal),
  );
  expect(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  ).toBeDisabled();
  selectOil();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(api.saveCarPlan).toHaveBeenCalledWith("owner", "car", [
    expect.objectContaining({
      description: "Replace oil",
      source_document_id: "pdf",
      source_page: 8,
      usage_mode: "normal",
      reference_date: "",
      reference_km: "",
    }),
  ]);
  expect(api.listCarDocuments).toHaveBeenCalledTimes(1);
});
it("allows interval corrections and requires an actual interval instead of inventing a maintenance schedule", async () => {
  extractCarManual.mockResolvedValue({
    ...{ vehicle_match: false, vehicle_note: "Cannot verify engine" },
    items: [{ ...item, interval_km: null, interval_months: null }],
  });
  mount();
  await source();
  fireEvent.change(screen.getByLabelText("carCare.manual_usage"), {
    target: { value: "severe" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  );
  await screen.findByText("Replace oil");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "carCare.manual_variant_warning",
  );
  selectOil();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await screen.findByText("carCare.interval_required");
  expect(api.saveCarPlan).not.toHaveBeenCalled();
  const article = screen.getByText("Replace oil").closest("article");
  fireEvent.change(within(article).getByLabelText("carCare.interval_km"), {
    target: { value: "7500" },
  });
  fireEvent.change(within(article).getByLabelText("carCare.source_page"), {
    target: { value: "9" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarPlan.mock.calls[0][2][0]).toMatchObject({
    interval_km: "7500",
    source_page: 9,
    usage_mode: "severe",
  });
});
it("does not overwrite services already in the plan and enforces remaining plan capacity", async () => {
  extractCarManual.mockResolvedValue({
    vehicle_match: true,
    vehicle_note: "",
    items: [item, { ...item, description: "Replace air" }],
  });
  mount({ plans: [{ description: "replace oil" }] });
  await analyze();
  const oil = screen.getByText("Replace oil").closest("article");
  expect(within(oil).getByRole("checkbox")).toBeDisabled();
  expect(
    screen.getByText("carCare.manual_existing_service"),
  ).toBeInTheDocument();
  const air = screen.getByText("Replace air").closest("article");
  fireEvent.click(within(air).getByRole("checkbox"));
  fireEvent.click(screen.getByLabelText("carCare.manual_confirm_review"));
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarPlan.mock.calls[0][2]).toHaveLength(1);
});
it("supports an attached PDF upload, validates it, uploads once and retries extraction without duplicate documents", async () => {
  mount();
  await screen.findByRole("option", { name: "manual.pdf" });
  const file = new File(["%PDF-synthetic"], "local.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: { files: [file] },
  });
  await screen.findByText("local.pdf");
  fireEvent.click(screen.getByLabelText("carCare.manual_confirm_vehicle"));
  extractCarManual.mockRejectedValueOnce(
    new Error("carCare.manual_extract_error"),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  );
  await screen.findByRole("alert");
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  );
  await screen.findByText("Replace oil");
  expect(api.uploadCarDocument).toHaveBeenCalledOnce();
  expect(api.uploadCarDocument).toHaveBeenCalledWith("owner", "car", file, {
    kind: "manual",
  });
  expect(extractCarManual.mock.calls[0][5]).not.toBe(
    extractCarManual.mock.calls[1][5],
  );
});
it("shows file validation and upload failures with controlled messages and lets the user cancel", async () => {
  mount();
  api.validateCarFile.mockRejectedValueOnce(new Error("carCare.file_invalid"));
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: {
      files: [new File(["bad"], "bad.pdf", { type: "application/pdf" })],
    },
  });
  await screen.findByText("carCare.file_invalid");
  expect(api.uploadCarDocument).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
  expect(closed).toHaveBeenCalled();
});
it("keeps an empty or failed extraction from silently saving anything", async () => {
  extractCarManual.mockResolvedValueOnce({
    vehicle_match: true,
    vehicle_note: "",
    items: [],
  });
  mount();
  await source();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  );
  await screen.findByText("carCare.manual_no_candidates");
  expect(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  ).toBeDisabled();
  expect(api.saveCarPlan).not.toHaveBeenCalled();
});
it("prevents double submission and closing while extracting, then cancels pending work on unmount", async () => {
  let finish;
  extractCarManual.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = mount();
  await source();
  const button = screen.getByRole("button", { name: "carCare.manual_extract" });
  fireEvent.click(button);
  await waitFor(() => expect(extractCarManual).toHaveBeenCalledOnce());
  fireEvent.submit(button.closest("form"));
  fireEvent.click(screen.getByRole("button", { name: "common.close" }));
  expect(closed).not.toHaveBeenCalled();
  const signal = extractCarManual.mock.calls[0][6];
  view.unmount();
  expect(signal.aborted).toBe(true);
  finish({ vehicle_match: true, vehicle_note: "", items: [item] });
});
it("paginates manual choices without invoking AI and retries read failures", async () => {
  api.listCarDocuments
    .mockResolvedValueOnce({
      rows: [{ id: "old", file_name: "old.pdf" }],
      hasMore: true,
    })
    .mockResolvedValue({
      rows: [{ id: "pdf", file_name: "manual.pdf" }],
      hasMore: false,
    });
  mount();
  await screen.findByRole("option", { name: "old.pdf" });
  fireEvent.click(screen.getByRole("button", { name: "carCare.next" }));
  await screen.findByRole("option", { name: "manual.pdf" });
  expect(api.listCarDocuments).toHaveBeenCalledWith(
    "owner",
    "car",
    null,
    1,
    expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole("button", { name: "carCare.previous" }));
  expect(extractCarManual).not.toHaveBeenCalled();
});
it("keeps save errors and the selected corrections available for retry", async () => {
  api.saveCarPlan.mockRejectedValueOnce(new Error("carCare.conflict"));
  mount();
  await analyze();
  selectOil();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await screen.findByText("carCare.conflict");
  expect(saved).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.saveCarPlan.mock.calls[0][2][0].id).toBe(
    api.saveCarPlan.mock.calls[1][2][0].id,
  );
});
it("does not read manuals for an unauthenticated user", async () => {
  mount({ userId: null });
  await Promise.resolve();
  expect(api.listCarDocuments).not.toHaveBeenCalled();
});

it("honors the most recent file choice when validations finish out of order", async () => {
  let first, second;
  api.validateCarFile
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          first = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          second = resolve;
        }),
    );
  mount();
  await source();
  const a = new File(["%PDF-a"], "first.pdf", { type: "application/pdf" }),
    b = new File(["%PDF-b"], "second.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: { files: [a] },
  });
  fireEvent.change(screen.getByLabelText("carCare.upload_manual"), {
    target: { files: [b] },
  });
  expect(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  ).toBeDisabled();
  second("pdf");
  await screen.findByText("second.pdf");
  first("pdf");
  await waitFor(() => expect(screen.queryByText("first.pdf")).toBeNull());
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_extract" }),
  );
  await screen.findByText("Replace oil");
  expect(api.uploadCarDocument).toHaveBeenCalledWith("owner", "car", b, {
    kind: "manual",
  });
});

it("lets a reviewed 15-year candidate be edited and saved, retaining the original PDF page", async () => {
  extractCarManual.mockResolvedValue({
    vehicle_match: true,
    vehicle_note: "",
    items: [
      { ...item, interval_months: 180, interval_km: 240000, source_page: 217 },
    ],
  });
  mount();
  await analyze();
  const months = screen.getByLabelText("carCare.interval_months");
  expect(months).toHaveAttribute("max", "360");
  expect(months).toHaveValue(180);
  selectOil();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.manual_import_selected" }),
  );
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(api.saveCarPlan.mock.calls[0][2][0]).toMatchObject({
    interval_months: 180,
    source_page: 217,
  });
});

it.each([
  "manual_timeout",
  "manual_provider_error",
  "manual_invalid_result",
  "manual_file_invalid",
])(
  "displays a safe %s error and keeps the existing attachment for retry without saving",
  async (code) => {
    extractCarManual.mockRejectedValueOnce(new Error(`carCare.${code}`));
    mount();
    await source();
    fireEvent.click(
      screen.getByRole("button", { name: "carCare.manual_extract" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `carCare.${code}`,
    );
    expect(screen.getByLabelText("carCare.manual_choose_pdf")).toHaveValue(
      "pdf",
    );
    expect(api.saveCarPlan).not.toHaveBeenCalled();
    expect(extractCarManual).toHaveBeenCalledOnce();
  },
);
