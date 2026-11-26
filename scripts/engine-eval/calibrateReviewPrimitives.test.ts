import { describe, expect, it } from 'vitest';
import type { PrimitiveCalibrationTable } from '@/lib/automation/generalImage/reviewContract';
import {
  mergeForgedAndConsensusCalibration,
  summarizeForgedReviewCalibration,
  type ForgedCaseReviewRecord,
} from './calibrateReviewPrimitives';

describe('calibrateReviewPrimitives aggregation and consensus merging', () => {
  it('computes per-primitive and per-layer-kind precision, recall, and severity breakdown accurately', () => {
    const cases = [
      { id: 'c1', layerKind: 'patch-op' as const, checks: [], expectedClean: true, expectedDefect: null },
      { id: 'c2', layerKind: 'patch-op' as const, checks: [], expectedClean: true, expectedDefect: null },
      {
        id: 'd1', layerKind: 'patch-op' as const, checks: [], expectedClean: false,
        expectedDefect: {
          kind: 'seam' as const, primitive: 'seam' as const, about: 'where' as const, severity: 'mild' as const,
          box: { left: 100, top: 100, right: 500, bottom: 500 }, pixelBox: { x: 10, y: 10, width: 40, height: 40 },
          maxDelta: 40, changedPixels: 200, description: 'mild seam',
        },
      },
      {
        id: 'd2', layerKind: 'patch-op' as const, checks: [], expectedClean: false,
        expectedDefect: {
          kind: 'seam' as const, primitive: 'seam' as const, about: 'where' as const, severity: 'severe' as const,
          box: { left: 100, top: 100, right: 500, bottom: 500 }, pixelBox: { x: 10, y: 10, width: 40, height: 40 },
          maxDelta: 90, changedPixels: 500, description: 'severe seam',
        },
      },
    ];

    const records: ForgedCaseReviewRecord[] = [
      {
        caseId: 'c1', arm: 'matched-pairs-control', layerKind: 'patch-op', layerId: 'l1', expectedClean: true,
        expectedDefectKind: null, expectedPrimitive: null, expectedSeverity: null, cropCount: 4, defectCoveredByCrops: null,
        admitted: true, error: null, findings: [], keptFindings: [], droppedCount: 0, durationMs: 100, inputTokens: 1000, outputTokens: 100,
      },
      {
        caseId: 'c2', arm: 'matched-pairs-control', layerKind: 'patch-op', layerId: 'l1', expectedClean: true,
        expectedDefectKind: null, expectedPrimitive: null, expectedSeverity: null, cropCount: 4, defectCoveredByCrops: null,
        admitted: true, error: null,
        findings: [{ layerId: 'l1', primitive: 'seam', about: 'where', result: 'fail', box: null, preExisting: false, matchesControl: false, note: 'fp' }],
        keptFindings: [{ layerId: 'l1', primitive: 'seam', about: 'where', result: 'fail', box: null, preExisting: false, matchesControl: false, note: 'fp' }],
        droppedCount: 0, durationMs: 100, inputTokens: 1000, outputTokens: 100,
      },
      {
        caseId: 'd1', arm: 'matched-pairs-control', layerKind: 'patch-op', layerId: 'l1', expectedClean: false,
        expectedDefectKind: 'seam', expectedPrimitive: 'seam', expectedSeverity: 'mild', cropCount: 4, defectCoveredByCrops: true,
        admitted: true, error: null, findings: [], keptFindings: [], droppedCount: 0, durationMs: 100, inputTokens: 1000, outputTokens: 100,
      },
      {
        caseId: 'd2', arm: 'matched-pairs-control', layerKind: 'patch-op', layerId: 'l1', expectedClean: false,
        expectedDefectKind: 'seam', expectedPrimitive: 'seam', expectedSeverity: 'severe', cropCount: 4, defectCoveredByCrops: true,
        admitted: true, error: null,
        findings: [{ layerId: 'l1', primitive: 'seam', about: 'where', result: 'fail', box: null, preExisting: false, matchesControl: false, note: 'tp' }],
        keptFindings: [{ layerId: 'l1', primitive: 'seam', about: 'where', result: 'fail', box: null, preExisting: false, matchesControl: false, note: 'tp' }],
        droppedCount: 0, durationMs: 100, inputTokens: 1000, outputTokens: 100,
      },
    ];

    const summary = summarizeForgedReviewCalibration('matched-pairs-control', cases, records);
    expect(summary.cleanCases).toBe(2);
    expect(summary.cleanTrueNegatives).toBe(1);
    expect(summary.cleanFalsePositives).toBe(1);
    expect(summary.cleanCoverageRate).toBe(0.5);
    expect(summary.defectCases).toBe(2);
    expect(summary.defectDetectedExact).toBe(1);
    const seamOverall = summary.overall.find(r => r.primitive === 'seam')!;
    expect(seamOverall.tp).toBe(1);
    expect(seamOverall.fp).toBe(1);
    expect(seamOverall.fn).toBe(1);
    expect(seamOverall.tn).toBe(1);
    expect(seamOverall.precision).toBe(0.5);
    expect(seamOverall.recall).toBe(0.5);
  });

  it('merges forged and two-family consensus tables while preserving both real and forged metrics', () => {
    const forged: PrimitiveCalibrationTable = {
      overall: {
        seam: { precision: 0.90, recall: 0.92, support: 40, forgedPrecision: 0.90, forgedRecall: 0.92 },
      },
      byLayerKind: {
        'patch-op': {
          seam: { precision: 0.88, recall: 0.90, support: 14, forgedPrecision: 0.88, forgedRecall: 0.90 },
        },
      },
      cleanCoverageRate: 0.92,
    };
    const consensus: PrimitiveCalibrationTable = {
      overall: {
        seam: { precision: 0.833, recall: 1.0, support: 32, realPrecision: 0.833, realRecall: 1.0, realSupport: 32 },
      },
      byLayerKind: {
        'patch-inpaint': {
          seam: { precision: 0.70, recall: 1.0, support: 24, realPrecision: 0.70, realRecall: 1.0, realSupport: 24 },
        },
      },
      cleanCoverageRate: 27 / 33,
    };
    const merged = mergeForgedAndConsensusCalibration(forged, consensus);
    expect(merged.overall.seam).toMatchObject({
      forgedPrecision: 0.90,
      forgedRecall: 0.92,
      realPrecision: 0.833,
      realRecall: 1.0,
      realSupport: 32,
    });
    expect(merged.byLayerKind['patch-op']?.seam?.forgedPrecision).toBe(0.88);
    expect(merged.byLayerKind['patch-inpaint']?.seam?.realPrecision).toBe(0.70);
    expect(merged.cleanCoverageRate).toBeCloseTo(27 / 33, 5);
  });
});
