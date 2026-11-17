import { describe, expect, it } from 'vitest';
import { analysePhotoStatistics } from './photoStatistics';
import { measuredEnhancement } from './measuredEnhancement';

function sample(pixel: (i: number) => readonly number[]) {
  return analysePhotoStatistics(new Uint8Array(Array.from({ length: 100 }, (_, i) => [...pixel(i), 255]).flat()), undefined, { width: 10, height: 10 })!;
}

describe('measured everyday improvements', () => {
  it.each(['pop', 'professional', 'nicer', 'vitality'] as const)('preserves a studio white background for %s', wish => {
    const stats = sample(i => i < 75 ? [255, 255, 255] : [80, 70, 65]);
    const operations = measuredEnhancement(stats, wish);
    expect(operations.some(op => op.kind === 'exposure' && op.exposureMilliEv < 0)).toBe(false);
    expect(operations.some(op => op.kind === 'brightness-contrast' && op.brightnessPermille < 0)).toBe(false);
    expect(operations.some(op => op.kind === 'clarity' && op.amountPermille > 0)).toBe(true);
    for (const op of operations) if (op.kind === 'curves') expect(op.whitePermille).toBe(0);
  });
  it('leaves highly saturated colours alone when their measured channels have no headroom', () => {
    const stats = { ...sample(() => [210, 70, 30]), medianSaturation: 0.8, colourfulFraction: 1, safeVibrancePermille: 0 };
    expect(measuredEnhancement(stats, 'pop').some(op => op.kind === 'vibrance')).toBe(false);
  });
  it('uses vibrance rather than saturation for a muted portrait', () => {
    const ops = measuredEnhancement(sample(i => i < 50 ? [180, 140, 120] : [120, 120, 120]), 'pop');
    const colour = ops.find(op => op.kind === 'vibrance');
    expect(colour?.vibrancePermille).toBeGreaterThan(0);
    expect(colour?.saturationPermille).toBe(0);
  });
  it('adds visible tonal separation and 24px clarity on a wide-range portrait when the user says it looks flat', async () => {
    const { describeCreativeAssignmentDraftReplyV1 } = await import('./replyLine');
    const { CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1 } = await import('./assignmentTypes');
    const stats = sample(i => i < 20 ? [252, 253, 254] : i < 45 ? [20, 18, 18] : [145, 118, 102]);
    const ops = measuredEnhancement(stats, 'vitality');
    const curves = ops.find(op => op.kind === 'curves');
    const clarity = ops.find(op => op.kind === 'clarity');
    expect(curves?.kind === 'curves' && (curves.shoulderPermille - curves.toePermille)).toBeGreaterThanOrEqual(120);
    expect(clarity?.kind === 'clarity' && clarity.amountPermille).toBeGreaterThanOrEqual(145);
    expect(clarity?.kind === 'clarity' && clarity.radiusPixels).toBe(24);
    const empty = { version: CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1, sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
    const after = {
      ...empty,
      operations: ops.map((op, idx) => ({ ...op, instanceId: `op-${idx}`, scope: { kind: 'whole-photo' as const } })),
    };
    const reply = describeCreativeAssignmentDraftReplyV1({ text: 'it looks flat', before: empty, after });
    expect(reply?.text).toContain('shadows');
    expect(reply?.text).toContain('highlights');
    expect(reply?.text).toContain('clarity');
  });
});
