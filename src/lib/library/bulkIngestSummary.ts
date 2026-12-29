/**
 * What a person reads after a bulk ingest: the aggregate toast, and the sentence that explains why
 * storage or a project limit ended the batch (see {@link ./bulkIngest}).
 */

import { hasRawImageExtension } from '@/lib/image/foreignImageFormat';
import { isSvgFile } from '@/lib/image/imageFileSupport';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { isModulePreloadError, isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_LEAD, STORAGE_FULL_OPERATION, StorageFullError, storageFullMessage } from '@/lib/platform/storageFullCopy';

import {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  LIBRARY_PROJECT_MISSING_ERROR,
} from './libraryDb';
import { PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE } from './libraryRecordGuards';

/** Per-batch outcome: how many refs were added and which files were skipped. */
export interface IngestSummary {
  added: number;
  /** Files skipped because an identical unedited original file (same name, pixel size, and bytes) is already in the project. */
  alreadyInProject?: number;
  /** Photos this batch added that were taken out of the project again before it ended; `added` leaves them out. */
  removedSince?: number;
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
  return `Stopped after adding ${countText(added)} of ${countNoun(total, 'photo')}${destination}.`;
}

/** The Import Results button's label (projectImportResultCopy.ts `review`); a test keeps the two equal. */
export const IMPORT_RESULTS_REVIEW_LABEL = 'View Import Results…';

/** The storage-full stop is told in the toast's own three sentences, not the per-file storage sentence. */
const STORAGE_STOP_PREFIX = 'Stopped. ' + STORAGE_FULL_LEAD;

/**
 * Renders an {@link IngestSummary} into the single aggregate toast every ingest entry point shows:
 * at most three sentences, what happened, that skipped files are unchanged, and where to look. It
 * never lists skip reasons or the already-in-project count; those live in Import Results rows.
 *
 * A stopped batch leads with {@link ingestStoppedSummary}. A drop can add its saved project name
 * when no banner shows it. Pass `reviewable` only where an Import Results report was published:
 * without one there is no View Import Results… to point to, so a single shared reason is said instead.
 */
export function ingestSummaryToast(summary: IngestSummary, projectName?: string, reviewable = false): string {
  const destination = projectName === undefined ? '' : ` to “${projectName}”`;
  const already = summary.alreadyInProject ?? 0;
  // A storage stop already leads with its reason; counting it again as a skip would say it twice.
  const skipped = summary.storageFull
    ? summary.skipped.filter((entry) => entry.reason !== summary.storageFull)
    : summary.skipped;

  if (summary.added === 0 && already > 0 && skipped.length === 0 && !summary.stopped && !summary.storageFull) {
    return alreadyInProjectSentence(already);
  }

  const counted = `${countText(summary.added)} of ${countNoun(summary.total, 'photo')}`;
  if (summary.storageFull?.startsWith(STORAGE_STOP_PREFIX)) {
    return `Storage is full, so the import stopped after ${counted}. The other files are unchanged. `
      + 'Remove saved photos or versions you no longer need, then add them again.';
  }
  if (summary.storageFull) return `${summary.storageFull} Added ${counted}${destination}.`;

  const added = summary.stopped
    ? ingestStoppedSummary(summary.added, summary.total, destination)
    : summary.added === summary.total
      ? `Added ${countNoun(summary.added, 'photo')}${destination}.`
      : `Added ${counted}${destination}.`;
  if (skipped.length === 0) return added;
  const files = `${countNoun(skipped.length, 'file')} ${skipped.length === 1 ? 'was skipped and is' : 'were skipped and are'} unchanged.`;
  if (reviewable) return `${added} ${files} Choose ${IMPORT_RESULTS_REVIEW_LABEL} to see why.`;
  const reason = skipped[0]!.reason;
  if (!skipped.every((entry) => entry.reason === reason)) return `${added} ${files}`;
  return `${added} ${files} Reason: ${reason}.`;
}

/** Plain, closed skip reasons shown in import toasts and Import Results rows. */
export const INGEST_SKIP_REASONS = {
  rawConvert: 'camera RAW — convert to JPEG, PNG or TIFF to import',
  unsupportedFileType: 'file type not supported (try JPEG, PNG, WebP, HEIC, TIFF or PSD)',
  drawing: 'SVG drawing, not a photo — open it by itself with File > Open',
  rawOffline: 'camera RAW photos need an internet connection the first time',
  heicOffline: 'HEIC photos need an internet connection the first time',
  photoshopOffline: 'Photoshop files need an internet connection the first time',
  kindOffline: 'this kind of file needs an internet connection the first time',
  unsupportedTiff: 'unsupported TIFF layout — save as standard TIFF, PNG or JPEG',
  notFound: 'file could not be found',
  permissionDenied: 'permission to read this file was denied',
  tooLargeToStore: 'photo is too large to store in a project — keep it linked or resize it first',
  exceedsImportLimit: 'file is above the 512 MB import limit',
  exceedsUnpackedLimit: 'file is too large to open once unpacked',
  emptyFile: 'file is empty (0 bytes)',
  notAnImage: 'file holds no image this app can read',
  damagedOrUnreadable: 'file may be damaged — copy or download it again',
} as const;

const UNSUPPORTED_FOLDER_IMAGE_EXTENSIONS = ['.xcf', '.ai', '.eps', '.jxl', '.jp2'] as const;

/**
 * Skip reason for a recognised camera RAW or unsupported image/design file inside a scanned folder,
 * or `null` for OS and non-image sidecars (`.DS_Store`, `Thumbs.db`, `.xmp`, `.txt`, `.csv`, `.json`)
 * so folder imports report skipped photos without spamming Import Results.
 */
export function skippedFolderImageReason(name: string): string | null {
  if (hasRawImageExtension(name)) return INGEST_SKIP_REASONS.rawConvert;
  if (isSvgFile({ name, type: '' })) return INGEST_SKIP_REASONS.drawing;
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

    if (name === 'RawDecoderUnavailableError') return INGEST_SKIP_REASONS.rawOffline;
    if (name === 'RawImageDecodeError') {
      if (candidate.code === 'unsupported') return INGEST_SKIP_REASONS.rawConvert;
      if (candidate.code === 'too-large') return INGEST_SKIP_REASONS.exceedsUnpackedLimit;
    }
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
    // The TIFF and OpenRaster readers are stored in the background, so before that they can be out of reach offline.
    if (isModulePreloadError(at)) return INGEST_SKIP_REASONS.kindOffline;
    if (message === PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE) {
      return INGEST_SKIP_REASONS.tooLargeToStore;
    }
    at = candidate.cause;
  }
  return INGEST_SKIP_REASONS.damagedOrUnreadable;
}
