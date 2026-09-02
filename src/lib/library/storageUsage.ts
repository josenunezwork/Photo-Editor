/**
 * Device-storage analytics for the IMP7 Projects browser. The browser's
 * `navigator.storage.estimate()` reports the origin's total IndexedDB/Cache
 * usage and quota; the Projects detail view renders it as a meter mirroring the
 * HistoryPanel memory meter. Everything is feature-detected and local — no
 * telemetry, nothing uploaded — and every function is node-testable with a
 * stubbed `navigator`.
 */

import { formatBytes } from '@/lib/document/documentStats';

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

  return {
    percent,
    percentLabel,
    usageLabel,
    quotaLabel,
    ariaLabel: `Device storage usage: ${usageLabel} of ${quotaLabel} (${percentLabel})`,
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
