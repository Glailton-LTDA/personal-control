import React, { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import AppModal from "../AppModal";
import ActionBar from "../ui/ActionBar";
import { CarError, CarField } from "./CarCareUI";
import { carQueryKey, refreshCarRevision } from "../../hooks/useCarMaintenance";
import {
  removeCarRevisionService,
  removeLegacyRevisionService,
  loadLegacyRevisionFinancials,
  saveLegacyRevisionTotal,
} from "../../lib/carData";

export function RevisionDeleteDialog({
  userId,
  carId,
  target,
  item,
  index,
  onClose,
  onSaved,
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const flight = useRef(false);
  return (
    <AppModal
      title={t("carCare.remove_revision_service")}
      closeLabel={t("common.close")}
      onClose={() => !busy && onClose()}
      className="car-care-modal"
    >
      <form
        className="car-care-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (flight.current) return;
          flight.current = true;
          setBusy(true);
          setError(null);
          try {
            if (target.source === "legacy")
              await removeLegacyRevisionService(userId, carId, target.km, item);
            else
              await removeCarRevisionService(
                userId,
                carId,
                target.record,
                index,
              );
            refreshCarRevision(client, userId, carId);
            onSaved();
          } catch (err) {
            setError(err);
            if (err.message === "carCare.conflict")
              refreshCarRevision(client, userId, carId);
          } finally {
            setBusy(false);
            flight.current = false;
          }
        }}
      >
        <p>
          {t("carCare.remove_revision_service_confirm", {
            name: item.description,
          })}
        </p>
        <p className="car-care-muted">
          {t("carCare.remove_revision_service_hint")}
        </p>
        <CarError error={error} />
        <ActionBar busy={busy}>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={onClose}
          >
            {t("common.cancel")}
          </button>
          <button className="btn-danger" disabled={busy}>
            {t(busy ? "common.saving" : "carCare.remove_revision_service")}
          </button>
        </ActionBar>
      </form>
    </AppModal>
  );
}

function TotalForm({ userId, carId, km, snapshot, onClose, onSaved, onBusy }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(snapshot.amount),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(null);
  const flight = useRef(false);
  return (
    <form
      className="car-care-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (flight.current) return;
        flight.current = true;
        setBusy(true);
        onBusy(true);
        setError(null);
        try {
          await saveLegacyRevisionTotal(
            userId,
            carId,
            km,
            amount,
            snapshot.version,
          );
          onSaved();
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
          flight.current = false;
          onBusy(false);
        }
      }}
    >
      <CarField label={t("carCare.revision_total_amount")}>
        <input
          required
          inputMode="decimal"
          maxLength={20}
          disabled={busy}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </CarField>
      {snapshot.notes?.length > 0 && (
        <section>
          <h3>{t("carCare.total_notes")}</h3>
          {snapshot.notes.map((note, i) => (
            <p className="car-care-note" key={i}>
              {note}
            </p>
          ))}
        </section>
      )}
      <CarError error={error} />
      <ActionBar busy={busy}>
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={onClose}
        >
          {t("common.cancel")}
        </button>
        <button className="btn-primary" disabled={busy}>
          {t(busy ? "common.saving" : "common.save")}
        </button>
      </ActionBar>
    </form>
  );
}
function TotalDialog({ userId, carId, km, onClose }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: [...carQueryKey(userId, carId), "revision-total", km],
    queryFn: ({ signal }) =>
      loadLegacyRevisionFinancials(userId, carId, km, signal),
    enabled: Boolean(userId && carId),
    gcTime: 0,
    staleTime: 0,
    retry: 1,
  });
  return (
    <AppModal
      title={t("carCare.edit_revision_total")}
      closeLabel={t("common.close")}
      onClose={() => !busy && onClose()}
      className="car-care-modal"
    >
      {q.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : q.isError ? (
        <>
          <CarError error={q.error} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => q.refetch()}
          >
            {t("carCare.retry")}
          </button>
        </>
      ) : (
        <TotalForm
          userId={userId}
          carId={carId}
          km={km}
          snapshot={q.data}
          onClose={onClose}
          onBusy={setBusy}
          onSaved={() => {
            onClose();
            refreshCarRevision(client, userId, carId);
          }}
        />
      )}
    </AppModal>
  );
}
export function LegacyTotalEditor({ userId, carId, km }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn-secondary"
        onClick={() => setOpen(true)}
      >
        {t("carCare.edit_revision_total")}
      </button>
      {open && (
        <TotalDialog
          userId={userId}
          carId={carId}
          km={km}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
