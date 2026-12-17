import { describe, expect, it } from 'vitest';

import { formatBytes } from '@/lib/document/documentStats';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY } from './layerPhotographicMergeReviewCopy';

describe('LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY.memory', () => {
  it('formats small and large byte counts with documentStats formatBytes and spaced units', () => {
    const input = 350_000;
    const working = 1_200_000;
    const inputLimit = 1024 ** 3;
    const workingLimit = 2 * 1024 ** 3;

    const text = LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY.memory(input, working, inputLimit, workingLimit);

    expect(text).toBe(
      'Image memory: '
      + formatBytes(input)
      + ' (limit '
      + formatBytes(inputLimit)
      + '). Estimated working set: '
      + formatBytes(working)
      + ' (limit '
      + formatBytes(workingLimit)
      + ').',
    );
    expect(text).toContain('342 KB');
    expect(text).toContain('1.1 MB');
    expect(text).toContain('1.0 GB');
    expect(text).toContain('2.0 GB');
    expect(text).not.toMatch(/\b0MB\b/);
    expect(text).not.toMatch(/\d(?:B|KB|MB|GB)\b/);
  });

  it('formats zero and kilobyte documents without collapsing to 0MB', () => {
    const text = LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY.memory(0, 9_600, 512 * 1024 ** 2, 1024 ** 3);

    expect(text).toContain(formatBytes(0));
    expect(text).toContain(formatBytes(9_600));
    expect(text).toContain(formatBytes(512 * 1024 ** 2));
    expect(text).toContain(formatBytes(1024 ** 3));
    expect(text).toContain('0 B');
    expect(text).toContain('9.4 KB');
    expect(text).toContain('512 MB');
    expect(text).not.toMatch(/\b0MB\b/);
    expect(text).not.toMatch(/\d(?:B|KB|MB|GB)\b/);
  });
});
