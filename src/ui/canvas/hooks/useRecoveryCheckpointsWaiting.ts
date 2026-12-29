import { useEffect, useState } from 'react';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailBudget';
import {
  isTiledRecoverySession,
  onRecoveryInventoryChange,
  readRecoveryInventory,
  recoveryCheckpointWitnessFromOffer,
  type RecoveryCheckpointWitness,
  type RecoveryProjectLink,
  type StoredSession,
} from '@/lib/platform/lazySessionRecovery';

/** Re-reads after mount for a reload, whose previous page can still hold a checkpoint's owner lock. */
export const RECOVERY_REREAD_DELAYS_MS = [1000, 4000] as const;

/** One stored copy of unsaved work whose tab is not open: what a list needs, without its pixels. */
export interface RecoveryCopy {
  readonly key: string;
  readonly name: string;
  readonly savedAt: number;
  readonly link?: RecoveryProjectLink;
  /** The unsaved work as it looked, when there was room to keep a picture. */
  readonly picture?: string;
  /** Exact offered checkpoint identity for reviewed deletion; absent on legacy records. */
  readonly witness?: RecoveryCheckpointWitness;
}

export interface WaitingRecovery {
  readonly waiting: boolean;
  readonly copies: readonly RecoveryCopy[];
}

const NOTHING_WAITING: WaitingRecovery = { waiting: false, copies: [] };
const UNCONFIRMED: WaitingRecovery = { waiting: true, copies: [] };
const removedCopyListeners = new Set<(key: string) => void>();

/** Synchronously drops a just-cleared recovery copy from mounted lists while the async inventory reread finishes. */
export function noteRecoveryCopyRemoved(key: string): void {
  removedCopyListeners.forEach((listener) => listener(key));
}

const tabIdOf = (session: StoredSession) => session.tabId ?? 'current';

function recoveryCopy(session: StoredSession): RecoveryCopy {
  const tiled = isTiledRecoverySession(session) ? session : undefined;
  const witness = recoveryCheckpointWitnessFromOffer(session) ?? undefined;
  return { key: tabIdOf(session), name: session.name, savedAt: session.savedAt, link: session.projectLink,
    ...(isBoundedLocalLibraryThumbnail(tiled?.picture) ? { picture: tiled.picture } : {}),
    ...(witness ? { witness } : {}) };
}

function sameWaiting(a: WaitingRecovery, b: WaitingRecovery): boolean {
  return a.waiting === b.waiting && a.copies.length === b.copies.length
    && a.copies.every((copy, index) => copy.key === b.copies[index]!.key
      && copy.savedAt === b.copies[index]!.savedAt
      && copy.picture === b.copies[index]!.picture
      && copy.witness?.checkpointId === b.copies[index]!.witness?.checkpointId);
}

/**
 * Whether Review Recovery Checkpoints has something to offer (the hub button, File menu and
 * Command Search): a stored checkpoint for a tab that is not open, or an inventory that could not be confirmed (a failed read is shown,
 * never hidden). No IndexedDB means no checkpoints. Rereads when the open tabs change, when this
 * window saves or deletes a checkpoint, when the window regains focus or visibility (another
 * window may have closed), and at `RECOVERY_REREAD_DELAYS_MS`; the latest read decides. The copies themselves come with it.
 */
export function useWaitingRecovery(enabled: boolean, tabs: readonly DocumentTabSummary[]): WaitingRecovery {
  const [waiting, setWaiting] = useState(NOTHING_WAITING);
  const tabKey = tabs.map((tab) => tab.id).join('\n');

  useEffect(() => {
    if (!enabled) return;
    // Only the latest read may set the state; the cleanup's -1 retires a read still in flight.
    let latest = 0;
    const open = new Set(tabKey.split('\n'));
    const read = (): void => {
      const request = ++latest;
      readRecoveryInventory().then(
        (result): WaitingRecovery => {
          if (result.status !== 'read') return result.status === 'unconfirmed' ? UNCONFIRMED : NOTHING_WAITING;
          const copies = result.sessions.filter((session) => !open.has(tabIdOf(session))).map(recoveryCopy);
          return { waiting: copies.length > 0, copies };
        },
        () => UNCONFIRMED,
      ).then((value) => { if (request === latest) setWaiting((current) => sameWaiting(current, value) ? current : value); });
    };
    read();
    const timers = RECOVERY_REREAD_DELAYS_MS.map((delay) => setTimeout(read, delay));
    const stopListening = onRecoveryInventoryChange(read);
    const onRemoved = (key: string): void => {
      setWaiting((current) => {
        if (!current.copies.some((copy) => copy.key === key)) return current;
        const copies = current.copies.filter((copy) => copy.key !== key);
        return { waiting: copies.length > 0, copies };
      });
    };
    removedCopyListeners.add(onRemoved);
    addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      latest = -1;
      timers.forEach(clearTimeout);
      stopListening();
      removedCopyListeners.delete(onRemoved);
      removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [enabled, tabKey]);

  return enabled ? waiting : NOTHING_WAITING;
}

export function useRecoveryCheckpointsWaiting(enabled: boolean, tabs: readonly DocumentTabSummary[]): boolean {
  return useWaitingRecovery(enabled, tabs).waiting;
}
