import { describe, expect, it } from 'vitest';

import { projectMetadataBytes } from './libraryDb';
import {
  editsSinceAdded,
  formatMegapixels,
  formatProjectBytes,
  formatProjectRelativeTime,
  projectRollup,
} from './projectStats';
import type { LibraryDocumentRef, LibraryDocumentSource, LibraryProject } from './types';

function ref(overrides: Partial<LibraryDocumentRef> & { source: LibraryDocumentSource }): LibraryDocumentRef {
  return {
    id: `ref-${Math.random().toString(36).slice(2)}`,
    title: 'Doc',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1_000,
    ...overrides,
  };
}

function project(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'p1',
    name: 'Project',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

describe('projectRollup', () => {
  it('sums pixels/layers and partitions documents by source kind', () => {
    const p = project({
      lastOpenedAt: 5_000,
      openCount: 3,
      documents: [
        ref({ width: 200, height: 100, layerCount: 4, source: { kind: 'snapshot', tileDocumentId: 't1' } }),
        ref({ width: 300, height: 300, layerCount: 2, source: { kind: 'handle', handle: {} as FileSystemFileHandle } }),
        ref({ width: 50, height: 50, layerCount: 1, source: { kind: 'placeholder', reason: 'remote-handle' } }),
        ref({ width: 10, height: 10, layerCount: 1, source: { kind: 'placeholder', reason: 'remote-pending' } }),
      ],
    });

    const rollup = projectRollup(p);
    expect(rollup.documentCount).toBe(4);
    expect(rollup.totalPixels).toBe(200 * 100 + 300 * 300 + 50 * 50 + 10 * 10);
    expect(rollup.layerCount).toBe(8);
    expect(rollup.snapshotDocumentCount).toBe(1);
    expect(rollup.handleDocumentCount).toBe(1);
    expect(rollup.placeholderDocumentCount).toBe(2);
    expect(rollup.metadataBytes).toBe(projectMetadataBytes(p));
    expect(rollup.lastOpenedAt).toBe(5_000);
    expect(rollup.openCount).toBe(3);
  });

  it('reports zeroed counters and null lastOpenedAt for an empty project', () => {
    const rollup = projectRollup(project());
    expect(rollup.documentCount).toBe(0);
    expect(rollup.totalPixels).toBe(0);
    expect(rollup.layerCount).toBe(0);
    expect(rollup.snapshotDocumentCount).toBe(0);
    expect(rollup.handleDocumentCount).toBe(0);
    expect(rollup.placeholderDocumentCount).toBe(0);
    expect(rollup.lastOpenedAt).toBeNull();
    expect(rollup.openCount).toBe(0);
  });

  it('clamps non-finite / negative dimensions and layer counts to zero', () => {
    const p = project({
      documents: [
        ref({ width: Number.NaN, height: 100, layerCount: -5, source: { kind: 'snapshot', tileDocumentId: 't1' } }),
        ref({ width: -10, height: 100, layerCount: Number.POSITIVE_INFINITY, source: { kind: 'snapshot', tileDocumentId: 't2' } }),
      ],
    });

    const rollup = projectRollup(p);
    expect(rollup.totalPixels).toBe(0);
    expect(rollup.layerCount).toBe(0);
    expect(rollup.snapshotDocumentCount).toBe(2);
  });

  it('treats a non-finite or non-positive openCount as zero', () => {
    expect(projectRollup(project({ openCount: 0 })).openCount).toBe(0);
    expect(projectRollup(project({ openCount: Number.NaN })).openCount).toBe(0);
    expect(projectRollup(project({ openCount: -2 })).openCount).toBe(0);
  });
});

describe('editsSinceAdded', () => {
  it('returns the revision delta when both revisions are known', () => {
    const r = ref({ revisionAtAdd: 4, source: { kind: 'snapshot', tileDocumentId: 't1' } });
    expect(editsSinceAdded(r, 11)).toBe(7);
    expect(editsSinceAdded(r, 4)).toBe(0);
  });

  it('returns null when revisionAtAdd is missing', () => {
    const r = ref({ source: { kind: 'snapshot', tileDocumentId: 't1' } });
    expect(editsSinceAdded(r, 11)).toBeNull();
  });

  it('returns null when the current revision is missing or non-finite', () => {
    const r = ref({ revisionAtAdd: 4, source: { kind: 'snapshot', tileDocumentId: 't1' } });
    expect(editsSinceAdded(r)).toBeNull();
    expect(editsSinceAdded(r, Number.NaN)).toBeNull();
  });

  it('returns null for a decreasing revision (cannot happen for a live doc)', () => {
    const r = ref({ revisionAtAdd: 10, source: { kind: 'snapshot', tileDocumentId: 't1' } });
    expect(editsSinceAdded(r, 3)).toBeNull();
  });
});

describe('formatMegapixels', () => {
  it('formats small counts with one decimal and large counts as integers', () => {
    expect(formatMegapixels(0)).toBe('0 MP');
    expect(formatMegapixels(1_500_000)).toBe('1.5 MP');
    expect(formatMegapixels(12_000_000)).toBe('12 MP');
    expect(formatMegapixels(9_960_000)).toBe('10 MP');
    expect(formatMegapixels(30_000)).toBe('0 MP');
    expect(formatMegapixels(12_340_000)).toBe('12 MP');
  });

  it('does not double-round megapixel counts in [N.45, N.50) for N >= 10', () => {
    expect(formatMegapixels(10_460_000)).toBe('10 MP');
    expect(formatMegapixels(10_500_000)).toBe('11 MP');
    expect(formatMegapixels(12_480_000)).toBe('12 MP');
    expect(formatMegapixels(24_450_000)).toBe('24 MP');
    expect(formatMegapixels(24_500_000)).toBe('25 MP');
  });

  it('clamps non-finite / negative input to zero', () => {
    expect(formatMegapixels(Number.NaN)).toBe('0 MP');
    expect(formatMegapixels(-5)).toBe('0 MP');
  });
});

describe('formatProjectBytes', () => {
  it('delegates to the shared byte formatter', () => {
    expect(formatProjectBytes(0)).toBe('0 B');
    expect(formatProjectBytes(2048)).toBe('2.0 KB');
    expect(formatProjectBytes(20 * 1024)).toBe('20 KB');
    expect(formatProjectBytes(Number.NaN)).toBe('0 B');
  });
});

describe('formatProjectRelativeTime', () => {
  it('delegates to the shared relative-time formatter', () => {
    const now = 1_000_000_000;
    expect(formatProjectRelativeTime(now, now)).toBe('Just now');
    expect(formatProjectRelativeTime(now - 5 * 60_000, now)).toBe('5 minutes ago');
    expect(formatProjectRelativeTime(now - 3 * 3_600_000, now)).toBe('3 hours ago');
    expect(formatProjectRelativeTime(Number.NaN, now)).toBe('—');
  });
});
