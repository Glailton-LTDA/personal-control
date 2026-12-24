import { useEffect, useRef, useState } from "react";
import { useRecordDose, useUndoDose } from "./useTreatments";
import { doseCanToggle } from "../lib/treatmentPresentation";

export default function useDoseToggle(
  userId,
  medicationId,
  { readOnly = false, amount } = {},
) {
  const record = useRecordDose(userId),
    undo = useUndoDose(userId);
  const flight = useRef(false),
    commands = useRef(new Map()),
    alive = useRef(true),
    generation = useRef(0);
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    alive.current = true;
    generation.current++;
    flight.current = false;
    commands.current.clear();
    setPending(false);
    setError("");
    return () => {
      alive.current = false;
    };
  }, [userId, medicationId]);
  const busy = pending || record.isPending || undo.isPending;
  const toggle = async (slot) => {
    if (
      !userId ||
      !medicationId ||
      busy ||
      flight.current ||
      !doseCanToggle(slot, readOnly)
    )
      return;
    flight.current = true;
    setPending(true);
    setError("");
    const scope = generation.current;
    const key = JSON.stringify([
      userId,
      medicationId,
      slot.scheduled_at,
      slot.status,
      slot.record_version,
      slot.amount,
      slot.planned_amount,
      amount,
    ]);
    if (!commands.current.has(key))
      commands.current.set(key, {
        requestId: crypto.randomUUID(),
        takenAt: new Date(Date.now()).toISOString(),
      });
    const command = commands.current.get(key);
    try {
      if (slot.status === "skipped") {
        await undo.mutateAsync({
          medicationId,
          scheduledAt: slot.scheduled_at,
          expectedVersion: slot.record_version,
          requestId: command.requestId,
        });
      } else {
        await record.mutateAsync({
          medicationId,
          scheduledAt: slot.scheduled_at,
          status: slot.status === "taken" ? "skipped" : "taken",
          requestId: command.requestId,
          options: {
            expectedVersion: slot.record_version || 0,
            takenAt: slot.status === "taken" ? null : command.takenAt,
            amount: slot.amount || slot.planned_amount || amount,
          },
        });
      }
      commands.current.delete(key);
    } catch (err) {
      if (alive.current && generation.current === scope) setError(err.message);
    } finally {
      if (generation.current === scope) flight.current = false;
      if (alive.current && generation.current === scope) setPending(false);
    }
  };
  return { toggle, busy, error };
}
