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
      'Storage is full, so this photo was not saved. Your photo is unchanged. Remove saved photos or versions you no longer need in Projects, then try again (about 4.0 KB needed, 1.0 KB free).',
    );
    expect(storageFullMessage(STORAGE_FULL_OPERATION.exportFile, 5 * 1024 ** 2, 0, 'drive')).toBe(
      'Storage is full, so this file was not exported. Your photo is unchanged. Free space on the destination drive or choose another folder, then try again (about 5.0 MB needed, 0 B free).',
    );
  });

  it('leaves the figure out for zero, negative, non-finite, or omitted requiredBytes', () => {
    for (const requiredBytes of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(storageFullMessage(STORAGE_FULL_OPERATION.draft, requiredBytes)).toBe(
        'Storage is full, so this draft was not saved. Your photo is unchanged. Remove saved photos or versions you no longer need in Projects, then try again.',
      );
    }
  });

  it('handles very large byte counts and operation names with odd characters', () => {
    const tenGb = 10 * 1024 ** 3;
    const message = storageFullMessage('crash recovery was not saved for “Spring & Co. — #1”', tenGb, 2 * 1024 ** 3);
    expect(message).toContain('so crash recovery was not saved for “Spring & Co. — #1”. Your photo is unchanged.');
    expect(message).toMatch(/then try again \(about 10 GB needed, 2\.0 GB free\)\.$/u);
  });

  it('says what was not done, that the photo is unchanged, and where to free space, for every operation', () => {
    expect(storageFullMessage(STORAGE_FULL_OPERATION.keep)).toBe(
      'Storage is full, so this photo was not kept. Your photo is unchanged. Remove saved photos or versions you no longer need in Projects, then try again.',
    );
    expect(storageFullMessage(STORAGE_FULL_OPERATION.importPhoto, undefined, 3 * 1024 ** 2)).toBe(
      'Storage is full, so this photo was not added. Your photo is unchanged. Remove saved photos or versions you no longer need in Projects, then try again (3.0 MB free).',
    );
    for (const operation of Object.values(STORAGE_FULL_OPERATION)) {
      const message = storageFullMessage(operation, 1_024);
      expect(message).toMatch(/^Storage is full, so [^.]+\. Your photo is unchanged\. /u);
      expect(message).not.toContain('Open Projects');
    }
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
    expect(wrapped?.message).toContain('so this photo was not kept.');
    expect(wrapped?.message).toContain('(about 8.0 KB needed)');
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
