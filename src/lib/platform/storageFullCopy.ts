import { formatBytes } from '@/lib/document/documentStats';
import { isQuotaExceededError } from './errorLog';

export const OPEN_PROJECTS_FOR_STORAGE = 'Open Projects';

/** How every storage-full sentence starts; the import toast recognises a storage stop by it. */
export const STORAGE_FULL_LEAD = 'Storage is full';

export const STORAGE_FULL_OPERATION = {
  importPhoto: 'Adding this photo',
  saveThumbnail: 'Saving the thumbnail',
  savePhoto: 'Saving this photo',
  draft: 'Saving this draft',
  keep: 'Keeping this photo',
  undo: 'Saving Undo',
  geometryUndo: 'Preparing Undo',
  recovery: 'Crash recovery',
  exportFile: 'Exporting this file',
  exportArchive: 'Exporting this ZIP',
} as const;

export function storageFullMessage(
  operation: string, requiredBytes?: number, freeBytes?: number, destination: 'browser' | 'drive' = 'browser',
): string {
  const needs = requiredBytes !== undefined && Number.isFinite(requiredBytes) && requiredBytes > 0
    ? ` needs about ${formatBytes(requiredBytes)}` : ' needs more space';
  const free = freeBytes !== undefined ? ` (${formatBytes(freeBytes)} free)` : '';
  const route = destination === 'drive'
    ? 'Free space on the destination drive or choose another folder, then try again.'
    : 'Open Projects to review saved photos and versions you can remove, then try again.';
  return `${STORAGE_FULL_LEAD}. ${operation}${needs}${free}. ${route}`;
}

/** Carries the attempted write size across the repository boundary without exposing native error text. */
export class StorageFullError extends Error {
  override readonly name = 'QuotaExceededError';

  constructor(operation: string, readonly requiredBytes?: number, freeBytes?: number, destination?: 'browser' | 'drive') {
    super(storageFullMessage(operation, requiredBytes, freeBytes, destination));
  }
}

export function storageFullErrorFor(
  error: unknown, operation: string, requiredBytes?: number, destination?: 'browser' | 'drive',
): StorageFullError | null {
  return isQuotaExceededError(error)
    ? new StorageFullError(operation, error instanceof StorageFullError ? error.requiredBytes ?? requiredBytes : requiredBytes, undefined, destination)
    : null;
}
