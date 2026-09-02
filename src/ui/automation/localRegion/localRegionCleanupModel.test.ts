import { describe, expect, it } from 'vitest';
import {
  addLocalRegionCleanupRegion,
  createLastApprovedLocalRegionDraft,
  createDefaultLocalRegionCleanupRegion,
  localRegionCleanupCoveragePercent,
  localRegionCleanupPercentFromBasisPoints,
  localRegionCleanupPercentTextToBasisPoints,
  localRegionCleanupLoadFailureMessage,
  localRegionCleanupPngFilename,
  localRegionTreatmentPreviewBlocker,
  LOCAL_REGION_TREATMENT_COORDINATES_UNCOMMITTED,
  LOCAL_REGION_LOAD_PERMISSION_DENIED,
  LOCAL_REGION_LOAD_SOURCE_UNAVAILABLE,
  LOCAL_REGION_LOAD_UNKNOWN,
  LOCAL_REGION_TREATMENT_SELECTION_REQUIRED,
  localRegionTreatmentPngFilename,
  nextLocalRegionCleanupTarget,
  parseLocalRegionCleanupRect,
  parseLocalRegionCleanupRegions,
  prepareLocalRegionCleanupMask,
  rasterizeLocalRegionCleanupMask,
  removeLocalRegionCleanupRegion,
  reuseLastApprovedLocalRegionDraft,
  summarizeLocalRegionCleanupTargets,
  updateLocalRegionCleanupRegion,
} from './localRegionCleanupModel';

const rect = (id: string, leftBp: number, topBp: number, rightBp: number, bottomBp: number) => ({ id, leftBp, topBp, rightBp, bottomBp });

describe('localRegionCleanupModel', () => {
  it('keeps the missing-treatment precondition fixed and non-provider-authored', () => {
    expect(LOCAL_REGION_TREATMENT_SELECTION_REQUIRED).toBe('Choose a local treatment before previewing.');
  });

  it('maps closed local-source load codes to fixed path-free recovery copy', () => {
    expect(localRegionCleanupLoadFailureMessage('permission-denied')).toBe(LOCAL_REGION_LOAD_PERMISSION_DENIED);
    expect(localRegionCleanupLoadFailureMessage('source-unavailable')).toBe(LOCAL_REGION_LOAD_SOURCE_UNAVAILABLE);
    expect(localRegionCleanupLoadFailureMessage('unknown')).toBe(LOCAL_REGION_LOAD_UNKNOWN);
    expect(LOCAL_REGION_LOAD_PERMISSION_DENIED).toBe('Local read permission was denied. Retry Load Source Locally or Skip this photo.');
    expect(LOCAL_REGION_LOAD_SOURCE_UNAVAILABLE).toBe('This Source is unavailable. Relink or re-add it, then retry Load Source Locally or Skip this photo.');
    expect(`${LOCAL_REGION_LOAD_PERMISSION_DENIED} ${LOCAL_REGION_LOAD_SOURCE_UNAVAILABLE} ${LOCAL_REGION_LOAD_UNKNOWN}`).not.toMatch(/\//);
  });

  it('returns one fixed preview blocker in safety order', () => {
    expect(localRegionTreatmentPreviewBlocker({ busy: true, coveragePercent: 80, hasActions: false, hasUncommittedCoordinateDraft: true, regionCount: 0, treatment: null })).toBe('Wait for the current local operation to finish before previewing.');
    expect(localRegionTreatmentPreviewBlocker({ busy: false, coveragePercent: 0, hasActions: false, hasUncommittedCoordinateDraft: true, regionCount: 0, treatment: null })).toBe('Local treatment is unavailable until the editor is ready.');
    expect(localRegionTreatmentPreviewBlocker({ busy: false, coveragePercent: 0, hasActions: true, hasUncommittedCoordinateDraft: true, regionCount: 1, treatment: 'opaque-cover' })).toBe(LOCAL_REGION_TREATMENT_COORDINATES_UNCOMMITTED);
    expect(LOCAL_REGION_TREATMENT_COORDINATES_UNCOMMITTED).toBe('Commit or correct every coordinate field before previewing.');
    expect(localRegionTreatmentPreviewBlocker({ busy: false, coveragePercent: 0, hasActions: true, hasUncommittedCoordinateDraft: false, regionCount: 0, treatment: null })).toBe('Choose a local treatment before previewing.');
    expect(localRegionTreatmentPreviewBlocker({ busy: false, coveragePercent: 0, hasActions: true, hasUncommittedCoordinateDraft: false, regionCount: 0, treatment: 'opaque-cover' })).toBe('Mark at least one local region before previewing.');
    expect(localRegionTreatmentPreviewBlocker({ busy: false, coveragePercent: 50.1, hasActions: true, hasUncommittedCoordinateDraft: false, regionCount: 1, treatment: 'opaque-cover' })).toContain('Reduce coverage below 50%');
    expect(localRegionTreatmentPreviewBlocker({ busy: false, coveragePercent: 50, hasActions: true, hasUncommittedCoordinateDraft: false, regionCount: 1, treatment: 'content-aware-fill' })).toBeNull();
  });

  it('creates a stable centered default and immutable add/update/remove region helpers', () => {
    const initial = [createDefaultLocalRegionCleanupRegion()];
    const added = addLocalRegionCleanupRegion(initial, { leftBp: 0, topBp: 0, rightBp: 1000, bottomBp: 1000 });
    expect(added.map((region) => region.id)).toEqual(['region-1', 'region-2']);
    const updated = updateLocalRegionCleanupRegion(added, 'region-2', { leftBp: 0, topBp: 0, rightBp: 500, bottomBp: 500 });
    expect(updated[1]).toMatchObject({ id: 'region-2', rightBp: 500 });
    expect(removeLocalRegionCleanupRegion(updated, 'region-1')).toEqual([updated[1]]);
    expect(initial).toHaveLength(1);
  });

  it('captures only frozen geometry/display metadata and reuses it with fresh IDs and current raster limits', () => {
    const sourceRegions = [rect('private-source-id', 1000, 2000, 3000, 4000)];
    const draft = createLastApprovedLocalRegionDraft({ regions: sourceRegions, sourceHeight: 60, sourceTitle: 'Prior local title', sourceWidth: 120, treatment: 'opaque-cover' });
    sourceRegions[0]!.leftBp = 0;
    expect(draft).toEqual({ regions: [{ id: 'private-source-id', leftBp: 1000, topBp: 2000, rightBp: 3000, bottomBp: 4000 }], sourceHeight: 60, sourceTitle: 'Prior local title', sourceWidth: 120, treatment: 'opaque-cover' });
    expect(Object.isFrozen(draft)).toBe(true);
    expect(Object.isFrozen(draft.regions)).toBe(true);
    expect(Object.isFrozen(draft.regions[0]!)).toBe(true);
    const reused = reuseLastApprovedLocalRegionDraft(draft, 240, 90);
    expect(reused).toEqual([{ id: 'region-1', leftBp: 1000, topBp: 2000, rightBp: 3000, bottomBp: 4000 }]);
    expect(Object.isFrozen(reused)).toBe(true);
    expect(Object.isFrozen(reused[0]!)).toBe(true);
    expect(() => reuseLastApprovedLocalRegionDraft(draft, 9_000, 1)).toThrow('width');
  });

  it('fails closed when reuse rounding expands reviewed geometry beyond the raster coverage limit', () => {
    const halfWidthDraft = createLastApprovedLocalRegionDraft({
      regions: [rect('reviewed-half', 0, 0, 5000, 10_000)],
      sourceHeight: 10,
      sourceTitle: 'Prior local title',
      sourceWidth: 10,
      treatment: 'opaque-cover',
    });
    expect(() => reuseLastApprovedLocalRegionDraft(halfWidthDraft, 1, 1)).toThrow('full frame');
    expect(() => reuseLastApprovedLocalRegionDraft(halfWidthDraft, 3, 3)).toThrow('coverage');

    const thirdWidthDraft = createLastApprovedLocalRegionDraft({
      regions: [rect('reviewed-third', 0, 0, 3333, 10_000)],
      sourceHeight: 10,
      sourceTitle: 'Prior local title',
      sourceWidth: 10,
      treatment: 'opaque-cover',
    });
    expect(reuseLastApprovedLocalRegionDraft(thirdWidthDraft, 3, 3)).toEqual([
      { id: 'region-1', leftBp: 0, topBp: 0, rightBp: 3333, bottomBp: 10_000 },
    ]);
  });

  it('fails closed on hostile, over-coverage, and non-ordinary remembered drafts', () => {
    let accessed = false;
    const hostile = { regions: [rect('r', 0, 0, 1000, 1000)], sourceHeight: 10, sourceTitle: 'Prior', sourceWidth: 10, treatment: 'opaque-cover' } as Record<string, unknown>;
    Object.defineProperty(hostile, 'sourceTitle', { enumerable: true, get: () => { accessed = true; return 'unsafe'; } });
    expect(() => createLastApprovedLocalRegionDraft(hostile)).toThrow('key sourceTitle');
    expect(accessed).toBe(false);
    expect(() => createLastApprovedLocalRegionDraft({ regions: [rect('large', 0, 0, 5001, 10_000)], sourceHeight: 100, sourceTitle: 'Prior', sourceWidth: 100, treatment: 'opaque-cover' })).toThrow('coverage');
    const normal = createLastApprovedLocalRegionDraft({ regions: [rect('r', 0, 0, 1000, 1000)], sourceHeight: 10, sourceTitle: 'Prior', sourceWidth: 10, treatment: 'opaque-cover' });
    expect(() => reuseLastApprovedLocalRegionDraft({ ...normal, extra: true }, 10, 10)).toThrow('key extra');
  });

  it('strictly refuses nonfinite, out-of-bounds, accessors, prototypes, empty, and over-limit geometry', () => {
    expect(() => parseLocalRegionCleanupRect(rect('r', 0, 0, Number.POSITIVE_INFINITY, 1))).toThrow('rightBp');
    expect(() => parseLocalRegionCleanupRect(rect('r', -1, 0, 1, 1))).toThrow('leftBp');
    expect(() => parseLocalRegionCleanupRect(rect('r', 1, 1, 1, 2))).toThrow('empty');
    expect(() => parseLocalRegionCleanupRect(Object.create({ id: 'r', leftBp: 0, topBp: 0, rightBp: 1, bottomBp: 1 }))).toThrow('object shape');
    expect(() => parseLocalRegionCleanupRect({ id: 'r', leftBp: 0, topBp: 0, rightBp: 1, get bottomBp() { return 1; } })).toThrow('key bottomBp');
    expect(() => parseLocalRegionCleanupRegions(Array.from({ length: 9 }, (_, index) => rect(`r${index}`, index * 1000, 0, index * 1000 + 1, 1)))).toThrow('region count');
    expect(parseLocalRegionCleanupRegions([rect('a', 0, 0, 5001, 10_000)])).toHaveLength(1);
  });

  it('fails closed on hostile region array shapes without invoking indexed accessors', () => {
    const sparse = new Array(1);
    expect(() => parseLocalRegionCleanupRegions(sparse)).toThrow('sparse');

    let accessed = false;
    const accessor: unknown[] = [];
    Object.defineProperty(accessor, '0', { configurable: true, enumerable: true, get: () => { accessed = true; return rect('a', 0, 0, 1, 1); } });
    accessor.length = 1;
    expect(() => parseLocalRegionCleanupRegions(accessor)).toThrow('region array shape');
    expect(accessed).toBe(false);

    const custom = [rect('a', 0, 0, 1, 1)] as Array<unknown> & { extra?: unknown };
    custom.extra = 'nope';
    expect(() => parseLocalRegionCleanupRegions(custom)).toThrow('region array shape');

    const symbolic = [rect('a', 0, 0, 1, 1)];
    Object.defineProperty(symbolic, Symbol('extra'), { value: true });
    expect(() => parseLocalRegionCleanupRegions(symbolic)).toThrow('region array shape');

    const unusualPrototype = [rect('a', 0, 0, 1, 1)];
    Object.setPrototypeOf(unusualPrototype, null);
    expect(() => parseLocalRegionCleanupRegions(unusualPrototype)).toThrow('region array shape');
  });

  it('uses floor start / ceil end half-open raster edges, including exact edge and one-pixel masks', () => {
    const edges = rasterizeLocalRegionCleanupMask([rect('edge', 5000, 0, 10_000, 10_000)], 4, 2);
    expect([...edges.alpha8]).toEqual([0, 0, 255, 255, 0, 0, 255, 255]);
    const onePixel = rasterizeLocalRegionCleanupMask([rect('one', 1, 1, 2, 2)], 1, 1);
    expect([...onePixel.alpha8]).toEqual([255]);
  });

  it('allows overlap and forms a union rather than double-counting selected pixels', () => {
    const mask = rasterizeLocalRegionCleanupMask([rect('a', 0, 0, 5000, 5000), rect('b', 2500, 2500, 7500, 7500)], 4, 4);
    expect(mask.selectedPixelCount).toBe(7);
    expect([...mask.alpha8]).toEqual([255, 255, 0, 0, 255, 255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0]);
  });

  it('prepares the canonical descriptor from the exact alpha8 raster and enforces raster coverage', async () => {
    const prepared = await prepareLocalRegionCleanupMask([rect('small', 0, 0, 2500, 2500)], 4, 4);
    expect(prepared.descriptor).toMatchObject({ width: 4, height: 4, selectedPixelCount: 1, coverage: 1 / 16, bounds: { left: 0, top: 0, right: 1, bottom: 1 } });
    await expect(prepareLocalRegionCleanupMask([rect('half', 0, 0, 5000, 10_000)], 1, 1)).rejects.toThrow('full frame');
    await expect(prepareLocalRegionCleanupMask([rect('over', 0, 0, 5001, 10_000)], 100, 100)).rejects.toThrow('coverage');
  });

  it('formats exact display percentages and safe output names', () => {
    expect(localRegionCleanupPercentFromBasisPoints(125)).toBe('1.25%');
    expect(localRegionCleanupPercentTextToBasisPoints('1.2%')).toBe(120);
    expect(localRegionCleanupPercentTextToBasisPoints('100')).toBe(10_000);
    expect(() => localRegionCleanupPercentTextToBasisPoints('1.23%')).toThrow('percent text');
    expect(() => localRegionCleanupPercentTextToBasisPoints('100.1%')).toThrow('percent text');
    expect(() => localRegionCleanupPercentTextToBasisPoints(new String('1.2%'))).toThrow('percent text');
    expect(localRegionCleanupCoveragePercent([rect('a', 0, 0, 5000, 5000), rect('b', 2500, 2500, 7500, 7500)])).toBe('43.75%');
    expect(localRegionCleanupCoveragePercent([rect('r', 0, 0, 2500, 2500)])).toBe('6.25%');
    expect(localRegionCleanupPngFilename('Downloads/My photo.JPG')).toBe('My-photo-cleaned.png');
    expect(localRegionCleanupPngFilename('../../...')).toBe('local-cleanup-cleaned.png');
    expect(localRegionTreatmentPngFilename('Downloads/My photo.JPG', 'content-aware-fill')).toBe('My-photo-cleaned.png');
    expect(localRegionTreatmentPngFilename('Downloads/My photo.JPG', 'opaque-cover')).toBe('My-photo-covered.png');
    expect(localRegionTreatmentPngFilename('Downloads/My photo.JPG', 'regional-gaussian-blur')).toBe('My-photo-blurred.png');
    expect(localRegionTreatmentPngFilename('../../...', 'opaque-cover')).toBe('local-cleanup-covered.png');
  });

  it('summarizes statuses and preserves explicit selection order for the next target', () => {
    const targets = [
      { id: 'done', status: 'downloaded' as const, value: 1 },
      { id: 'later', status: 'review-ready' as const, value: 2 },
      { id: 'earlier', status: 'needs-permission' as const, value: 3 },
      { id: 'skip', status: 'skipped' as const, value: 4 },
    ];
    expect(summarizeLocalRegionCleanupTargets(targets)).toMatchObject({ total: 4, downloaded: 1, reviewReady: 1, needsPermission: 1, skipped: 1 });
    expect(nextLocalRegionCleanupTarget(targets)?.id).toBe('later');
    expect(nextLocalRegionCleanupTarget([{ id: 'done', status: 'downloaded', value: null }, { id: 'skip', status: 'skipped', value: null }])).toBeNull();
  });
});
