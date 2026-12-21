import { formatBytes } from '@/lib/document/documentStats';
import { isQuotaExceededError } from './errorLog';

export const OPEN_PROJECTS_FOR_STORAGE = 'Open Projects';

/** How every storage-full sentence starts; the import toast recognises a storage stop by it. */
export const STORAGE_FULL_LEAD = 'Storage is full';

/**
 * What did not happen, as the clause after "Storage is full, so". Undo is a refusal, not a lost
 * step: a storage-full Undo leaves the kept photo as it is and can be tried again once there is room.
 */
export const STORAGE_FULL_OPERATION = {
  importPhoto: 'this photo was not added',
  saveThumbnail: 'the thumbnail was not saved',
  savePhoto: 'this photo was not saved',
  draft: 'this draft was not saved',
  keep: 'this photo was not kept',
  undo: 'Undo was not done',
  geometryUndo: 'this edit was not applied',
  recovery: 'crash recovery was not saved',
  exportFile: 'this file was not exported',
  exportArchive: 'this ZIP was not exported',
} as const;

export function storageFullMessage(
  operation: string, requiredBytes?: number, freeBytes?: number, destination: 'browser' | 'drive' = 'browser',
): string {
  const needs = requiredBytes !== undefined && Number.isFinite(requiredBytes) && requiredBytes > 0
    ? `about ${formatBytes(requiredBytes)} needed` : '';
  const free = freeBytes !== undefined ? `${formatBytes(freeBytes)} free` : '';
  const figure = needs || free ? ` (${[needs, free].filter(Boolean).join(', ')})` : '';
  const route = destination === 'drive'
    ? 'Free space on the destination drive or choose another folder, then try again'
    : 'Remove saved photos or versions you no longer need in Projects, then try again';
  return `${STORAGE_FULL_LEAD}, so ${operation}. Your photo is unchanged. ${route}${figure}.`;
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
