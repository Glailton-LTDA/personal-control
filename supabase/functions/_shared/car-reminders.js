// The existing daily worker calls this; enrollment and consent stay global.
export function carReminderCopy(language) {
  const lang = String(language || "pt").split("-")[0];
  return (
    {
      en: {
        title: "Vehicle maintenance",
        body: "Maintenance is approaching or overdue. Open My Cars to check the date and mileage.",
      },
      es: {
        title: "Mantenimiento del vehículo",
        body: "Hay un mantenimiento próximo o vencido. Consulta su fecha y kilometraje en Mis Coches.",
      },
      pt: {
        title: "Manutenção do veículo",
        body: "Há uma manutenção próxima ou vencida. Consulte a data e a quilometragem em Meus Carros.",
      },
    }[lang] || carReminderCopy("pt")
  );
}
export async function sendCarReminders(db, today, { subscriptions, send }) {
  const claimed = await db.rpc("car_claim_reminders", {
    p_today: today,
    p_limit: 50,
  });
  if (claimed.error) throw new Error("car_reminder_claim_failed");
  let sent = 0;
  const devices = new Map();
  for (const row of claimed.data || []) {
    // The service may have been recorded or the plan disabled after the claim.
    const current = await db
      .from("car_plan_status")
      .select("id,next_date,next_km,current_km,enabled,reminders_enabled")
      .eq("id", row.plan_id)
      .eq("user_id", row.user_id)
      .maybeSingle();
    if (current.error) throw new Error("car_reminder_recheck_failed");
    const p = current.data;
    if (
      !p ||
      !p.enabled ||
      !p.reminders_enabled ||
      p.next_date !== row.next_date ||
      p.next_km !== row.next_km
    )
      continue;
    if (!devices.has(row.user_id))
      devices.set(row.user_id, await subscriptions(db, row.user_id));
    let delivered = false;
    for (const sub of devices.get(row.user_id)) {
      if (
        await send(db, sub, {
          type: "app-reminder",
          category: "cars",
          ...carReminderCopy(sub.language),
          url: `/cars/list?car=${encodeURIComponent(row.car_id)}`,
          tag: `car-${row.plan_id}-${row.cycle_key}`,
        })
      ) {
        delivered = true;
        sent++;
      }
    }
    if (delivered) {
      const r = await db
        .from("car_reminder_deliveries")
        .update({ delivered_at: new Date().toISOString(), claimed_until: null })
        .eq("plan_id", row.plan_id)
        .eq("cycle_key", row.cycle_key);
      if (r.error) throw new Error("car_reminder_complete_failed");
    }
  }
  return sent;
}

export async function cleanupCarDocuments(db) {
  const candidates = await db.rpc("car_document_cleanup_candidates", {
    p_limit: 50,
  });
  if (candidates.error) throw new Error("car_cleanup_candidates_failed");
  if (!candidates.data?.length) return;
  const removed = await db.storage
    .from("car-documents")
    .remove(candidates.data.map((row) => row.storage_path));
  if (removed.error) throw new Error("car_cleanup_failed");
  const ids = candidates.data.map((row) => row.document_id).filter(Boolean);
  if (ids.length) {
    const r = await db.from("car_documents").delete().in("id", ids);
    if (r.error) throw new Error("car_cleanup_metadata_failed");
  }
}
