/**
 * Device-storage analytics for the IMP7 Projects browser. The browser's
 * `navigator.storage.estimate()` reports the origin's total IndexedDB/Cache
 * usage and quota (including downloaded models); the Projects detail view
 * labels it as app storage, not project storage, and renders it as a meter mirroring the
 * HistoryPanel memory meter. Everything is feature-detected and local — no
 * telemetry, nothing uploaded — and every function is node-testable with a
 * stubbed `navigator`.
 *
 * It also owns the persistence gate and the one sentence the Library surfaces
 * may say about themselves. `navigator.storage.persist()` is a local browser
 * call with no network hop; nothing here leaves the device.
 */

import { formatBytes } from '@/lib/document/documentStats';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

/**
 * True in the desktop app, where projects live in the app's local storage on this Mac rather than
 * in a web browser origin that may evict them. Tests the capability (a host offering any desktop
 * section), matching `savesGoStraightToDownloads`.
 */
function storesProjectsInDesktopApp(host: PlatformHost = getPlatformHost()): boolean {
  return Object.entries(host).some(([section, value]) => section !== 'window' && value !== null);
}

/** A feature-detected browser storage snapshot, or `null` when unsupported. */
export interface BrowserStorageEstimate {
  usageBytes: number;
  quotaBytes: number;
}

/**
 * Reads `navigator.storage.estimate()`, guarding every hop (no `navigator`, no
 * `storage`, no `estimate`, or a rejected/throwing call) and returning `null`
 * when the API is unavailable so callers can hide the meter rather than show a
 * misleading zero. Never throws. Non-finite/negative reported values are clamped
 * to zero.
 */
export async function estimateBrowserStorage(): Promise<BrowserStorageEstimate | null> {
  if (typeof navigator === 'undefined') {
    return null;
  }

  const storage = navigator.storage;
  if (!storage || typeof storage.estimate !== 'function') {
    return null;
  }

  try {
    const estimate = await storage.estimate();
    const usageBytes = clampBytes(estimate.usage);
    const quotaBytes = clampBytes(estimate.quota);
    return { usageBytes, quotaBytes };
  } catch {
    return null;
  }
}

/**
 * Whether this origin's storage is persistent (`navigator.storage.persisted()`),
 * or `null` when the API is unavailable — the same never-throwing, feature-
 * detected shape as {@link estimateBrowserStorage}. `false` means the browser may
 * evict the Library to reclaim space, which is what the surfaces must say.
 */
export async function browserStoragePersisted(): Promise<boolean | null> {
  if (typeof navigator === 'undefined') {
    return null;
  }

  const storage = navigator.storage;
  if (!storage || typeof storage.persisted !== 'function') {
    return null;
  }

  try {
    return await storage.persisted();
  } catch {
    return null;
  }
}

/**
 * Asks the browser to keep this origin's storage. MUST be called only from an
 * explicit user gesture: Firefox raises a permission prompt, and a prompt on hub
 * load would be worse than the sentence this fixes. Returns `false` (never
 * throws) when unsupported or refused.
 */
export async function requestBrowserStoragePersistence(): Promise<boolean> {
  if (typeof navigator === 'undefined') {
    return false;
  }

  const storage = navigator.storage;
  if (!storage || typeof storage.persist !== 'function') {
    return false;
  }

  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

/**
 * What the product may truthfully say about Library storage. "Durable" was a
 * guarantee the app never requested (H8-3); on the web these sentences reflect
 * the two states {@link browserStoragePersisted} can actually report, and the
 * honest register is "your browser can clear this", never "your work is at
 * risk". In the desktop app, projects are stored on this Mac, so every getter
 * checks the installed platform host per read.
 */
export const LIBRARY_STORAGE_COPY = Object.freeze({
  get bestEffort(): string {
    return storesProjectsInDesktopApp()
      ? 'Projects are named collections of your documents, stored on this Mac.'
      : 'Projects are named collections of your documents, saved in this browser on this device. Your browser can clear that storage if space runs low, so keep a file copy of anything you cannot lose.';
  },
  get persisted(): string {
    return storesProjectsInDesktopApp()
      ? 'Projects are named collections of your documents, stored on this Mac.'
      : 'Projects are named collections of your documents, saved in this browser on this device. This browser has agreed to keep that storage, so it will not be cleared to make space.';
  },
  /** Dock-tooltip fragment: appended after "N saved projects". No terminal period. */
  get dockFragment(): string {
    return storesProjectsInDesktopApp()
      ? ' — named collections of documents, stored on this Mac'
      : ' — named collections of documents, saved in this browser';
  },
  keepLabel: 'Keep on This Device',
  get keepDescription(): string {
    return storesProjectsInDesktopApp()
      ? 'Projects are stored on this Mac'
      : 'Ask this browser not to clear your projects when space runs low';
  },
  /** The hub's icon control names itself in its tooltip: label, then what it does. */
  get keepTooltip(): string {
    return storesProjectsInDesktopApp()
      ? 'Keep on This Device: projects are stored on this Mac'
      : 'Keep on This Device: ask this browser not to clear your projects when space runs low';
  },
  get keepGranted(): string {
    return storesProjectsInDesktopApp()
      ? 'Your projects are stored on this Mac.'
      : 'This browser will keep your projects.';
  },
  get keepRefused(): string {
    return storesProjectsInDesktopApp()
      ? 'Could not update storage persistence. Your projects are still stored on this Mac.'
      : 'This browser did not grant persistent storage. Your projects are still here, and the browser may still clear them if space runs low.';
  },
});

/** Display metadata for the device-storage meter, mirroring `HistoryMemoryUsageMeta`. */
export interface StorageMeterMeta {
  percent: number;
  percentLabel: string;
  usageLabel: string;
  quotaLabel: string;
  ariaLabel: string;
}

/**
 * Builds the labels + clamped percentage for the device-storage meter. Divides
 * usage by quota with a zero/invalid-quota guard (returns 0% rather than
 * dividing by zero), rounding and clamping to 0–100 like the history meter.
 */
export function storageMeterMeta(usageBytes: number, quotaBytes: number): StorageMeterMeta {
  const usage = clampBytes(usageBytes);
  const quota = clampBytes(quotaBytes);
  const percent = storageUsagePercent(usage, quota);
  const percentLabel = `${percent}%`;
  const usageLabel = formatBytes(usage);
  const quotaLabel = formatBytes(quota);

  const storageLabel = storesProjectsInDesktopApp() ? 'Saved on this Mac' : 'GIMPshop browser storage';

  return {
    percent,
    percentLabel,
    usageLabel,
    quotaLabel,
    ariaLabel: `${storageLabel}, ${usageLabel} of ${quotaLabel} (${percentLabel})`,
  };
}

function clampBytes(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function storageUsagePercent(usageBytes: number, quotaBytes: number): number {
  if (!Number.isFinite(usageBytes) || !Number.isFinite(quotaBytes) || quotaBytes <= 0) {
    return 0;
  }

  return Math.min(100, Math.max(0, Math.round((usageBytes / quotaBytes) * 100)));
}
