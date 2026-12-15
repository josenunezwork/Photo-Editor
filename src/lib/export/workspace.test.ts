import { describe, expect, it } from 'vitest';

import {
  clampExportScale,
  createExportWorkspacePreset,
  exportEstimateEligibility,
  exportScaleFromHeight,
  exportScaleFromWidth,
  exportScaleLabel,
  exportTargetDimensions,
  exportTargetValidationError,
  formatExportBytes,
  nextFreeExportScale,
  suggestedExportSuffix,
  withExportSizeScale,
  MAX_EXPORT_SQUARE_EDGE,
} from './workspace';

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

  it('keeps distinct scales on distinct suggested suffixes', () => {
    expect(suggestedExportSuffix(0.2525)).not.toBe(suggestedExportSuffix(0.25));
    expect(suggestedExportSuffix(0.2525)).toBe('-0.2525x');
    expect(suggestedExportSuffix(0.25)).toBe('-0.25x');
    expect(suggestedExportSuffix(0.125)).toBe('-0.125x');
    expect(suggestedExportSuffix(1.5)).toBe('-1.5x');
    expect(suggestedExportSuffix(1)).toBe('-1x');
  });

  it('still recognises a row saved with the old two-decimal suggested suffix', () => {
    // Shape main stored before: scale 0.3333 with its 2-decimal suggestion.
    const legacyRow = { scale: 0.3333, suffix: '-0.33x' };
    expect(withExportSizeScale(legacyRow, 0.5, true)).toEqual({ scale: 0.5, suffix: '-0.5x' });
    // A custom suffix still survives.
    expect(withExportSizeScale({ scale: 0.3333, suffix: '-thumb' }, 0.5, true)).toEqual({ scale: 0.5, suffix: '-thumb' });
  });

  it('rejects targets that exceed the safe RGBA allocation contract', () => {
    expect(exportTargetValidationError(1600, 1000, 2)).toBeNull();
    expect(exportTargetValidationError(16_384, 16_384, 8)).toContain('maximum supported size');
  });
});

describe('multi-size export queue', () => {
  it('updates automatic suffixes while preserving custom suffixes', () => {
    expect(withExportSizeScale({ scale: 2, suffix: '-2x' }, 3, true)).toEqual({ scale: 3, suffix: '-3x' });
    expect(withExportSizeScale({ scale: 2, suffix: '-retina' }, 3, true)).toEqual({ scale: 3, suffix: '-retina' });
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
    // The queue drops a scale within 0.0001 of a queued one, so a proposal
    // inside that tolerance would silently do nothing.
    expect(nextFreeExportScale([{ scale: 0.250_05, suffix: '' }])).toBe(0.5);
    expect(nextFreeExportScale([{ scale: 0.2502, suffix: '' }])).toBe(0.25);

    const fullLadder = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map((scale) => ({ scale, suffix: '' }));
    expect(nextFreeExportScale(fullLadder)).toBe(0.125);
    expect(nextFreeExportScale([...fullLadder, { scale: 0.125, suffix: '' }])).toBe(0.0625);
  });
});

describe('encoded byte measurement policy', () => {
  it('allows measured estimates for moderate source and target sizes', () => {
    expect(exportEstimateEligibility(2400, 1600, 2)).toEqual({
      eligible: true,
      reason: 'Measured from the full-size image with these settings.',
    });
  });

  it('measures ordinary high-resolution photographs off the UI thread', () => {
    expect(exportEstimateEligibility(5000, 4000, 1)).toEqual({
      eligible: true,
      reason: 'Measured from the full-size image with these settings.',
    });
  });

  it('formats measured bytes for compact UI readouts', () => {
    expect(formatExportBytes(900)).toBe('900 B');
    expect(formatExportBytes(4096)).toBe('4.0 KB');
    expect(formatExportBytes(2.5 * 1024 * 1024)).toBe('2.50 MB');
  });

  it('picks the byte unit after rounding', () => {
    expect(formatExportBytes(1_048_200)).toBe('1.00 MB');
    expect(formatExportBytes(1023.7)).toBe('1.0 KB');
    expect(formatExportBytes(1023.4)).toBe('1023 B');
    expect(formatExportBytes(10 * 1024 - 10)).toBe('10 KB');
    expect(formatExportBytes(10 * 1024 * 1024 - 100)).toBe('10.0 MB');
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

  it('judges a square export by its square, not by the photo inside it', () => {
    expect(exportTargetValidationError(600, 200, 1, MAX_EXPORT_SQUARE_EDGE)).toBeNull();
    expect(exportTargetValidationError(600, 200, 1, MAX_EXPORT_SQUARE_EDGE + 1)).toContain('Maximum supported');
    expect(exportEstimateEligibility(600, 200, 1, 2000).eligible).toBe(true);
    expect(exportEstimateEligibility(600, 200, 1, 10_000).eligible).toBe(false);
  });
});
