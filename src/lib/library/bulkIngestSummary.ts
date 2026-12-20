/**
 * What a person reads after a bulk ingest: the aggregate toast, and the sentence that explains why
 * storage or a project limit ended the batch (see {@link ./bulkIngest}).
 */

import { hasRawImageExtension } from '@/lib/image/foreignImageFormat';
import { countNoun } from '@/lib/shell/copyFormat';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_OPERATION, StorageFullError, storageFullMessage } from '@/lib/platform/storageFullCopy';

import {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  LIBRARY_PROJECT_MISSING_ERROR,
} from './libraryDb';

/** Per-batch outcome: how many refs were added and which files were skipped. */
export interface IngestSummary {
  added: number;
  /** Files skipped because an identical unedited original file (same name, pixel size, and bytes) is already in the project. */
  alreadyInProject?: number;
  skipped: { name: string; reason: string }[];
  /** How many files the batch was asked to process, whether or not it reached them. */
  total: number;
  /** `true` when the batch ended early: the caller's signal, or storage running out. */
  stopped: boolean;
  /** Why storage ended the batch, in a sentence for the person; absent when it did not. */
  storageFull?: string;
}

/** The plain sentence for files skipped because the project already holds them. */
export function alreadyInProjectSentence(count: number): string {
  return `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} already in this project.`;
}

const PROJECT_REMOVED_SENTENCE = 'Stopped. This project was removed, so nothing more was added to it.';

/** Where the free-space figure comes from; the browser's own estimate when absent. */
export interface StorageEstimateSource {
  estimateStorage?: () => Promise<{ quota?: number; usage?: number } | undefined>;
}

/**
 * The sentence a person sees when an import ends because storage is full, or
 * `null` when `error` is an ordinary per-file failure. Include an estimate of
 * free space only when it agrees with the refused write.
 */
export async function storageFullSentence(error: unknown, deps: StorageEstimateSource, requiredBytes?: number): Promise<string | null> {
  const message = error instanceof Error ? error.message : '';
  const name = error && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
  if (name === LIBRARY_PROJECT_MISSING_ERROR) return PROJECT_REMOVED_SENTENCE;
  if (message === LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE) return 'Stopped. ' + message;
  if (message === LIBRARY_PROJECT_BYTES_MESSAGE) return 'Stopped. This project has no room for more photo details.';
  // The snapshot writer's sentence already says how much room is needed and free.
  if (name === 'ProjectSnapshotCapacityError' && message) return 'Stopped. ' + message;
  if (!isQuotaExceededError(error)) return null;
  const writeBytes = error instanceof StorageFullError ? error.requiredBytes ?? requiredBytes : requiredBytes;
  let left: number | undefined;
  try {
    const estimate = await (deps.estimateStorage ?? defaultStorageEstimate)();
    if (estimate && typeof estimate.quota === 'number' && typeof estimate.usage === 'number') {
      const free = Math.max(0, estimate.quota - estimate.usage);
      if (Number.isFinite(free) && writeBytes !== undefined && free < writeBytes) left = free;
    }
  } catch {
    // Without an estimate the sentence still says storage is full.
  }
  return 'Stopped. ' + storageFullMessage(STORAGE_FULL_OPERATION.importPhoto, writeBytes, left);
}

function defaultStorageEstimate(): Promise<{ quota?: number; usage?: number } | undefined> {
  return typeof navigator !== 'undefined' && navigator.storage?.estimate
    ? navigator.storage.estimate()
    : Promise.resolve(undefined);
}

/**
 * A stopped ingest leads with the number of photos it was able to add.
 */
export function ingestStoppedSummary(added: number, total: number, destination = ''): string {
  return 'Stopped. Added ' + added.toString() + ' of ' + total.toString() + destination + '.';
}

/**
 * Renders an {@link IngestSummary} into the single aggregate toast string every
 * ingest entry point shows — `Added N · Skipped M (reason1; reason2, …)`. It names
 * up to the first two DISTINCT skip reasons (in first-seen order) so the user gets
 * an actual diagnosis, not a bare count; a `, …` tail marks any further distinct
 * reasons. With nothing skipped it collapses to `Added N` (no empty parenthetical).
 * Pure — the DECISION was to make the enriched toast the diagnosis instead of a
 * new dialog/popover (bundle).
 *
 * A stopped batch leads with {@link ingestStoppedSummary} and keeps the skip
 * reasons. A drop can add its saved project name when no banner shows it.
 */
export function ingestSummaryToast(summary: IngestSummary, projectName?: string): string {
  const destination = projectName === undefined ? '' : ` to “${projectName}”`;
  const already = summary.alreadyInProject ?? 0;
  // A storage stop already leads with its reason; listing it again as a skip reason would say it twice.
  const skipped = summary.storageFull
    ? summary.skipped.filter((entry) => entry.reason !== summary.storageFull)
    : summary.skipped;

  if (summary.added === 0 && already > 0 && skipped.length === 0 && !summary.stopped && !summary.storageFull) {
    return alreadyInProjectSentence(already);
  }

  const added = summary.storageFull
    ? summary.storageFull + ' Added ' + summary.added.toString() + ' of ' + summary.total.toString() + destination + '.'
    : summary.stopped
      ? ingestStoppedSummary(summary.added, summary.total, destination)
      : 'Added ' + summary.added.toString() + destination;
  const withAlready = already > 0 ? `${added} · ${alreadyInProjectSentence(already)}` : added;

  if (skipped.length === 0) {
    return withAlready;
  }

  const base = withAlready + ' · Skipped ' + skipped.length.toString();

  const distinctReasons: string[] = [];
  for (const { reason } of skipped) {
    if (!distinctReasons.includes(reason)) {
      distinctReasons.push(reason);
    }
  }

  if (distinctReasons.length === 0) {
    return base;
  }

  const named = distinctReasons.slice(0, 2).join('; ');
  const tail = distinctReasons.length > 2 ? ', …' : '';
  return base + ' (' + named + tail + ')';
}

/** Plain, closed skip reasons shown in import toasts and Import Results rows. */
export const INGEST_SKIP_REASONS = {
  rawConvert: 'camera RAW — convert to JPEG, PNG or TIFF to import',
  unsupportedFileType: 'file type not supported (try JPEG, PNG, WebP, HEIC, TIFF or PSD)',
  heicOffline: 'HEIC photos need an internet connection the first time',
  photoshopOffline: 'Photoshop files need an internet connection the first time',
  unsupportedTiff: 'unsupported TIFF layout — save as standard TIFF, PNG or JPEG',
  notFound: 'file could not be found',
  permissionDenied: 'permission to read this file was denied',
  tooLargeToStore: 'photo is too large to store in a project — keep it linked or resize it first',
  exceedsImportLimit: 'file is above the 512 MB import limit',
  exceedsUnpackedLimit: 'file is too large to open once unpacked',
  damagedOrUnreadable: 'file may be empty or damaged',
} as const;

const PER_RECORD_SNAPSHOT_BUDGET_MESSAGE = 'Project document snapshot exceeds the per-record storage budget.';
const UNSUPPORTED_FOLDER_IMAGE_EXTENSIONS = ['.svg', '.xcf', '.ai', '.eps', '.jxl', '.jp2'] as const;

/**
 * Skip reason for a recognised camera RAW or unsupported image/design file inside a scanned folder,
 * or `null` for OS and non-image sidecars (`.DS_Store`, `Thumbs.db`, `.xmp`, `.txt`, `.csv`, `.json`)
 * so folder imports report skipped photos without spamming Import Results.
 */
export function skippedFolderImageReason(name: string): string | null {
  if (hasRawImageExtension(name)) return INGEST_SKIP_REASONS.rawConvert;
  const lower = name.toLowerCase();
  return UNSUPPORTED_FOLDER_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))
    ? INGEST_SKIP_REASONS.unsupportedFileType
    : null;
}

/**
 * A skipped file's reason, as the short phrase the toast and Import Results list.
 * Closed over known failure shapes so raw browser or parser exceptions never reach UI copy.
 */
export function classifyError(error: unknown): string {
  for (let at: unknown = error, depth = 0; at !== null && typeof at === 'object' && depth < 4; depth += 1) {
    const candidate = at as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
    const name = typeof candidate.name === 'string' ? candidate.name : '';
    const message = typeof candidate.message === 'string' ? candidate.message : '';

    if (name === 'HeicDecoderUnavailableError') {
      return INGEST_SKIP_REASONS.heicOffline;
    }
    if (name === 'PhotoshopSupportUnavailableError') {
      return INGEST_SKIP_REASONS.photoshopOffline;
    }
    if (name === 'TiffDecodeError' && candidate.code === 'unsupported') {
      return INGEST_SKIP_REASONS.unsupportedTiff;
    }
    if (name === 'ArchiveLimitError' || name === 'PhotoshopLimitError') {
      // Only the compressed or file-size ceiling is the 512 MB number; entry-count and decoded-memory limits are not.
      const isFileSize = candidate.code === 'compressed-file-limit' || candidate.code === 'file-size';
      return isFileSize ? INGEST_SKIP_REASONS.exceedsImportLimit : INGEST_SKIP_REASONS.exceedsUnpackedLimit;
    }
    if (name === 'FolderLinkedReadError') {
      if (candidate.code === 'too-large') return INGEST_SKIP_REASONS.exceedsImportLimit;
      if (candidate.code === 'not-found') return INGEST_SKIP_REASONS.notFound;
      if (candidate.code === 'denied' || candidate.code === 'gone') return INGEST_SKIP_REASONS.permissionDenied;
    }
    if (name === 'NotFoundError') {
      return INGEST_SKIP_REASONS.notFound;
    }
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return INGEST_SKIP_REASONS.permissionDenied;
    }
    if (message === PER_RECORD_SNAPSHOT_BUDGET_MESSAGE) {
      return INGEST_SKIP_REASONS.tooLargeToStore;
    }
    at = candidate.cause;
  }
  return INGEST_SKIP_REASONS.damagedOrUnreadable;
}
