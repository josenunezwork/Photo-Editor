import { describe, expect, it } from 'vitest';
import { isQuotaExceededError } from './errorLog';
import {
  STORAGE_FULL_OPERATION,
  StorageFullError,
  storageFullErrorFor,
  storageFullMessage,
} from './storageFullCopy';

describe('storageFullMessage', () => {
  it('formats browser and drive destinations with positive required and free bytes', () => {
    expect(storageFullMessage(STORAGE_FULL_OPERATION.savePhoto, 4_096, 1_024)).toBe(
      'Storage is full. Saving this photo needs about 4.0 KB (1.0 KB free). Open Projects to review saved photos and versions you can remove, then try again.',
    );
    expect(storageFullMessage(STORAGE_FULL_OPERATION.exportFile, 5 * 1024 ** 2, 0, 'drive')).toBe(
      'Storage is full. Exporting this file needs about 5.0 MB (0 B free). Free space on the destination drive or choose another folder, then try again.',
    );
  });

  it('falls back to "needs more space" for zero, negative, non-finite, or omitted requiredBytes', () => {
    for (const requiredBytes of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(storageFullMessage(STORAGE_FULL_OPERATION.draft, requiredBytes)).toBe(
        'Storage is full. Saving this draft needs more space. Open Projects to review saved photos and versions you can remove, then try again.',
      );
    }
  });

  it('handles very large byte counts and operation names with odd characters', () => {
    const tenGb = 10 * 1024 ** 3;
    const message = storageFullMessage('Crash recovery for “Spring & Co. — #1”', tenGb, 2 * 1024 ** 3);
    expect(message).toContain('Crash recovery for “Spring & Co. — #1” needs about 10 GB (2.0 GB free).');
  });
});

describe('StorageFullError and storageFullErrorFor', () => {
  it('tags StorageFullError as QuotaExceededError and preserves positive requiredBytes across re-wrapping', () => {
    const inner = new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, 8_192);
    expect(inner.name).toBe('QuotaExceededError');
    expect(isQuotaExceededError(inner)).toBe(true);

    const wrapped = storageFullErrorFor(inner, STORAGE_FULL_OPERATION.keep, 1_024);
    expect(wrapped).toBeInstanceOf(StorageFullError);
    expect(wrapped?.requiredBytes).toBe(8_192);
    expect(wrapped?.message).toContain('Keeping this photo needs about 8.0 KB');
  });

  it('returns null for non-quota errors and wraps structural QuotaExceededError objects', () => {
    expect(storageFullErrorFor(new Error('disk offline'), STORAGE_FULL_OPERATION.savePhoto, 1_024)).toBeNull();
    expect(storageFullErrorFor(null, STORAGE_FULL_OPERATION.savePhoto, 1_024)).toBeNull();
    expect(storageFullErrorFor('QuotaExceededError', STORAGE_FULL_OPERATION.savePhoto, 1_024)).toBeNull();

    const domQuota = new DOMException('Quota exceeded', 'QuotaExceededError');
    const wrapped = storageFullErrorFor(domQuota, STORAGE_FULL_OPERATION.exportArchive, 2_048, 'drive');
    expect(wrapped).toBeInstanceOf(StorageFullError);
    expect(wrapped?.requiredBytes).toBe(2_048);
    expect(wrapped?.message).toContain('destination drive');
  });
});
