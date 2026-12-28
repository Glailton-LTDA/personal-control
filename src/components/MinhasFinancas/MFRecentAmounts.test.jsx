import React from "react";
import { it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MFRecentAmounts from "./MFRecentAmounts";
import { loadFinanceRecentAmounts } from "../../lib/financeRecentAmounts";
vi.mock("../../lib/financeRecentAmounts", () => ({
  loadFinanceRecentAmounts: vi.fn(),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key) => key }),
}));
const props = {
  user: { id: "owner" },
  description: "Água",
  type: "DESPESA",
  currency: "BRL",
  onPick: vi.fn(),
};
let client;
function mount(overrides = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MFRecentAmounts {...props} {...overrides} />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  loadFinanceRecentAmounts.mockResolvedValue([
    { id: "a", amount: "32.10" },
    { id: "b", amount: "30.00" },
    { id: "c", amount: "28.25" },
  ]);
});
it.each([0, 1, 2, 3])("shows exactly %i values", async (count) => {
  loadFinanceRecentAmounts.mockResolvedValue(
    Array.from({ length: count }, (_, i) => ({
      id: String(i),
      amount: "30.00",
    })),
  );
  mount();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(screen.queryAllByTestId("mf-recent-amount")).toHaveLength(count);
  expect(screen.queryByRole("group")).toBe(
    count ? screen.getByRole("group") : null,
  );
});
it("only fills the amount when a badge is clicked and reuses its cached query", async () => {
  const view = mount();
  const badges = await screen.findAllByTestId("mf-recent-amount");
  expect(props.onPick).not.toHaveBeenCalled();
  fireEvent.click(badges[2]);
  expect(props.onPick).toHaveBeenCalledWith("28,25");
  view.rerender(
    <QueryClientProvider client={client}>
      <MFRecentAmounts {...props} />
    </QueryClientProvider>,
  );
  expect(loadFinanceRecentAmounts).toHaveBeenCalledOnce();
});
it.each([
  { user: null },
  { description: "" },
  { type: "TRANSFERENCIA" },
  { currency: "" },
])(
  "does not query until an authenticated description is selected",
  async (patch) => {
    mount(patch);
    expect(loadFinanceRecentAmounts).not.toHaveBeenCalled();
    expect(screen.queryByRole("group")).toBeNull();
  },
);
it("shows loading and a safe failure while keeping manual entry available", async () => {
  let reject;
  loadFinanceRecentAmounts.mockReturnValue(
    new Promise((_, r) => {
      reject = r;
    }),
  );
  mount();
  expect(screen.getByRole("status")).toHaveTextContent("common.loading");
  reject(new Error("private SQL"));
  await screen.findByText("minhasfinancas.recent_amounts_error");
  expect(screen.queryByText("private SQL")).toBeNull();
});
it("disables badge actions while saving", async () => {
  mount({ disabled: true });
  for (const badge of await screen.findAllByTestId("mf-recent-amount"))
    expect(badge).toBeDisabled();
});
it("switching owner or currency never shows previous amounts", async () => {
  const view = mount();
  await screen.findAllByTestId("mf-recent-amount");
  loadFinanceRecentAmounts.mockResolvedValue([]);
  view.rerender(
    <QueryClientProvider client={client}>
      <MFRecentAmounts {...props} user={{ id: "other" }} currency="USD" />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("group")).toBeNull();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(loadFinanceRecentAmounts).toHaveBeenLastCalledWith(
    "other",
    expect.objectContaining({ currency: "USD" }),
    expect.anything(),
  );
});
