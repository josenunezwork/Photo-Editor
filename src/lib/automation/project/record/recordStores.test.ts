import { describe, expect, it } from 'vitest';

import { H, PROJECT } from './recordTestFixtures';
import {
  decodePhotoFeaturePredicate, decodePhotoFeatures, decodePhotoLatest, decodeRecordMetaInstall, decodeRunBinding, fixSetDigestOf,
  photoMatchesPredicate, type PhotoFeaturesV1, type PhotoLatestV1, type RunBindingV1,
} from './recordStores';

const features = (): PhotoFeaturesV1 => ({
  v: 1, ...PROJECT, refId: 'ref-1', sourceKey: 'source-key-1', replacementEpoch: 0, classifier: 'scene-v1', backdrop: 'plain-light',
  lighting: 'even', width: 1200, height: 800, measuredAt: 5,
});
const latest = (): PhotoLatestV1 => ({
  v: 1, ...PROJECT, refId: 'ref-1', lookMethodId: 'look-1', replacementEpoch: 0, state: { state: 'kept', resultId: 'r', wouldChange: false },
  jobId: 'job-1', ordinal: 0, basisDigest: H('b'), intentDigest: H('c'),
  kept: { look: { lookMethodId: 'look-1', lookContentDigest: H('3'), invocationDigest: H('4') }, override: null, appliedFixIds: ['fix-1'], resultId: 'r', outputDigest: H('d'), keptSeq: 7 },
  updatedSeq: 7, updatedAt: 9,
});
const binding = (): RunBindingV1 => ({
  v: 1, jobId: 'job-1', ...PROJECT, lookMethodId: 'look-1', lookContentDigest: H('3'),
  limits: { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 },
  fixes: [
    { id: 'fix-a', scope: { kind: 'photo', refId: 'ref-1', replacementEpoch: 0 }, action: { kind: 'leave-out' }, actionDigest: H('5'), confirmedThisRun: true },
    { id: 'fix-b', scope: { kind: 'hold-reason', lookMethodId: 'look-1', reason: 'margin-text' }, action: { kind: 'override', override: 'margin-text-leave-out' }, actionDigest: H('6'), confirmedThisRun: false },
  ],
  fixSetDigest: H('7'), scope: null, createdAt: 3,
});
const install = () => ({ key: 'install', v: 1, installId: 'c'.repeat(32), createdAt: 1 });

const decoders: readonly [string, (value: unknown) => unknown, () => Record<string, unknown>, string][] = [
  ['photo features', decodePhotoFeatures, features as unknown as () => Record<string, unknown>, 'classifier'],
  ['photo latest', decodePhotoLatest, latest as unknown as () => Record<string, unknown>, 'kept'],
  ['run binding', decodeRunBinding, binding as unknown as () => Record<string, unknown>, 'scope'],
  ['record meta', decodeRecordMetaInstall, install, 'createdAt'],
];

describe('row decoders', () => {
  it.each(decoders)('%s: decodes a valid row; refuses an unknown key, a missing key and v: 2', (_name, decode, row, key) => {
    expect(decode(row())).toEqual(row());
    expect(decode({ ...row(), extra: 1 })).toBeNull();
    const missing = row();
    delete missing[key];
    expect(decode(missing)).toBeNull();
    expect(decode({ ...row(), v: 2 })).toBeNull();
  });

  it('photo latest holds a kept intent exactly when the state is kept', () => {
    expect(decodePhotoLatest({ ...latest(), state: { state: 'none' } })).toBeNull();
    expect(decodePhotoLatest({ ...latest(), kept: null })).toBeNull();
    expect(decodePhotoLatest({ ...latest(), state: { state: 'none' }, kept: null })).not.toBeNull();
    expect(decodePhotoLatest({ ...latest(), kept: { ...latest().kept!, appliedFixIds: ['a', 'a'] } })).toBeNull();
  });

  it('photo features refuse a side past 100,000 and an install id that is not 32 hex digits', () => {
    expect(decodePhotoFeatures({ ...features(), width: 100_001 })).toBeNull();
    expect(decodeRecordMetaInstall({ ...install(), installId: 'c'.repeat(31) })).toBeNull();
  });

  it('predicates: 1 to 4 known backdrops, sides in order', () => {
    expect(decodePhotoFeaturePredicate({ v: 1, backdrop: null, minSide: null, maxSide: null })).not.toBeNull();
    expect(decodePhotoFeaturePredicate({ v: 1, backdrop: [], minSide: null, maxSide: null })).toBeNull();
    expect(decodePhotoFeaturePredicate({ v: 1, backdrop: ['plain-light', 'plain-light'], minSide: null, maxSide: null })).toBeNull();
    expect(decodePhotoFeaturePredicate({ v: 1, backdrop: ['nope'], minSide: null, maxSide: null })).toBeNull();
    expect(decodePhotoFeaturePredicate({ v: 1, backdrop: null, minSide: 900, maxSide: 800 })).toBeNull();
  });
});

describe('photoMatchesPredicate', () => {
  const photo = { backdrop: 'plain-light' as const, width: 1200, height: 800 };
  it('matches everything with an all-null predicate', () => {
    expect(photoMatchesPredicate({ ...photo, backdrop: null }, { v: 1, backdrop: null, minSide: null, maxSide: null })).toBe(true);
  });
  it('never matches a backdrop list to an unmeasured backdrop', () => {
    expect(photoMatchesPredicate({ ...photo, backdrop: null }, { v: 1, backdrop: ['plain-light'], minSide: null, maxSide: null })).toBe(false);
    expect(photoMatchesPredicate(photo, { v: 1, backdrop: ['plain-light'], minSide: null, maxSide: null })).toBe(true);
    expect(photoMatchesPredicate(photo, { v: 1, backdrop: ['textured'], minSide: null, maxSide: null })).toBe(false);
  });
  it('holds side limits at their edges', () => {
    expect(photoMatchesPredicate(photo, { v: 1, backdrop: null, minSide: 800, maxSide: 1200 })).toBe(true);
    expect(photoMatchesPredicate(photo, { v: 1, backdrop: null, minSide: 801, maxSide: null })).toBe(false);
    expect(photoMatchesPredicate(photo, { v: 1, backdrop: null, minSide: null, maxSide: 1199 })).toBe(false);
  });
});

describe('decodeRunBinding', () => {
  it('refuses unsorted fixes', () => {
    expect(decodeRunBinding({ ...binding(), fixes: [...binding().fixes].reverse() })).toBeNull();
  });
  it('refuses a confirmed override', () => {
    const [a, b] = binding().fixes;
    expect(decodeRunBinding({ ...binding(), fixes: [a, { ...b!, confirmedThisRun: true }] })).toBeNull();
  });
  it('refuses a confirmation in a run nobody started', () => {
    expect(decodeRunBinding({ ...binding(), limits: { startedBy: 'schedule', leavesDevice: false, spendCeilingMicros: 0 } })).toBeNull();
    const unconfirmed = binding().fixes.map(f => ({ ...f, confirmedThisRun: false }));
    expect(decodeRunBinding({ ...binding(), fixes: unconfirmed, limits: { startedBy: 'schedule', leavesDevice: false, spendCeilingMicros: 0 } })).not.toBeNull();
  });
});

describe('fixSetDigestOf', () => {
  it('is the same for the same list and differs when one action digest differs', async () => {
    const list = binding().fixes;
    expect(await fixSetDigestOf(list)).toBe(await fixSetDigestOf(binding().fixes));
    expect(await fixSetDigestOf([list[0]!, { ...list[1]!, actionDigest: H('f') }])).not.toBe(await fixSetDigestOf(list));
  });
});
