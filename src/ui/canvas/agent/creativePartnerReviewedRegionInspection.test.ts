import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createReviewedRegionInspectionV1 } from './creativePartnerReviewedRegionInspection';

describe('a chosen part of the photo', () => {
  it('can be measured on a photo too large for a copy of the part', () => {
    const width = 6000, height = 4000, alpha8 = new Uint8Array(width * height), region = { width, height } as CreativeAssignmentRegionV1;
    for (let y = 1000; y < 3000; y++) alpha8.fill(255, y * width + 1500, y * width + 3000);
    const captured = { mask: { region, alpha8 } as never, source: {} as CreativeAssignmentSourceV1, anchor: {}, storage: 'rgba16f-float32' as const };
    const inspection = createReviewedRegionInspectionV1({ capture: () => captured, beforeWork: () => undefined }).inspect(region, captured.source);
    if ('code' in inspection) throw new Error(inspection.reason);
    const points = inspection.sampleCoverage(60, 40)!;
    expect([points.length, points.filter(Boolean).length]).toEqual([2400, 300]);
    expect([points[10 * 60 + 15], points[10 * 60 + 14], points[9 * 60 + 15]]).toEqual([255, 0, 0]);
    inspection.release();
    expect(inspection.sampleCoverage(60, 40)).toBeNull();
  });
});
