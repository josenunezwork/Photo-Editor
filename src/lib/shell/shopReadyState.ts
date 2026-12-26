import { useSyncExternalStore } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import type { CutoutDoubt, CutoutMend } from '@/tools/paint/cutoutMend';

/**
 * Where Make Shop-Ready's menu row, the canvas it works on and its card meet. The card and all it works with load on
 * first use; this file is small because the menu and the canvas load it at start-up.
 */
export interface ShopReadyCutout {
  readonly source: Document;
  readonly selection: Selection | null;
  readonly doubt: CutoutDoubt | null;
}

export interface ShopReadyMend {
  readonly found: Selection | null;
  readonly doubt: CutoutDoubt | null;
  /** The mending so far, so a second look goes on from it. */
  readonly mend: CutoutMend | null;
  readonly history: string;
  readonly action: string;
  readonly accept: (selection: Selection, mend: CutoutMend | null) => void;
  readonly back: () => void;
}

export interface ShopReadyFindOptions {
  readonly signal?: AbortSignal;
  /** Suppress the shared canvas busy bar when the caller already shows its own progress UI. */
  readonly quiet?: boolean;
}

/** What the canvas lends the command. */
export interface ShopReadyPort {
  readonly editIsActive: () => boolean;
  /** Finds the product on this device. Null when that was stopped or could not run, which has then been said. */
  readonly find: (options?: ShopReadyFindOptions) => Promise<ShopReadyCutout | null>;
  readonly markDirty: () => void;
  readonly mend: (request: ShopReadyMend) => Promise<void>;
  readonly notify: ShowNotification;
  readonly renderer: () => Compositor | null;
}

let port: ShopReadyPort | null = null;
let requests = 0;
let open = false;
const listeners = new Set<() => void>();
const changed = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function registerShopReadyPort(next: ShopReadyPort): () => void {
  port = next;
  return () => { if (port === next) port = null; };
}
export const shopReadyPort = (): ShopReadyPort | null => port;

export function requestShopReady(): void {
  requests += 1;
  changed();
}
/** How often it was asked for: 0 until the first time, so its card need not load. */
export const useShopReadyRequests = (): number => useSyncExternalStore(subscribe, () => requests);

export function publishShopReadyOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  changed();
}
/** Whether its card is on the photo. The next steps wait meanwhile: they would act on the photo under it. */
export const useShopReadyOpen = (): boolean => useSyncExternalStore(subscribe, () => open);
