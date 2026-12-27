import { describe, expect, it } from 'vitest';

import { addBatchExportPreset, applyPresetToDraft, presetDiffersFromDraft } from '@/lib/library/batchExportPresets';
import { DEFAULT_BATCH_EXPORT_SETTINGS, normalizeBatchExportSettings } from '@/lib/library/batchExportSettings';
import { plannedBatchExportOutput, summarizeBatchExportOutput } from './batchExportDimensions';
import { batchExportOutputHelp } from './batchExportDimensionsCopy';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { catalogueExportSettings } from './catalogueQuickExport';
import { twoSizePresets } from './twoSizeExport';

describe('enlargeToSquare planning and settings', () => {
  const square2000 = { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: 'square' as const, customLongEdgePx: 2000 };
  const enlargeSquare2000 = { ...square2000, enlargeToSquare: true as const };

  it('enlarges smaller photos only for square exports when opted in, never for long edge or canvas', () => {
    expect(plannedBatchExportOutput(676, 676, square2000)).toEqual({
      width: 2000, height: 2000, padToSquare: 2000, outcome: 'padded',
    });
    expect(plannedBatchExportOutput(676, 676, enlargeSquare2000)).toEqual({
      width: 2000, height: 2000, padToSquare: 2000, resize: { mode: 'long-edge', value: 2000 }, outcome: 'enlarged',
    });
    expect(plannedBatchExportOutput(1536, 1024, enlargeSquare2000)).toEqual({
      width: 2000, height: 2000, padToSquare: 2000, resize: { mode: 'long-edge', value: 2000 }, outcome: 'enlarged-and-padded',
    });
    expect(plannedBatchExportOutput(2000, 2000, enlargeSquare2000)).toEqual({
      width: 2000, height: 2000, padToSquare: 2000, outcome: 'unchanged',
    });
    expect(plannedBatchExportOutput(3000, 2000, enlargeSquare2000)).toEqual({
      width: 2000, height: 2000, padToSquare: 2000, resize: { mode: 'long-edge', value: 2000 }, outcome: 'reduced-and-padded',
    });
    expect(plannedBatchExportOutput(676, 676, { ...enlargeSquare2000, longEdgePreset: '2048' })).toEqual({
      width: 676, height: 676, outcome: 'unchanged',
    });
    expect(plannedBatchExportOutput(676, 676, { ...enlargeSquare2000, canvas: { width: 2000, height: 2000 } })).toEqual({
      width: 2000, height: 2000, padToCanvas: { width: 2000, height: 2000 }, outcome: 'padded',
    });
  });

  it('summarizes smaller counts, largest factor, and truthful output help in both states', () => {
    const refs = [{ width: 676, height: 676 }, { width: 1536, height: 1024 }, { width: 2400, height: 2400 }];
    const off = summarizeBatchExportOutput(refs, square2000, { originalsUnknown: false });
    expect(off.smaller).toBe(2);
    expect(off.largestEnlargeFactor).toBeCloseTo(2000 / 676, 5);
    expect(off.enlargeToSquare).toBe(false);
    expect(batchExportOutputHelp(off, COPY.squareHelp)).toContain('never enlarged');

    const on = summarizeBatchExportOutput(refs, enlargeSquare2000, { originalsUnknown: false });
    expect(on.smaller).toBe(2);
    expect(on.outcomes).toMatchObject({ enlarged: 1, 'enlarged-and-padded': 1, reduced: 1 });
    expect(on.enlargeToSquare).toBe(true);
    const onHelp = batchExportOutputHelp(on, COPY.squareEnlargeHelp);
    expect(onHelp).toContain('2 enlarged');
    expect(onHelp).not.toContain('never enlarged');

    const unknown = summarizeBatchExportOutput(refs, enlargeSquare2000, { originalsUnknown: true });
    expect(unknown.smaller).toBe(0);
    expect(unknown.unknown).toBe(3);
    expect(batchExportOutputHelp(unknown, COPY.squareEnlargeHelp)).toContain('enlarges smaller photos');

    const withCanvas = summarizeBatchExportOutput(refs, { ...enlargeSquare2000, canvas: { width: 2000, height: 2000 } }, { originalsUnknown: false });
    expect(withCanvas.smaller).toBe(0);
    expect(withCanvas.enlargeToSquare).toBe(false);
  });

  it('normalizes enlargeToSquare strictly and carries it through presets, second size, and quick export', () => {
    expect(normalizeBatchExportSettings(enlargeSquare2000).enlargeToSquare).toBe(true);
    for (const invalid of [undefined, false, 'true', 1]) {
      expect('enlargeToSquare' in normalizeBatchExportSettings({ ...square2000, enlargeToSquare: invalid })).toBe(false);
    }
    expect('enlargeToSquare' in normalizeBatchExportSettings({ ...enlargeSquare2000, longEdgePreset: '2048' })).toBe(false);
    expect('enlargeToSquare' in normalizeBatchExportSettings({ ...enlargeSquare2000, canvas: { width: 2000, height: 2000 } })).toBe(false);
    const nonSquare = addBatchExportPreset([], 'Web 2048', { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048' });
    expect(nonSquare.ok).toBe(true);
    if (nonSquare.ok) {
      expect(presetDiffersFromDraft(nonSquare.preset, { ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset: '2048', enlargeToSquare: true })).toBe(false);
    }
    const added = addBatchExportPreset([], 'Shop Square', enlargeSquare2000);
    expect(added.ok).toBe(true);
    if (added.ok) {
      expect(added.preset.settings.enlargeToSquare).toBe(true);
      expect(applyPresetToDraft(square2000, added.preset).enlargeToSquare).toBe(true);
      expect(presetDiffersFromDraft(added.preset, square2000)).toBe(true);
      expect(presetDiffersFromDraft(added.preset, enlargeSquare2000)).toBe(false);
    }
    const twoSizes = twoSizePresets(enlargeSquare2000, 1000);
    expect(twoSizes.map(preset => preset.settings.enlargeToSquare)).toEqual([true, true]);
    expect(catalogueExportSettings(enlargeSquare2000).enlargeToSquare).toBe(true);
  });
});
