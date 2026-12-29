import type { ResourceManagerSnapshot } from '@/engine/ResourceManager';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';

/** The open photos as they were at one moment, with their pixels: what the app goes on from when the graphics card is lost. */
export interface LostCardSession {
  capturedAt: number;
  signature: string;
  pagedSignature: string;
  snapshot: ResourceManagerSnapshot;
  /** The tabs the snapshot was captured under, so a stale checkpoint can still be resumed. */
  tabs: readonly DocumentTabSession[];
  activeTabId: string;
  savedSelections: unknown;
}

/** Holds that session, and keeps it from ever being older than the copy on the device. */
export function createLostCardSessionHolder() {
  /** The held session while a newer copy lands; back in its place if the copy is refused. */
  let setAside: LostCardSession | null = null;
  const holder = {
    current: null as LostCardSession | null,
    /** A session resumed from an older checkpoint would overwrite the copy, or clear it. Without one a reload brings the copy back. */
    beforeLanding(document: Document): void {
      const held = holder.current;
      if (!held || held.tabs.some((tab) => tab.session?.document === document)) return;
      setAside = held;
      holder.current = null;
    },
    /** Refused after all (the disk is full): the older session is still the best there is. Answers whether it was put back. */
    afterLanding(landed: boolean): boolean {
      const isPutBack = !landed && holder.current === null && setAside !== null;
      if (isPutBack) holder.current = setAside;
      setAside = null;
      return isPutBack;
    },
    /** Its pixels are about to be rewritten: it may not come back, not even after a refused copy. */
    drop(): void {
      holder.current = null;
      setAside = null;
    },
  };
  return holder;
}
