import React from "react";
import { beforeEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  LegacyTotalEditor,
  RevisionDeleteDialog,
} from "./CarRevisionMutationDialogs";
import * as api from "../../lib/carData";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, v) => (v?.name ? `${key} ${v.name}` : key),
  }),
}));
vi.mock("../../lib/carData", () => ({
  removeCarRevisionService: vi.fn(),
  removeLegacyRevisionService: vi.fn(),
  loadLegacyRevisionFinancials: vi.fn(),
  saveLegacyRevisionTotal: vi.fn(),
}));
let client;
const mount = (ui) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
};
beforeEach(() => {
  vi.clearAllMocks();
  api.removeCarRevisionService.mockResolvedValue();
  api.removeLegacyRevisionService.mockResolvedValue();
  api.loadLegacyRevisionFinancials.mockResolvedValue({
    amount: "1234.56",
    version: "v",
    notes: ["Historical note"],
  });
  api.saveLegacyRevisionTotal.mockResolvedValue();
});
it("requires confirmation before removing a modern item and refreshes visible revision data", async () => {
  const onSaved = vi.fn(),
    onClose = vi.fn(),
    record = { id: "revision" };
  mount(
    <RevisionDeleteDialog
      userId="owner"
      carId="car"
      target={{ source: "service", record }}
      item={{ description: "Oil" }}
      index={0}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  expect(api.removeCarRevisionService).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.remove_revision_service" }),
  );
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(api.removeCarRevisionService).toHaveBeenCalledWith(
    "owner",
    "car",
    record,
    0,
  );
});
it("can cancel deletion without writes and preserves legacy revision context when confirming", async () => {
  const onClose = vi.fn(),
    onSaved = vi.fn(),
    item = { id: "item", description: "Air", updated_at: "stamp" };
  mount(
    <RevisionDeleteDialog
      userId="owner"
      carId="car"
      target={{ source: "legacy", km: 60000 }}
      item={item}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
  expect(onClose).toHaveBeenCalled();
  expect(api.removeLegacyRevisionService).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.remove_revision_service" }),
  );
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(api.removeLegacyRevisionService).toHaveBeenCalledWith(
    "owner",
    "car",
    60000,
    item,
  );
});
it("rejects duplicate submissions and keeps a conflict visible for retry", async () => {
  let fail;
  api.removeCarRevisionService.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const close = vi.fn();
  mount(
    <RevisionDeleteDialog
      userId="owner"
      carId="car"
      target={{ source: "service", record: { id: "r" } }}
      item={{ description: "Oil" }}
      index={0}
      onSaved={vi.fn()}
      onClose={close}
    />,
  );
  const button = screen.getByRole("button", {
    name: "carCare.remove_revision_service",
  });
  fireEvent.click(button);
  await waitFor(() =>
    expect(api.removeCarRevisionService).toHaveBeenCalledOnce(),
  );
  fireEvent.submit(button.closest("form"));
  fireEvent.click(screen.getByRole("button", { name: "common.close" }));
  expect(close).not.toHaveBeenCalled();
  fail(new Error("carCare.conflict"));
  await screen.findByText("carCare.conflict");
  expect(api.removeCarRevisionService).toHaveBeenCalledOnce();
});
it("loads total and financial notes only when opening the separate editor and saves its version", async () => {
  mount(<LegacyTotalEditor userId="owner" carId="car" km={60000} />);
  expect(api.loadLegacyRevisionFinancials).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.edit_revision_total" }),
  );
  await screen.findByText("Historical note");
  fireEvent.change(screen.getByLabelText("carCare.revision_total_amount"), {
    target: { value: "1500,90" },
  });
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  await waitFor(() =>
    expect(api.saveLegacyRevisionTotal).toHaveBeenCalledWith(
      "owner",
      "car",
      60000,
      "1500,90",
      "v",
    ),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("keeps total save errors visible, refuses closing while saving and allows cancellation after failure", async () => {
  let fail;
  api.saveLegacyRevisionTotal.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  mount(<LegacyTotalEditor userId="owner" carId="car" km={60000} />);
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.edit_revision_total" }),
  );
  await screen.findByLabelText("carCare.revision_total_amount");
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  await waitFor(() =>
    expect(api.saveLegacyRevisionTotal).toHaveBeenCalledOnce(),
  );
  fireEvent.click(screen.getByRole("button", { name: "common.close" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  fail(new Error("carCare.conflict"));
  await screen.findByText("carCare.conflict");
  fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("supports empty financial notes and read errors with explicit retry", async () => {
  api.loadLegacyRevisionFinancials
    .mockRejectedValueOnce(new Error("carCare.error"))
    .mockRejectedValueOnce(new Error("carCare.error"))
    .mockResolvedValue({ amount: "0.00", version: "v", notes: [] });
  mount(<LegacyTotalEditor userId="owner" carId="car" km={60000} />);
  fireEvent.click(
    screen.getByRole("button", { name: "carCare.edit_revision_total" }),
  );
  await screen.findByRole("alert", {}, { timeout: 3000 });
  fireEvent.click(screen.getByRole("button", { name: "carCare.retry" }));
  await screen.findByLabelText("carCare.revision_total_amount");
  expect(screen.queryByText("carCare.total_notes")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "common.close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
