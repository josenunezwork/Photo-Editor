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

import { APP_SHORT_NAME } from '@/lib/brand';
import { formatBytes } from '@/lib/document/documentStats';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { storageRoom } from '@/lib/platform/storageRoom';

export { browserStoragePersisted, requestBrowserStoragePersistence } from './storagePersistence';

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
 * to zero. `fresh` is for a figure a person reads; a check for room before a
 * write takes `storageRoom`'s kept answer.
 */
export async function estimateBrowserStorage(options?: { readonly fresh?: boolean }): Promise<BrowserStorageEstimate | null> {
  try {
    const estimate = await storageRoom(options);
    if (!estimate) return null;
    const usageBytes = clampBytes(estimate.usage);
    const quotaBytes = clampBytes(estimate.quota);
    return { usageBytes, quotaBytes };
  } catch {
    return null;
  }
}

/**
 * What the product may truthfully say about Library storage. "Durable" was a
 * guarantee the app never requested (H8-3); on the web these sentences reflect
 * the two states `browserStoragePersisted` can actually report, and the
 * honest register is "your browser can clear this", never "your work is at
 * risk". In the desktop app, projects are stored on this Mac, so every getter
 * checks the installed platform host per read.
 */
export const LIBRARY_STORAGE_COPY = Object.freeze({
  get bestEffort(): string {
    return storesProjectsInDesktopApp()
      ? 'Projects are stored on this Mac.'
      : 'Projects are saved in this browser, and the browser can clear them when space runs low. Keep a file copy of anything you cannot lose.';
  },
  get persisted(): string {
    return storesProjectsInDesktopApp()
      ? 'Projects are stored on this Mac.'
      : 'Projects are saved in this browser, which has agreed not to clear them to make space.';
  },
  /** Dock-tooltip fragment: appended after "N saved projects". No terminal period. */
  get dockFragment(): string {
    return storesProjectsInDesktopApp()
      ? ' — named collections of documents, stored on this Mac'
      : ' — named collections of documents, saved in this browser';
  },
  /** Preferences and the Projects storage popover say the same words. */
  used: 'Storage used',
  usedDescription: 'Projects, recovery copies and app files, not exported photos.',
  usage: (used: string, quota: string) => `${used} of ${quota}`,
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

  const storageLabel = storesProjectsInDesktopApp() ? 'Saved on this Mac' : `${APP_SHORT_NAME} browser storage`;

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
