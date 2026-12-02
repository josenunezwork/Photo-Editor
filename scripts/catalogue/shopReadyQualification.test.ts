import { describe, expect, it } from 'vitest';
import {
  evaluateShopReadyQualification,
  REQUIRED_CLONE_CONTROL_IDS,
  REQUIRED_INTERIOR_DEFECT_IDS,
  REQUIRED_PILOT_IDS,
  REQUIRED_WHOLE_SIBLING_POSITIVE_IDS,
  type AuditRecord,
  type QualificationInput,
} from './shopReadyQualification';

const allTrue = {
  scopeAndAlpha: true, residualInk: true, interiorCloud: true, seamAndRails: true,
  hardwareAndLabels: true, hardwareColour: true, edgeContinuity: true,
};

function makeAudit(overrides: Partial<AuditRecord> = {}): AuditRecord {
  const gates = overrides.gates ?? allTrue;
  return {
    reached: 1,
    shopReady: Object.values(gates).every(Boolean),
    gates,
    outsideWrites: 0,
    alphaChanges: 0,
    duplicatedCount: 0,
    ...overrides,
  };
}

function passingInput(): QualificationInput {
  return {
    pilot: REQUIRED_PILOT_IDS.map(id => {
      const human = id === 'v2-catalogue-mask-0291';
      const gates = human ? allTrue
        : id === 'v2-catalogue-mask-0131' ? { ...allTrue, hardwareAndLabels: false }
        : id === 'v2-catalogue-mask-0239' || id === 'v2-catalogue-mask-0534' ? { ...allTrue, interiorCloud: false }
        : id === 'v2-catalogue-mask-0486' ? allTrue
        : { ...allTrue, residualInk: false };
      const audit = makeAudit({ gates });
      return { id, human, audit, generatedFinish: audit };
    }),
    siblings: REQUIRED_WHOLE_SIBLING_POSITIVE_IDS.map(id => ({ id, audit: makeAudit() })),
    local: [
      ...REQUIRED_CLONE_CONTROL_IDS.map(id => ({
        id,
        audit: makeAudit({ gates: { ...allTrue, hardwareAndLabels: false }, duplicatedCount: 2 }),
      })),
      ...REQUIRED_INTERIOR_DEFECT_IDS.map(id => ({
        id,
        audit: makeAudit({ gates: { ...allTrue, edgeContinuity: false } }),
      })),
    ],
    nativeHighRes: [
      { id: 'native-16mp-clean', pixels: 16_000_000, expectedShopReady: true, auditMode: 'roi-native', audit: makeAudit() },
      { id: 'native-16mp-cloud', pixels: 16_000_000, expectedShopReady: false, requiredFailedGate: 'interiorCloud',
        auditMode: 'roi-native', audit: makeAudit({ gates: { ...allTrue, interiorCloud: false } }) },
    ],
  };
}

describe('shop-ready qualification mandatory checks', () => {
  it('returns ready only when pilot labels, whole-sibling positives, clone controls, scope and 12 MP checks all pass', () => {
    const result = evaluateShopReadyQualification(passingInput());
    expect(result.verdict).toBe('ready');
    expect(result.checks.pilotLabels).toMatchObject({
      passed: true, cases: 8, agreements: 7, positive0291Passed: true,
      hardware0131Caught: true, cloud0239Caught: true, cloud0534Caught: true,
    });
    expect(result.checks.wholeSiblingPositives).toEqual({ passed: true, cases: 3, passes: 3 });
    expect(result.checks.cloneControls).toEqual({ passed: true, measured: 2, flagged: 2 });
    expect(result.checks.interiorDefectControls).toEqual({ passed: true, measured: 3, caught: 3 });
    expect(result.checks.writeScope).toMatchObject({ passed: true, outsideWrites: 0, alphaChanges: 0 });
    expect(result.checks.nativeHighRes).toEqual({ passed: true, cases: 2, passedCases: 2 });
  });

  it('blocks independently if pilot positive 0291 is held even when all 3 siblings pass', () => {
    const input = passingInput();
    const pilot = input.pilot.map(row => row.id === 'v2-catalogue-mask-0291'
      ? { ...row, audit: makeAudit({ gates: { ...allTrue, interiorCloud: false } }) } : row);
    const result = evaluateShopReadyQualification({ ...input, pilot });
    expect(result.verdict).toBe('blocked');
    expect(result.checks.pilotLabels.passed).toBe(false);
    expect(result.checks.pilotLabels.positive0291Passed).toBe(false);
    expect(result.checks.wholeSiblingPositives.passed).toBe(true);
  });

  it('blocks if 0131 hardware fault or 0239/0534 cloud fault is missed', () => {
    for (const target of ['v2-catalogue-mask-0131', 'v2-catalogue-mask-0239', 'v2-catalogue-mask-0534'] as const) {
      const input = passingInput();
      const pilot = input.pilot.map(row => row.id === target ? { ...row, audit: makeAudit() } : row);
      const result = evaluateShopReadyQualification({ ...input, pilot });
      expect(result.verdict).toBe('blocked');
      expect(result.checks.pilotLabels.passed).toBe(false);
    }
  });

  it('blocks independently if any whole-sibling positive is held even when pilot labels pass', () => {
    const input = passingInput();
    const siblings = input.siblings.map(row => row.id === 'v2-catalogue-mask-0322'
      ? { ...row, audit: makeAudit({ gates: { ...allTrue, seamAndRails: false } }) } : row);
    const result = evaluateShopReadyQualification({ ...input, siblings });
    expect(result.verdict).toBe('blocked');
    expect(result.checks.pilotLabels.passed).toBe(true);
    expect(result.checks.wholeSiblingPositives).toEqual({ passed: false, cases: 3, passes: 2 });
  });

  it('blocks if any required interior defect control (0083, 0215, 0731) passes', () => {
    for (const target of REQUIRED_INTERIOR_DEFECT_IDS) {
      const input = passingInput();
      const local = input.local.map(row => row.id === target ? { ...row, audit: makeAudit() } : row);
      const result = evaluateShopReadyQualification({ ...input, local });
      expect(result.verdict).toBe('blocked');
      expect(result.checks.interiorDefectControls).toEqual({ passed: false, measured: 3, caught: 2 });
    }
  });

  it('blocks if 12 MP native checks hit a size limit or miss a planted defect', () => {
    const input = passingInput();
    const limited = evaluateShopReadyQualification({
      ...input,
      nativeHighRes: input.nativeHighRes.map(item => ({
        ...item,
        audit: makeAudit({ reached: 0, unavailable: 'native-audit-size-limit', shopReady: false }),
      })),
    });
    expect(limited.verdict).toBe('blocked');
    expect(limited.checks.nativeHighRes.passed).toBe(false);
  });
});
