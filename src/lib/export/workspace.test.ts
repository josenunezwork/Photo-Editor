import { describe, expect, it } from 'vitest';

import {
  EXPORT_WORKSPACE_PRESETS_STORAGE_KEY,
  addExportSizeTarget,
  buildExportDownloadTargets,
  clampExportScale,
  createExportWorkspacePreset,
  exportEstimateEligibility,
  exportScaleFromHeight,
  exportScaleFromWidth,
  exportScaleLabel,
  exportTargetDimensions,
  exportTargetValidationError,
  formatExportBytes,
  loadExportWorkspacePresets,
  nextFreeExportScale,
  parseExportWorkspacePresets,
  persistExportWorkspacePresets,
  removeExportSizeTarget,
  removeExportWorkspacePreset,
  suggestedExportSuffix,
  upsertExportWorkspacePreset,
  withExportSizeScale,
  type ExportWorkspacePreset,
} from './workspace';

function createStorageMock(getItem: (key: string) => string | null, setItem: (key: string, value: string) => void): Storage {
  return {
    clear: () => undefined,
    getItem,
    key: () => null,
    length: 0,
    removeItem: () => undefined,
    setItem,
  };
}

function withStorageMock(storage: Storage, run: () => void): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });

  try {
    run();
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'localStorage', previous);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
}

const socialPreset: ExportWorkspacePreset = {
  background: 'transparent',
  format: 'webp',
  name: 'Social set',
  previewBackdrop: 'black',
  quality: 0.82,
  sizes: [
    { scale: 1, suffix: '-1x' },
    { scale: 2, suffix: '-2x' },
  ],
};

describe('export workspace dimensions', () => {
  it('clamps custom scale and derives aspect-safe dimensions', () => {
    expect(clampExportScale(0)).toBe(1);
    expect(clampExportScale(99)).toBe(8);
    expect(exportTargetDimensions(1600, 1000, 0.5)).toEqual({ width: 800, height: 500 });
    expect(exportTargetDimensions(null, 1000, 1)).toEqual({ width: null, height: null });
  });

  it('derives a uniform export scale from either custom dimension', () => {
    expect(exportScaleFromWidth(1600, 1200)).toBe(0.75);
    expect(exportScaleFromHeight(1000, 250)).toBe(0.25);
    expect(exportScaleFromWidth(null, 1200)).toBe(1);
  });

  it('formats compact scale labels and deterministic suffixes', () => {
    expect(exportScaleLabel(0.3333)).toBe('33.33%');
    expect(exportScaleLabel(2)).toBe('200%');
    expect(suggestedExportSuffix(0.5)).toBe('-0.5x');
    expect(suggestedExportSuffix(2)).toBe('-2x');
  });

  it('rejects targets that exceed the safe RGBA allocation contract', () => {
    expect(exportTargetValidationError(1600, 1000, 2)).toBeNull();
    expect(exportTargetValidationError(16_384, 16_384, 8)).toContain('maximum supported size');
  });
});

describe('multi-size export queue', () => {
  it('adds unique targets and gives every multi-size file a suffix', () => {
    const queue = addExportSizeTarget([{ scale: 1, suffix: '' }], 2);

    expect(queue).toEqual([
      { scale: 1, suffix: '-1x' },
      { scale: 2, suffix: '-2x' },
    ]);
    expect(addExportSizeTarget(queue, 2)).toEqual(queue);
  });

  it('updates automatic suffixes while preserving custom suffixes', () => {
    expect(withExportSizeScale({ scale: 2, suffix: '-2x' }, 3, true)).toEqual({ scale: 3, suffix: '-3x' });
    expect(withExportSizeScale({ scale: 2, suffix: '-retina' }, 3, true)).toEqual({ scale: 3, suffix: '-retina' });
  });

  it('returns to the original no-suffix behavior when one target remains', () => {
    expect(removeExportSizeTarget([
      { scale: 1, suffix: '-1x' },
      { scale: 2, suffix: '-2x' },
    ], 1)).toEqual([{ scale: 1, suffix: '' }]);
  });

  it('proposes a free ladder scale so the queue can be filled past the four quick buttons', () => {
    // E4-3 — the four quick-scale buttons each disable themselves once their
    // scale is queued, so the counter promised eight slots and shipped four ways
    // to fill them.
    expect(nextFreeExportScale([])).toBe(0.25);
    expect(nextFreeExportScale([{ scale: 1, suffix: '' }])).toBe(0.25);

    const afterQuickScales = [0.5, 1, 2, 3].map((scale) => ({ scale, suffix: '' }));
    expect(nextFreeExportScale(afterQuickScales)).toBe(0.25);
    expect(nextFreeExportScale([{ scale: 0.25, suffix: '' }, ...afterQuickScales])).toBe(0.75);
  });

  it('never proposes a scale the queue would refuse as a duplicate', () => {
    // `addExportSizeTarget` drops a scale within 0.0001 of a queued one, so a
    // proposal inside that tolerance would silently do nothing.
    expect(nextFreeExportScale([{ scale: 0.250_05, suffix: '' }])).toBe(0.5);
    expect(nextFreeExportScale([{ scale: 0.2502, suffix: '' }])).toBe(0.25);

    const fullLadder = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map((scale) => ({ scale, suffix: '' }));
    expect(nextFreeExportScale(fullLadder)).toBe(0.125);
    expect(nextFreeExportScale([...fullLadder, { scale: 0.125, suffix: '' }])).toBe(0.0625);
  });

  it('builds sanitized names and exact target dimensions for each queued download', () => {
    expect(buildExportDownloadTargets('Hero: card.png', 'webp', [
      { scale: 1, suffix: '-desktop' },
      { scale: 0.5, suffix: '-mobile' },
    ], 1600, 1000)).toEqual([
      { fileName: 'Hero_ card-desktop.webp', width: 1600, height: 1000, scale: 1, suffix: '-desktop' },
      { fileName: 'Hero_ card-mobile.webp', width: 800, height: 500, scale: 0.5, suffix: '-mobile' },
    ]);
  });
});

describe('encoded byte measurement policy', () => {
  it('allows measured estimates for moderate source and target sizes', () => {
    expect(exportEstimateEligibility(2400, 1600, 2)).toEqual({
      eligible: true,
      reason: 'Measured from a full-resolution compositor snapshot using the selected encoder settings.',
    });
  });

  it('measures ordinary high-resolution photographs off the UI thread', () => {
    expect(exportEstimateEligibility(5000, 4000, 1)).toEqual({
      eligible: true,
      reason: 'Measured from a full-resolution compositor snapshot using the selected encoder settings.',
    });
  });

  it('formats measured bytes for compact UI readouts', () => {
    expect(formatExportBytes(900)).toBe('900 B');
    expect(formatExportBytes(4096)).toBe('4.0 KB');
    expect(formatExportBytes(2.5 * 1024 * 1024)).toBe('2.50 MB');
  });
});

describe('named export workspace presets', () => {
  it('normalizes a preset and forces JPEG transparency to a white matte', () => {
    expect(createExportWorkspacePreset('  Store card  ', {
      background: 'transparent',
      format: 'jpeg',
      previewBackdrop: 'transparent',
      quality: 4,
      sizes: [{ scale: 1, suffix: '' }],
    })).toEqual({
      background: 'white',
      format: 'jpeg',
      name: 'Store card',
      previewBackdrop: 'transparent',
      quality: 1,
      sizes: [{ scale: 1, suffix: '' }],
    });
  });

  it('persists BMP presets and forces transparency to a white matte', () => {
    const preset = createExportWorkspacePreset('Bitmap delivery', {
      background: 'transparent',
      format: 'bmp',
      previewBackdrop: 'transparent',
      quality: 0.92,
      sizes: [{ scale: 1, suffix: '' }],
    });

    expect(preset?.background).toBe('white');
    expect(parseExportWorkspacePresets(JSON.stringify([preset]))).toEqual([preset]);
  });

  it('persists transparent PDF presets without forcing an opaque matte', () => {
    const preset = createExportWorkspacePreset('Transparent proof', {
      background: 'transparent',
      format: 'pdf',
      previewBackdrop: 'white',
      quality: 0.92,
      sizes: [{ scale: 1, suffix: '' }],
    });

    expect(preset?.background).toBe('transparent');
    expect(parseExportWorkspacePresets(JSON.stringify([preset]))).toEqual([preset]);
  });

  it('upserts names case-insensitively and removes them by name', () => {
    const updated = upsertExportWorkspacePreset([
      { ...socialPreset, name: 'social set', quality: 0.5 },
    ], socialPreset);

    expect(updated).toEqual([socialPreset]);
    expect(removeExportWorkspacePreset(updated, ' SOCIAL SET ')).toEqual([]);
  });

  it('parses valid records while dropping malformed presets and sizes', () => {
    expect(parseExportWorkspacePresets(JSON.stringify([
      socialPreset,
      { name: '', format: 'gif' },
      { ...socialPreset, name: 'Safe', sizes: [{ scale: -1 }, { scale: 0.5, suffix: '-half' }] },
    ]))).toEqual([
      socialPreset,
      { ...socialPreset, name: 'Safe', sizes: [{ scale: 0.5, suffix: '-half' }] },
    ]);
    expect(parseExportWorkspacePresets('{broken')).toEqual([]);
  });

  it('loads and persists presets through the stable local-storage key', () => {
    const writes: Array<{ key: string; value: string }> = [];

    withStorageMock(createStorageMock(
      (key) => key === EXPORT_WORKSPACE_PRESETS_STORAGE_KEY ? JSON.stringify([socialPreset]) : null,
      (key, value) => writes.push({ key, value }),
    ), () => {
      expect(loadExportWorkspacePresets()).toEqual([socialPreset]);
      expect(persistExportWorkspacePresets([socialPreset])).toBe(true);
    });

    expect(writes).toEqual([{
      key: EXPORT_WORKSPACE_PRESETS_STORAGE_KEY,
      value: JSON.stringify([socialPreset]),
    }]);
  });

  it('reports storage failures without breaking the export workspace', () => {
    withStorageMock(createStorageMock(
      () => null,
      () => {
        throw new Error('quota');
      },
    ), () => {
      expect(persistExportWorkspacePresets([socialPreset])).toBe(false);
    });
  });
});
