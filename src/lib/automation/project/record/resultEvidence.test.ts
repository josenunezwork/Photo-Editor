import { describe, expect, it } from 'vitest';

import { assertDurableAutomationMetadataSafe, utf8AutomationBytes } from '@/lib/automation/project/jobs/types';
import { H, testBasis, testEvidence, testVerifier } from './recordTestFixtures';
import { TAUGHT_STEP_MIN_CLEAN_LOOKS, decodeResultEvidence, mayJoinSetKeep, type ResultEvidenceV1 } from './resultEvidence';

const taught = (stepDigest: string | null = H('7')): ResultEvidenceV1 => testEvidence({ resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'step-1', stepDigest }] });
const noLooks = new Map<string, { looked: number; changed: number }>();
const facts = (overrides: Partial<Parameters<typeof mayJoinSetKeep>[1]> = {}) => ({ setAside: false, stale: null, sampleLooksByStep: noLooks, ...overrides });
const unmade = (resultClass: ResultEvidenceV1['resultClass'], madeBy: ResultEvidenceV1['madeBy']) =>
  testEvidence({ resultClass, madeBy, basis: null, basisDigest: null, intentDigest: null, jobId: null, ordinal: null });

describe('decodeResultEvidence', () => {
  it('decodes a computed row', () => {
    expect(decodeResultEvidence(testEvidence())).toEqual(testEvidence());
  });

  it('needs a device maker and a full basis for computed rows', () => {
    expect(decodeResultEvidence(testEvidence({ madeBy: 'engine' }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ basis: null }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ basisDigest: null }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ intentDigest: null }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ jobId: null }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ ordinal: null }))).toBeNull();
  });

  it('keeps acted steps to the taught-step class', () => {
    expect(decodeResultEvidence(testEvidence({ actedSteps: [{ stepId: 's', stepDigest: null }] }))).toBeNull();
    expect(decodeResultEvidence(taught())).not.toBeNull();
    expect(decodeResultEvidence(testEvidence({ resultClass: 'computed-with-taught-step' }))).toBeNull();
  });

  it('ties each other class to its maker and refuses a basis on it', () => {
    expect(decodeResultEvidence(unmade('generated', 'engine'))).not.toBeNull();
    expect(decodeResultEvidence(unmade('by-hand', 'person'))).not.toBeNull();
    expect(decodeResultEvidence(unmade('external', 'command-line'))).not.toBeNull();
    expect(decodeResultEvidence(unmade('generated', 'person'))).toBeNull();
    expect(decodeResultEvidence({ ...unmade('by-hand', 'person'), basisDigest: H('b') })).toBeNull();
    expect(decodeResultEvidence({ ...unmade('external', 'command-line'), basis: testBasis() })).toBeNull();
  });

  it('requires the basis to agree with the row', () => {
    expect(decodeResultEvidence(testEvidence({ refId: 'ref-2' }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ replacementEpoch: 1 }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ override: 'keep-size' }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ appliedFixes: [{ id: 'fix-1', actionDigest: H('5') }] }))).toBeNull();
    expect(decodeResultEvidence(testEvidence({ sourceRasterDigest: H('2') }))).toBeNull();
  });

  it('refuses a deferred verifier at full size', () => {
    const deferred = testVerifier({ status: 'deferred', value: null, limit: null, measuredAt: 'draft' });
    expect(decodeResultEvidence(testEvidence({ verifiers: [deferred] }))).not.toBeNull();
    expect(decodeResultEvidence(testEvidence({ stage: 'full-size', verifiers: [deferred] }))).toBeNull();
  });

  it('refuses a bad verifier list and unknown or repeated defect classes', () => {
    expect(decodeResultEvidence(testEvidence({ verifiers: [testVerifier(), testVerifier()] }))).toBeNull();
    expect(decodeResultEvidence({ ...testEvidence(), notChecked: ['not-a-class'] })).toBeNull();
    expect(decodeResultEvidence(testEvidence({ notChecked: ['edge-halo', 'edge-halo'] }))).toBeNull();
  });

  it('refuses an unknown key, a missing key and v: 2', () => {
    expect(decodeResultEvidence({ ...testEvidence(), extra: 1 })).toBeNull();
    const { maskDigest: _mask, ...missing } = testEvidence();
    expect(decodeResultEvidence(missing)).toBeNull();
    expect(decodeResultEvidence({ ...testEvidence(), v: 2 })).toBeNull();
  });

  // Maximal in every count (48 verifiers, 16 fixes, 16 steps) with catalogue-length ids and token reasons. With every
  // string at its own limit a row is larger than the cap; the writer then refuses it as 'row-too-large'.
  it('fits a maximal row under 32,768 bytes and passes the safety check', () => {
    const fixes = Array.from({ length: 16 }, (_, i) => ({ id: `fix-${String(i).padStart(2, '0')}-${'x'.repeat(40)}`, actionDigest: H('5') }));
    const basis = testBasis();
    const row = testEvidence({
      resultClass: 'computed-with-taught-step',
      basis: { ...basis, parts: { ...basis.parts, fixes, override: 'keep-size', setInputs: { photoSetDigest: H('6'), markSetDigest: H('7'), setSummaryDigest: H('8') } } },
      override: 'keep-size', appliedFixes: fixes, maskDigest: H('8'), subjectRoute: 's'.repeat(64), runtimeKey: 'k'.repeat(200),
      actedSteps: Array.from({ length: 16 }, (_, i) => ({ stepId: `step-${i}-${'y'.repeat(40)}`, stepDigest: H('7') })),
      verifiers: Array.from({ length: 48 }, (_, i) => testVerifier({ id: `verifier-${i}`, revision: 'r'.repeat(64), digest: H('f'), status: 'fail', value: 0.5, reason: 'outside-method-threshold' })),
      notChecked: ['edge-halo', 'frame-size', 'tone-clipped'],
    });
    expect(decodeResultEvidence(row)).not.toBeNull();
    expect(utf8AutomationBytes(row)).toBeLessThan(32_768);
    expect(() => assertDurableAutomationMetadataSafe(row)).not.toThrow();
  });
});

describe('mayJoinSetKeep: three classes at Keep', () => {
  it('lets a computed result join', () => {
    expect(mayJoinSetKeep(testEvidence(), facts())).toBe(true);
  });
  it('keeps out a set-aside result and a blocking stale cause, not a set change', () => {
    expect(mayJoinSetKeep(testEvidence(), facts({ setAside: true }))).toBe(false);
    expect(mayJoinSetKeep(testEvidence(), facts({ stale: 'look-changed' }))).toBe(false);
    expect(mayJoinSetKeep(testEvidence(), facts({ stale: 'set-changed' }))).toBe(true);
  });
  it('lets a draft join and keeps out a result that needs you', () => {
    expect(mayJoinSetKeep(testEvidence({ verifiers: [testVerifier({ status: 'deferred', value: null, limit: null, measuredAt: 'draft' })] }), facts())).toBe(true);
    expect(mayJoinSetKeep(testEvidence({ verifiers: [testVerifier({ status: 'fail', value: 0.5, reason: 'x' })] }), facts())).toBe(false);
  });
  it('lets a taught step join only after enough clean looks at it', () => {
    const looks = (looked: number, changed: number) => facts({ sampleLooksByStep: new Map([[`step-1:${H('7')}`, { looked, changed }]]) });
    expect(TAUGHT_STEP_MIN_CLEAN_LOOKS).toBe(20);
    expect(mayJoinSetKeep(taught(), looks(19, 0))).toBe(false);
    expect(mayJoinSetKeep(taught(), looks(20, 0))).toBe(true);
    expect(mayJoinSetKeep(taught(), looks(20, 1))).toBe(false);
    expect(mayJoinSetKeep(taught(null), facts({ sampleLooksByStep: new Map([['step-1:null', { looked: 100, changed: 0 }]]) }))).toBe(false);
  });
  it('never lets a generated, by-hand or external result join', () => {
    expect(mayJoinSetKeep(unmade('generated', 'engine'), facts())).toBe(false);
    expect(mayJoinSetKeep(unmade('by-hand', 'person'), facts())).toBe(false);
    expect(mayJoinSetKeep(unmade('external', 'command-line'), facts())).toBe(false);
  });
});
