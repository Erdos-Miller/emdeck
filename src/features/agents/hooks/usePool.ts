import { useEffect, useRef, useState } from 'react';
import { call, native, watchPool } from '../../../platform/desktop/api';
import { updateInventory } from '../services/pool';
import type { Inventory } from '../services/pool';

import type { ComputeProfile } from '../../../shared/contracts/remote';
export const usePool = ({ workspace, program, id: connection }: ComputeProfile) => {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const lastSnapshot = useRef<Inventory | null>(null);
  const [failure, setFailure] = useState('');
  const [revision, setRevision] = useState(0);
  const reconnect = () => {
    setFailure('');
    setRevision(n => n + 1);
  };
  useEffect(() => {
    if (!workspace) return;
    let disposed = false,
      attempt = 0;
    let current = lastSnapshot.current;
    let id = '';
    const close = (key: string) => void call('pool_disconnect', { id: key }).catch(() => {});
    const fail = (message: string, clear = false) => {
      if (disposed) return;
      disposed = true;
      close(id);
      if (clear) lastSnapshot.current = null;
      setInventory(previous =>
        clear || !previous ? null : { ...previous, complete: false, issue: message }
      );
      setFailure(message);
    };
    const start = () => {
      const key = crypto.randomUUID();
      let synced = false;
      id = key;
      if (!native) {
        fail('Connect from the desktop app.');
        return;
      }
      void watchPool(key, { workspace, program, connection }, event => {
        if (disposed || key !== id) return;
        if (event.type === 'closed') {
          fail(event.message);
          return;
        }
        try {
          // The client retries transient failures, even before the first snapshot.
          if (!synced && event.type === 'error' && !event.fatal) return;
          // Only a new snapshot may merge with records retained across a reconnect.
          const snapshot = event.type === 'snapshot';
          current = updateInventory(synced || snapshot ? current : null, event, workspace);
          synced = true;
          lastSnapshot.current = current;
          if (!snapshot && current.complete) attempt = 0;
          setInventory(current);
        } catch (e) {
          if (e instanceof Error && e.message === 'Pool stream interrupted.' && attempt++ < 2) {
            close(key);
            if (current) {
              current = { ...current, complete: false, issue: 'Refreshing Pool inventory' };
              setInventory(current);
            }
            start();
          } else fail(String(e), event.type === 'error' && event.fatal);
        }
      })
        .then(() => {
          if (disposed || key !== id) close(key);
        })
        .catch(e => {
          if (key === id) fail(String(e));
        });
    };
    start();
    return () => {
      if (!disposed) close(id);
      disposed = true;
    };
  }, [workspace, program, connection, revision]);
  return { inventory, failure, reconnect };
};
