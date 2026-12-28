import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { loadFinanceRecentAmounts } from "../../lib/financeRecentAmounts";
import { formatMoney, toISODate } from "../../hooks/useMinhasFinancas";

export default function MFRecentAmounts({
  user,
  description,
  type,
  currency,
  onPick,
  disabled = false,
}) {
  const { t } = useTranslation();
  const before = toISODate(new Date());
  const query = useQuery({
    queryKey: [
      "mf-recent-amounts",
      user?.id,
      description,
      type,
      currency,
      before,
    ],
    queryFn: ({ signal }) =>
      loadFinanceRecentAmounts(
        user.id,
        { description, type, currency, before },
        signal,
      ),
    enabled: Boolean(
      user?.id &&
        description &&
        currency &&
        ["DESPESA", "RECEITA"].includes(type),
    ),
    staleTime: 600000,
    gcTime: 600000,
    retry: false,
  });
  if (query.isError)
    return (
      <small role="status">{t("minhasfinancas.recent_amounts_error")}</small>
    );
  if (query.isFetching && !query.data)
    return <small role="status">{t("common.loading")}</small>;
  if (!query.data?.length) return null;
  return (
    <div
      className="mf-recent-amounts"
      role="group"
      aria-label={t("minhasfinancas.recent_amounts")}
    >
      {query.data.map((row) => (
        <button
          type="button"
          className="btn-secondary"
          key={row.id}
          disabled={disabled}
          data-testid="mf-recent-amount"
          aria-label={t("minhasfinancas.use_recent_amount", {
            amount: formatMoney(row.amount, currency),
          })}
          onClick={() => onPick(String(row.amount).replace(".", ","))}
        >
          {formatMoney(row.amount, currency)}
        </button>
      ))}
    </div>
  );
}
