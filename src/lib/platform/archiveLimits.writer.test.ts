import { zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  ArchiveLimitError,
  assertArchiveReadable,
  assertPlannedArchiveReadable,
  DEFAULT_ARCHIVE_LIMITS,
  limitedUnzipSync,
  plannedEntries,
  type ArchiveLimits,
  type PlannedArchiveEntry,
} from './archiveLimits';

const MB = 1024 * 1024;
const refusal = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof ArchiveLimitError) return error.code;
    throw error;
  }
};
const planned = (entries: PlannedArchiveEntry[]) => refusal(() => assertPlannedArchiveReadable(entries, 'Test archive'));
const stored = (name: string, size: number): PlannedArchiveEntry => ({ name, size, stored: true });

/** Sizes only: nothing here allocates the half-gigabyte files it describes. */
describe('writer check at the real limits', () => {
  it('accepts one entry at the per-entry limit and refuses one byte more', () => {
    const { maxEntryExpandedBytes: limit } = DEFAULT_ARCHIVE_LIMITS;
    expect(planned([{ name: 'a', size: limit, stored: false }])).toBeNull();
    expect(planned([{ name: 'a', size: limit + 1, stored: false }])).toBe('entry-expanded-limit');
  });

  it('refuses stored layers that pass every unpacked limit but make the file larger than opening allows', () => {
    // Six 100 MB layers: no entry over 512 MB, 600 MB in total under 1 GB, but a 600 MB file.
    const layers = Array.from({ length: 6 }, (_, index) => stored(`layers/${index.toString()}.png`, 100 * MB));
    expect(planned(layers)).toBe('compressed-file-limit');
    expect(planned(layers.slice(0, 5))).toBeNull();
  });

  it('counts the ZIP headers of stored entries to the byte', () => {
    const overhead = 22 + 30 + 46 + 2 * 'a'.length;
    expect(planned([stored('a', DEFAULT_ARCHIVE_LIMITS.maxCompressedBytes - overhead)])).toBeNull();
    expect(planned([stored('a', DEFAULT_ARCHIVE_LIMITS.maxCompressedBytes - overhead + 1)])).toBe('compressed-file-limit');
  });

  it('refuses a total over 1 GB and more than 4,096 entries', () => {
    const half = DEFAULT_ARCHIVE_LIMITS.maxTotalExpandedBytes / 2;
    const compressed = (name: string, size: number) => ({ name, size, stored: false });
    expect(planned([compressed('a', half), compressed('b', half)])).toBeNull();
    expect(planned([compressed('a', half), compressed('b', half), compressed('c', 1)])).toBe('total-expanded-limit');
    const many = Array.from({ length: DEFAULT_ARCHIVE_LIMITS.maxEntries }, (_, index) => stored(index.toString(), 1));
    expect(planned(many)).toBeNull();
    expect(planned([...many, stored('one-more', 1)])).toBe('entry-count-limit');
  });
});

describe('writer check against the real reader', () => {
  it('never lets through an archive the reader refuses, and never refuses one it opens', () => {
    let seed = 7;
    const next = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % max;
    };
    const seen = { opened: 0, refused: 0 };
    for (let round = 0; round < 400; round += 1) {
      const files: Zippable = {};
      for (let index = 0; index <= next(6); index += 1) {
        const bytes = Uint8Array.from({ length: next(400) }, () => next(256));
        files[`entry-${index.toString()}`] = next(2) === 0 ? bytes : [bytes, { level: 0 }];
      }
      const limits: ArchiveLimits = {
        maxCompressedBytes: 300 + next(1_500),
        maxEntries: 2 + next(6),
        maxEntryExpandedBytes: 100 + next(400),
        maxTotalExpandedBytes: 200 + next(1_200),
      };
      const archive = zipSync(files, { level: 6 });
      const read = refusal(() => limitedUnzipSync(archive, 'Test archive', limits));
      const before = refusal(() => assertPlannedArchiveReadable(plannedEntries(files), 'Test archive', limits));
      const after = refusal(() => assertArchiveReadable(archive, 'Test archive', limits));
      expect(after === null).toBe(read === null);
      if (before !== null) expect(read).not.toBeNull();
      seen[read === null ? 'opened' : 'refused'] += 1;
    }
    expect(seen.opened).toBeGreaterThan(50);
    expect(seen.refused).toBeGreaterThan(50);
  });
});
