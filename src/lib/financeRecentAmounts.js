import { supabase } from "./supabase";
import { offlineIdentity } from "./offline/owner";

export async function loadFinanceRecentAmounts(
  userId,
  { description, type, currency, before },
  signal,
) {
  if (!userId || (await offlineIdentity()) !== userId)
    throw new Error("notifications.auth_required");
  if (
    !description ||
    description.length > 4096 ||
    !["DESPESA", "RECEITA"].includes(type) ||
    !/^[A-Z]{3}$/.test(currency || "") ||
    !/^\d{4}-\d{2}-\d{2}$/.test(before || "")
  )
    throw new Error("minhasfinancas.recent_amounts_error");
  const { data, error } = await supabase
    .rpc("mf_recent_amounts", {
      p_description: description,
      p_type: type,
      p_currency: currency,
      p_before: before,
    })
    .abortSignal(signal);
  if ((await offlineIdentity()) !== userId)
    throw new Error("notifications.auth_required");
  if (error || !Array.isArray(data) || data.length > 3)
    throw new Error("minhasfinancas.recent_amounts_error");
  return data.filter(
    (row) =>
      row.id &&
      /^\d+(?:\.\d{1,2})?$/.test(String(row.amount)) &&
      Number(row.amount) > 0,
  );
}
