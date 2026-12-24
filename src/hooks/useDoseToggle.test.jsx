import { renderHook, act, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import useDoseToggle from "./useDoseToggle";

const mocks = vi.hoisted(() => ({
  record: vi.fn(),
  undo: vi.fn(),
  pending: false,
}));
vi.mock("./useTreatments", () => ({
  useRecordDose: () => ({
    mutateAsync: mocks.record,
    isPending: mocks.pending,
  }),
  useUndoDose: () => ({ mutateAsync: mocks.undo, isPending: false }),
}));
const slot = {
  status: "missed",
  scheduled_at: "2026-12-17T14:00:00Z",
  record_version: 2,
  planned_amount: "Historical snapshot",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.pending = false;
  mocks.record.mockResolvedValue({});
  mocks.undo.mockResolvedValue({});
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-17T20:00:00Z"));
});
it("records directly with the immutable scheduled time, version and historical dose snapshot", async () => {
  const { result } = renderHook(() =>
    useDoseToggle("owner", "med", { amount: "Current prescription" }),
  );
  await act(() => result.current.toggle(slot));
  expect(mocks.record).toHaveBeenCalledWith(
    expect.objectContaining({
      medicationId: "med",
      scheduledAt: slot.scheduled_at,
      requestId: expect.any(String),
      status: "taken",
      options: {
        expectedVersion: 2,
        amount: "Historical snapshot",
        takenAt: "2026-12-17T20:00:00.000Z",
      },
    }),
  );
  expect(result.current.busy).toBeFalsy();
});
it.each(["skipped"])(
  "undoes %s with one click and a versioned command",
  async (status) => {
    const { result } = renderHook(() => useDoseToggle("owner", "med"));
    await act(() => result.current.toggle({ ...slot, status }));
    expect(mocks.undo).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedVersion: 2,
        requestId: expect.any(String),
        medicationId: "med",
      }),
    );
    expect(mocks.record).not.toHaveBeenCalled();
  },
);
it("blocks double clicks before React has rendered the pending state", async () => {
  let done;
  mocks.record.mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  const { result } = renderHook(() => useDoseToggle("owner", "med"));
  let pending;
  act(() => {
    pending = result.current.toggle(slot);
    result.current.toggle(slot);
  });
  expect(result.current.busy).toBe(true);
  expect(mocks.record).toHaveBeenCalledOnce();
  await act(async () => {
    done({});
    await pending;
  });
  expect(result.current.busy).toBeFalsy();
});
it("reuses the exact command after a failed response and allocates a new one after acknowledgment", async () => {
  mocks.record.mockRejectedValueOnce(new Error("version_conflict"));
  const { result } = renderHook(() =>
    useDoseToggle("owner", "med", { amount: "1 tablet" }),
  );
  await act(() =>
    result.current.toggle({
      ...slot,
      planned_amount: null,
      record_version: null,
    }),
  );
  expect(result.current.error).toBe("version_conflict");
  await act(() =>
    result.current.toggle({
      ...slot,
      planned_amount: null,
      record_version: null,
    }),
  );
  expect(mocks.record.mock.calls[0][0]).toEqual(mocks.record.mock.calls[1][0]);
  expect(mocks.record.mock.calls[1][0].options).toMatchObject({
    amount: "1 tablet",
    expectedVersion: 0,
  });
  await act(() => result.current.toggle(slot));
  expect(mocks.record.mock.calls[2][0].requestId).not.toBe(
    mocks.record.mock.calls[1][0].requestId,
  );
});
it.each([
  [null, "med", {}],
  ["owner", null, {}],
  ["owner", "med", { readOnly: true }],
])(
  "does not write without a writable authenticated context: %j",
  async (owner, med, options) => {
    const { result } = renderHook(() => useDoseToggle(owner, med, options));
    await act(() => result.current.toggle(slot));
    expect(mocks.record).not.toHaveBeenCalled();
  },
);
it("suppresses pending actions and permits future planned doses after acknowledgment", async () => {
  mocks.pending = true;
  const rendered = renderHook(() => useDoseToggle("owner", "med"));
  await act(() => rendered.result.current.toggle(slot));
  mocks.pending = false;
  rendered.rerender();
  await act(() =>
    rendered.result.current.toggle({
      ...slot,
      scheduled_at: "2026-12-17T22:00:00Z",
    }),
  );
  expect(mocks.record).toHaveBeenCalledOnce();
  expect(mocks.record.mock.calls[0][0]).toMatchObject({ scheduledAt: "2026-12-17T22:00:00Z", status: "taken", options: { takenAt: "2026-12-17T20:00:00.000Z" } });
});
it("does not show an old owner response after switching accounts", async () => {
  let reject;
  mocks.record.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const rendered = renderHook(({ owner }) => useDoseToggle(owner, "med"), {
    initialProps: { owner: "first" },
  });
  let pending;
  act(() => {
    pending = rendered.result.current.toggle(slot);
  });
  rendered.rerender({ owner: "second" });
  await act(async () => {
    reject(new Error("old_error"));
    await pending;
  });
  expect(rendered.result.current.error).toBe("");
  await act(() => rendered.result.current.toggle(slot));
  await waitFor(() => expect(mocks.record).toHaveBeenCalledTimes(2));
});
it("settles an in-flight failure safely after unmounting", async () => {
  let reject;
  mocks.record.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const { result, unmount } = renderHook(() => useDoseToggle("owner", "med"));
  let pending;
  act(() => {
    pending = result.current.toggle(slot);
  });
  unmount();
  await act(async () => {
    reject(new Error("offline"));
    await pending;
  });
  expect(mocks.record).toHaveBeenCalledOnce();
});

it("changes taken to explicitly skipped with one write, retaining its amount and version", async () => {
 const {result}=renderHook(()=>useDoseToggle("owner","med"));
 await act(()=>result.current.toggle({...slot,status:"taken",amount:"2 tablets",record_version:8}));
 expect(mocks.undo).not.toHaveBeenCalled();
 expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({status:"skipped",options:{expectedVersion:8,takenAt:null,amount:"2 tablets"}}));
});
it("keeps the failed skipped command and request ID stable across retries", async () => {
 mocks.record.mockRejectedValueOnce(new Error("offline"));
 const {result}=renderHook(()=>useDoseToggle("owner","med"));
 const taken={...slot,status:"taken"};
 await act(()=>result.current.toggle(taken));
 expect(result.current.error).toBe("offline");
 await act(()=>result.current.toggle(taken));
 expect(mocks.record.mock.calls[0][0]).toEqual(mocks.record.mock.calls[1][0]);
 expect(mocks.record.mock.calls[1][0].status).toBe("skipped");
});
