import React from "react";
import { it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Fields from "./MFTransferAccountFields";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key) => key }),
}));
vi.mock("./MFSelect", () => ({
  default: ({ testId, value, onChange, options, disabled, ariaLabel }) => (
    <select
      data-testid={testId}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" />
      {options.map((row) => (
        <option key={row.value} value={row.value}>
          {row.label}
        </option>
      ))}
    </select>
  ),
}));
const accounts = [
  { id: "a", name: "A", currency: "BRL" },
  { id: "b", name: "B", currency: "BRL" },
  { id: "usd", currency: "USD", name: "Dollar" },
  { id: "card", currency: "BRL", account_type: "CARTAO", name: "Card" },
];
it("limits the destination by currency, excludes the origin/cards and handles each action", () => {
  const onFromChange = vi.fn(),
    onToChange = vi.fn(),
    onSwap = vi.fn();
  render(
    <Fields
      accounts={accounts}
      from="a"
      to="b"
      onFromChange={onFromChange}
      onToChange={onToChange}
      onSwap={onSwap}
    />,
  );
  const dest = screen.getByTestId("mf-tx-transfer-to");
  expect([...dest.options].map((o) => o.value)).toEqual(["", "b"]);
  fireEvent.change(dest, { target: { value: "b" } });
  expect(onToChange).toHaveBeenCalledWith("b");
  fireEvent.change(screen.getByTestId("mf-tx-transfer-from"), {
    target: { value: "b" },
  });
  expect(onFromChange).toHaveBeenCalledWith("b");
  fireEvent.click(screen.getByTestId("mf-tx-transfer-swap"));
  expect(onSwap).toHaveBeenCalledOnce();
});
it("preserves and locks an invoice destination instead of converting its payment to an ordinary transfer", () => {
  render(
    <Fields
      accounts={accounts}
      from="a"
      to="card"
      originalTo="card"
      lockedDestination
    />,
  );
  expect(screen.getByTestId("mf-tx-transfer-to")).toHaveValue("card");
  expect(screen.getByTestId("mf-tx-transfer-to")).toBeDisabled();
  expect(screen.getByTestId("mf-tx-transfer-swap")).toBeDisabled();
  expect(
    screen.getByText("minhasfinancas.transfer_invoice_destination_locked"),
  ).toBeVisible();
});
it("disables controls while saving and disables swapping an invalid pair", () => {
  const view = render(
    <Fields accounts={accounts} from="a" to="usd" disabled />,
  );
  expect(screen.getByTestId("mf-tx-transfer-from")).toBeDisabled();
  expect(screen.getByTestId("mf-tx-transfer-to")).toBeDisabled();
  view.rerender(<Fields accounts={accounts} from="a" to="usd" />);
  expect(screen.getByTestId("mf-tx-transfer-swap")).toBeDisabled();
});
it("retains an original card origin and supports accounts with default currency", () => {
  const view = render(
    <Fields
      accounts={[...accounts, { id: "legacy", name: "Legacy" }]}
      from="legacy"
      to="b"
      originalFrom="card"
    />,
  );
  expect(
    screen
      .getByTestId("mf-tx-transfer-from")
      .querySelector("option[value=card]"),
  ).not.toBeNull();
  expect(
    screen.getByTestId("mf-tx-transfer-to").querySelector("option[value=b]"),
  ).not.toBeNull();
  view.rerender(
    <Fields accounts={accounts} from="card" to="b" originalFrom="card" />,
  );
  expect(screen.getByTestId("mf-tx-transfer-swap")).toBeDisabled();
  view.rerender(<Fields accounts={accounts} from="missing" to="b" />);
  expect(screen.getByTestId("mf-tx-transfer-swap")).toBeDisabled();
});
