import React from "react";
import { ArrowLeftRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import MFSelect from "./MFSelect";

export default function MFTransferAccountFields({
  accounts,
  from,
  to,
  originalFrom,
  originalTo,
  lockedDestination,
  disabled,
  onFromChange,
  onToChange,
  onSwap,
}) {
  const { t } = useTranslation();
  const origin = accounts.find((row) => row.id === from);
  const currency = origin?.currency || "BRL";
  const origins = accounts.filter(
    (row) => row.account_type !== "CARTAO" || row.id === originalFrom,
  );
  const destinations = accounts.filter(
    (row) =>
      row.id !== from &&
      (row.currency || "BRL") === currency &&
      (row.account_type !== "CARTAO" ||
        (lockedDestination && row.id === originalTo)),
  );
  const options = (rows) =>
    rows.map((row) => ({
      value: row.id,
      label: row.name,
      meta: `(${row.currency || "BRL"})`,
      color: row.color,
    }));
  return (
    <div className="mf-transfer-accounts" style={{ marginBottom: "1rem" }}>
      <div className="input-group">
        <label>{t("minhasfinancas.transfer_from")}</label>
        <MFSelect
          testId="mf-tx-transfer-from"
          ariaLabel={t("minhasfinancas.transfer_from")}
          value={from}
          options={options(origins)}
          disabled={disabled}
          onChange={onFromChange}
        />
      </div>
      <button
        type="button"
        className="icon-btn mf-transfer-swap"
        data-testid="mf-tx-transfer-swap"
        aria-label={t("minhasfinancas.transfer_swap_accounts")}
        disabled={
          disabled ||
          lockedDestination ||
          !origin ||
          origin.account_type === "CARTAO" ||
          !destinations.some((row) => row.id === to)
        }
        onClick={onSwap}
      >
        <ArrowLeftRight size={20} aria-hidden="true" />
      </button>
      <div className="input-group">
        <label>{t("minhasfinancas.transfer_to")}</label>
        <MFSelect
          testId="mf-tx-transfer-to"
          ariaLabel={t("minhasfinancas.transfer_to")}
          value={to}
          options={options(destinations)}
          disabled={disabled || lockedDestination}
          onChange={onToChange}
        />
        {lockedDestination && (
          <small className="mf-transfer-edit-hint">
            {t("minhasfinancas.transfer_invoice_destination_locked")}
          </small>
        )}
      </div>
    </div>
  );
}
