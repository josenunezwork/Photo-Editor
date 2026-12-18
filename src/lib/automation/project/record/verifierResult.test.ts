import { describe, expect, it } from 'vitest';

import type { GeneralImageMethodRecipeCheck } from '@/lib/automation/generalImage/methodRecipeTypes';
import {
  DEFECT_CLASSES, VERIFIER_CATALOGUE, catalogueDigestOf, decodeVerifierList, decodeVerifierResult, headroomOf, notCheckedOf, readinessOf,
  verifierFromLocalCheck, type LocalCheckLike, type VerifierCatalogueEntry, type VerifierResultV1,
} from './verifierResult';

const result = (overrides: Partial<VerifierResultV1> = {}): VerifierResultV1 => ({
  id: 'subject-fill', revision: '1', digest: null, role: 'check', required: true, status: 'pass', value: 0.5, unit: 'fraction',
  limit: { min: null, max: 1 }, measuredAt: 'full-size', source: 'measured', reason: null, ...overrides,
});

describe('decodeVerifierResult', () => {
  it('rule 1: token id, short revision, finite value, a sound limit', () => {
    expect(decodeVerifierResult(result())).toEqual(result());
    expect(decodeVerifierResult(result({ id: 'Bad id' }))).toBeNull();
    expect(decodeVerifierResult(result({ revision: '' }))).toBeNull();
    expect(decodeVerifierResult(result({ revision: 'r'.repeat(65) }))).toBeNull();
    expect(decodeVerifierResult(result({ value: Number.NaN }))).toBeNull();
    expect(decodeVerifierResult(result({ limit: { min: null, max: null } }))).toBeNull();
    expect(decodeVerifierResult(result({ limit: { min: 2, max: 1 } }))).toBeNull();
  });

  it('rule 2: a pass needs a value inside its limit and no reason', () => {
    expect(decodeVerifierResult(result({ value: 1 }))).not.toBeNull();
    expect(decodeVerifierResult(result({ value: 1.1 }))).toBeNull();
    expect(decodeVerifierResult(result({ value: null }))).toBeNull();
    expect(decodeVerifierResult(result({ limit: null }))).toBeNull();
    expect(decodeVerifierResult(result({ reason: 'x' }))).toBeNull();
  });

  it('rule 3: a fail is outside its limit, or a bare refusal, always with a reason', () => {
    expect(decodeVerifierResult(result({ status: 'fail', value: 2, reason: 'outside-method-threshold' }))).not.toBeNull();
    expect(decodeVerifierResult(result({ status: 'fail', value: null, limit: null, reason: 'body-altered' }))).not.toBeNull();
    expect(decodeVerifierResult(result({ status: 'fail', value: 0.5, reason: 'x' }))).toBeNull();
    expect(decodeVerifierResult(result({ status: 'fail', value: 2, reason: null }))).toBeNull();
    expect(decodeVerifierResult(result({ status: 'fail', value: null, reason: 'x' }))).toBeNull();
  });

  it('rule 4: noted needs a value and no limit', () => {
    expect(decodeVerifierResult(result({ status: 'noted', limit: null }))).not.toBeNull();
    expect(decodeVerifierResult(result({ status: 'noted' }))).toBeNull();
    expect(decodeVerifierResult(result({ status: 'noted', value: null, limit: null }))).toBeNull();
  });

  it('rule 5: the four empty statuses need no value, and two of them need a reason', () => {
    const empty = { value: null, limit: null };
    expect(decodeVerifierResult(result({ ...empty, status: 'not-applicable' }))).not.toBeNull();
    expect(decodeVerifierResult(result({ status: 'not-applicable', limit: null }))).toBeNull();
    expect(decodeVerifierResult(result({ ...empty, status: 'not-measured', reason: 'measurement-unavailable' }))).not.toBeNull();
    expect(decodeVerifierResult(result({ ...empty, status: 'not-measured' }))).toBeNull();
    expect(decodeVerifierResult(result({ ...empty, status: 'pre-empted' }))).toBeNull();
  });

  it('rule 6: deferred only at draft', () => {
    const deferred = { value: null, limit: null, status: 'deferred' as const };
    expect(decodeVerifierResult(result({ ...deferred, measuredAt: 'draft' }))).not.toBeNull();
    expect(decodeVerifierResult(result({ ...deferred, measuredAt: 'full-size' }))).toBeNull();
  });

  it('rule 7: a model pass is refused', () => {
    expect(decodeVerifierResult(result({ source: 'model' }))).toBeNull();
    expect(decodeVerifierResult(result({ source: 'model', status: 'fail', value: 2, reason: 'x' }))).not.toBeNull();
  });

  it('decodes a list of at most 48 with no id twice', () => {
    const many = Array.from({ length: 48 }, (_, i) => result({ id: `v-${i}` }));
    expect(decodeVerifierList(many)).toHaveLength(48);
    expect(decodeVerifierList([...many, result({ id: 'v-48' })])).toBeNull();
    expect(decodeVerifierList([result(), result()])).toBeNull();
  });
});

describe('verifierFromLocalCheck', () => {
  const facts = { threshold: 0.1 as number | null, revision: '2', digest: null, unit: 'fraction' as const, measuredAt: 'draft' as const, receiptHasFailures: false };
  const check = (overrides: Partial<LocalCheckLike>): LocalCheckLike => ({ metric: 'tone-clipping', required: true, status: 'pass', value: 0.05, reason: null, ...overrides });
  const mapped = (c: Partial<LocalCheckLike>, f: Partial<typeof facts> = {}) => verifierFromLocalCheck(check(c), { ...facts, ...f });

  it('maps a pass', () => {
    expect(mapped({})).toMatchObject({ id: 'tone-clipping', role: 'check', source: 'measured', status: 'pass', value: 0.05, limit: { min: null, max: 0.1 }, reason: null });
  });
  it('maps a fail, with its reason or the threshold token', () => {
    expect(mapped({ status: 'fail', value: 0.2, reason: 'x' })).toMatchObject({ status: 'fail', limit: { min: null, max: 0.1 }, reason: 'x' });
    expect(mapped({ status: 'fail', value: 0.2 })).toMatchObject({ status: 'fail', reason: 'outside-method-threshold' });
  });
  it('maps a full-size check left for Keep to deferred', () => {
    expect(mapped({ status: 'unavailable', value: null, reason: 'full-size-check-at-keep' })).toMatchObject({ status: 'deferred', value: null, limit: null, reason: 'full-size-check-at-keep' });
  });
  it('maps an unavailable measurement to not-measured', () => {
    expect(mapped({ status: 'unavailable', value: null, reason: 'measurement-unavailable' })).toMatchObject({ status: 'not-measured', reason: 'measurement-unavailable' });
  });
  it('maps another reason on a failing receipt to pre-empted', () => {
    expect(mapped({ status: 'unavailable', value: null, reason: 'other' }, { receiptHasFailures: true })).toMatchObject({ status: 'pre-empted', reason: 'other' });
  });
  it('maps another reason on a clean receipt to not-measured', () => {
    expect(mapped({ status: 'unavailable', value: null, reason: 'other' })).toMatchObject({ status: 'not-measured', reason: 'other' });
    expect(mapped({ status: 'unavailable', value: null, reason: null })).toMatchObject({ status: 'not-measured', reason: 'measurement-unavailable' });
  });
  it('maps a number with no threshold to noted', () => {
    expect(mapped({}, { threshold: null })).toMatchObject({ status: 'noted', value: 0.05, limit: null });
    expect(mapped({ status: 'fail' }, { threshold: null })).toMatchObject({ status: 'noted' });
  });
  it('produces rows the decoder accepts', () => {
    for (const c of [{}, { status: 'fail', value: 0.2 }, { status: 'unavailable', value: null, reason: 'full-size-check-at-keep' }] as Partial<LocalCheckLike>[]) {
      expect(decodeVerifierResult(mapped(c))).not.toBeNull();
    }
  });
});

describe('readinessOf', () => {
  it('needs you for a required fail', () => {
    expect(readinessOf([result({ status: 'fail', value: 2, reason: 'x' })])).toBe('needs-you');
  });
  it('is a draft for a required deferred check', () => {
    expect(readinessOf([result({ status: 'deferred', value: null, limit: null, measuredAt: 'draft' })])).toBe('draft');
  });
  it('is a draft for a size-dependent pass measured at draft', () => {
    expect(readinessOf([result({ measuredAt: 'draft' })])).toBe('draft');
  });
  it('is ready for the same pass on a check that does not depend on size', () => {
    expect(readinessOf([result({ id: 'tone-clipping', measuredAt: 'draft' })])).toBe('ready');
  });
  it('ignores a non-required fail and a noted value', () => {
    expect(readinessOf([result({ required: false, status: 'fail', value: 2, reason: 'x' })])).toBe('ready');
    expect(readinessOf([result({ status: 'noted', limit: null })])).toBe('ready');
  });
});

describe('the catalogue', () => {
  it('ships 18 entries with unique ids, every detects list empty', () => {
    expect(VERIFIER_CATALOGUE).toHaveLength(18);
    expect(new Set(VERIFIER_CATALOGUE.map(e => e.id)).size).toBe(18);
    for (const e of VERIFIER_CATALOGUE) expect(e.detects).toEqual([]);
  });

  it('names exactly the look recipe checks as its seven checks, with their units', () => {
    const recipeUnits: Readonly<Record<GeneralImageMethodRecipeCheck['metric'], GeneralImageMethodRecipeCheck['unit']>> = {
      'subject-position': 'fraction', 'subject-fill': 'fraction', 'background-evenness': 'channel-rms', 'background-residual': 'channel-rms',
      'tone-clipping': 'fraction', 'source-preservation': 'fraction', 'output-size': 'pixels',
    };
    const checks = VERIFIER_CATALOGUE.filter(e => e.role === 'check');
    expect(Object.fromEntries(checks.map(e => [e.id, e.unit]))).toEqual(recipeUnits);
  });

  it('reports all 19 classes as not checked with the shipped catalogue', () => {
    expect(notCheckedOf([result(), result({ id: 'tone-clipping' })])).toEqual([...DEFECT_CLASSES]);
    expect(notCheckedOf([])).toHaveLength(19);
  });

  it('removes the classes a passing verifier detects, and puts them back when it is deferred', () => {
    const catalogue: VerifierCatalogueEntry[] = [{ id: 'subject-fill', role: 'check', unit: 'fraction', sizeDependent: true, detects: ['frame-size', 'frame-margin'] }];
    const left = notCheckedOf([result()], catalogue);
    expect(left).toHaveLength(17);
    expect(left).not.toContain('frame-size');
    expect(notCheckedOf([result({ status: 'deferred', value: null, limit: null, measuredAt: 'draft' })], catalogue)).toHaveLength(19);
  });

  it('digests the same catalogue in any order', async () => {
    expect(await catalogueDigestOf([...VERIFIER_CATALOGUE].reverse())).toBe(await catalogueDigestOf(VERIFIER_CATALOGUE));
  });
});

describe('headroomOf', () => {
  it('measures the room left inside a limit', () => {
    expect(headroomOf(5, { min: 0, max: 10 })).toBe(0.5);
    expect(headroomOf(10, { min: 0, max: 10 })).toBe(0);
    expect(headroomOf(0.02, { min: null, max: 0.04 })).toBe(0.5);
    expect(headroomOf(null, { min: 0, max: 1 })).toBeNull();
    expect(headroomOf(1, null)).toBeNull();
  });
});
