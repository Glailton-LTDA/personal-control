import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import {
  readQueueSnapshot,
  subscribeSyncStatus,
} from '../lib/offline/syncMonitor';
import { SyncEngine } from '../lib/offline/SyncEngine';
import { offlineIdentity } from '../lib/offline/owner';

export function useSyncCenter(owner) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState(false);
  const [busyOwner, setBusyOwner] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [revision, setRevision] = useState(0);
  const activeOwner = useRef(owner);
  activeOwner.current = owner;
  const sending = useRef(null);
  const engineRef = useRef(null);
  useEffect(() => {
    activeOwner.current = owner;
    return () => {
      activeOwner.current = null;
      engineRef.current?.destroy();
    };
  }, [owner]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    const unsubscribe = subscribeSyncStatus(() =>
      setRevision((value) => value + 1)
    );
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!owner) return undefined;
    let active = true;
    setError(false);
    const subscription = liveQuery(() => readQueueSnapshot(owner)).subscribe({
      next: (data) => {
        if (active) {
          setSnapshot({ ...data, owner });
          setError(false);
        }
      },
      error: () => {
        if (active) setError(true);
      },
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [owner, revision]);

  async function retry(ids) {
    if (
      !owner ||
      sending.current === owner ||
      !navigator.onLine ||
      activeOwner.current !== owner
    )
      return;
    try {
      if (
        (await offlineIdentity()) !== owner ||
        activeOwner.current !== owner ||
        sending.current === owner
      )
        return;
    } catch {
      if (activeOwner.current === owner) setError(true);
      return;
    }
    sending.current = owner;
    setBusyOwner(owner);
    const engine = new SyncEngine(owner, { providers: [], label: 'outbox' });
    engineRef.current = engine;
    try {
      await engine.sync({ pull: false, retryIds: ids.slice(0, 100) });
      if (activeOwner.current === owner) setRevision((value) => value + 1);
    } catch {
      if (activeOwner.current === owner) setError(true);
    } finally {
      engine.destroy();
      if (sending.current === owner) sending.current = null;
      if (activeOwner.current === owner) setBusyOwner(null);
    }
  }
  return {
    snapshot: owner && snapshot?.owner === owner ? snapshot : null,
    error,
    online,
    busy: busyOwner === owner && !!owner,
    retry,
    refresh: () => setRevision((value) => value + 1),
  };
}
