import { autosaveUnprotectedTabsSnapshot } from '@/lib/platform/autosaveStatus';

export interface RecoveryStorageRetry {
  request: () => void;
  cancel: () => void;
}

/**
 * Autosave otherwise waits for the next edit, so deleting copies to make room would leave the refused work unsaved.
 * One request makes one write (it covers every open document). Call it for a confirmed deletion only: a listener on
 * recovery inventory changes would loop, because a refused write is itself such a change.
 */
export function createRecoveryStorageRetry({ deferMs, write }: {
  /** How long to wait for a stroke, pan or busy editor; 0 means now. */
  deferMs: () => number;
  write: () => unknown;
}): RecoveryStorageRetry {
  let timer = null as ReturnType<typeof setTimeout> | null;
  const cancel = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const run = (): void => {
    timer = null;
    // An edit may have saved the work while this waited.
    if (!autosaveUnprotectedTabsSnapshot().some((entry) => entry.code === 'quota')) return;
    const wait = deferMs();
    if (wait > 0) timer = setTimeout(run, wait);
    else void write();
  };
  return { cancel, request: () => { cancel(); timer = setTimeout(run, 0); } };
}
