import { describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1, creativeAssignmentOperationSupportV1 } from './capabilityRelease';

describe('W1 capability release', () => {
  const input = () => ({ operation: { kind: 'temperature' as const, temperaturePermille: 180, tintPermille: 0 }, source: creativeAssignmentSourceFixtureV1(), graph: creativeAssignmentGraphFixtureV1(), scope: { kind: 'whole-photo' as const } });
  it('declares two compiled operations and independent native proof', () => {
    expect(CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1.operations).toEqual(['exposure', 'temperature']);
    expect(CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1.nativeProofRequired).toBe(true);
    expect(creativeAssignmentOperationSupportV1(input())).toBe('executable');
  });
  it('does not promote source-tier metadata, scale, tint, or schema-only operations', () => {
    const current = input();
    expect(creativeAssignmentOperationSupportV1({ ...current, source: { ...current.source, sourceTier: 'S2' } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, source: { ...current.source, width: 4000, height: 3000 } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, operation: { ...current.operation, tintPermille: 20 } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, operation: { kind: 'clarity', amountPermille: 100, radiusPixels: 4 } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, operation: { ...current.operation, temperaturePermille: 9000 } })).toBe('unsupported');
  });
  it('requires the exact accepted area identity', () => {
    expect(creativeAssignmentOperationSupportV1({ ...input(), scope: { kind: 'region', regionId: 'region-1' } })).toBe('executable');
    expect(creativeAssignmentOperationSupportV1({ ...input(), scope: { kind: 'region', regionId: 'other' } })).toBe('needs-target');
  });
});
