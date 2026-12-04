import type { prepareMethodComparison } from './ProjectMethodComparison';
import type { ProjectMethodResultRow } from './projectMethodFlow';

type Comparison = ReturnType<typeof prepareMethodComparison>;
type Key = Pick<ProjectMethodResultRow, 'ordinal' | 'documentRefId' | 'candidateDigest'>;

/** Review owns this cache for one job. Display pixels cannot authorize publication. */
export class ProjectMethodComparisonCache {
  private readonly entries = new Map<string, { comparison: Comparison; bytes: number }>();
  private bytes = 0;
  constructor(private readonly budget = 16 * 1024 * 1024) {}

  private key(row: Key): string | null {
    return row.candidateDigest ? JSON.stringify([row.ordinal, row.documentRefId, row.candidateDigest]) : null;
  }

  get(row: Key): Comparison | undefined {
    const key = this.key(row);
    if (!key) return;
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.comparison;
  }

  set(row: Key, comparison: Comparison): void {
    const key = this.key(row);
    if (!key) return;
    // Count backing buffers, including shared views, so a small crop cannot retain an unaccounted full raster.
    const buffers = new Set<ArrayBufferLike>();
    for (const pair of [comparison.whole, comparison.detail, comparison.logo]) {
      if (pair) for (const pixels of [pair.before, pair.after]) buffers.add(pixels.rgba.buffer);
    }
    const bytes = [...buffers].reduce((total, buffer) => total + buffer.byteLength, 0);
    const previous = this.entries.get(key);
    if (previous) { this.bytes -= previous.bytes; this.entries.delete(key); }
    if (bytes > this.budget) return;
    this.entries.set(key, { comparison, bytes });
    this.bytes += bytes;
    while (this.bytes > this.budget || this.entries.size > 64) {
      const oldest = this.entries.entries().next().value;
      if (!oldest) break;
      this.bytes -= oldest[1].bytes;
      this.entries.delete(oldest[0]);
    }
  }
}
