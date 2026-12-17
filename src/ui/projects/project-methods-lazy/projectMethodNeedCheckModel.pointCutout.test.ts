import { describe, expect, it } from 'vitest';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { canPointCutoutFix, canRetryNeedCheckCutout, formatNeedCheckCsv, groupNeedCheckRows } from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_REVIEW_COPY } from './projectMethodReviewCopy';

const row = (failure: NonNullable<ProjectMethodResultRow['failure']> | undefined, extra: Partial<ProjectMethodResultRow> = {}): ProjectMethodResultRow => ({
  ordinal: 0, documentRefId: 'p', state: 'needs-check', reason: 'Needs check', ...(failure ? { failure } : {}), ...extra,
});
const V6 = { schema: 'general-image-method-v6' };
const OLD = { schema: 'general-image-method-v5' };

/** Review's expression before it moved into the model (ProjectMethodNeedCheckGroups.tsx). */
const reviewBefore = (r: ProjectMethodResultRow, plain: boolean, terminal: boolean, look: { schema: string } | null | undefined, eligible: boolean) =>
  terminal && look?.schema === 'general-image-method-v6' && eligible && canRetryNeedCheckCutout(r, plain);

const rows: ProjectMethodResultRow[] = [
  row({ failures: ['not-separated'] }),
  row({ failures: ['more-than-one-product'] }),
  row({ failures: ['person-or-animal'] }),
  row({ failures: ['person-or-animal'], subjectRoute: 'busy-scene' }),
  row({ failures: ['not-separated'], failedCapability: 'x' } as never),
  row({ failures: ['margin-text'] }),
  row({ failures: ['not-separated'] }, { missing: true }),
  row({ failures: ['not-separated'] }, { peerBusy: true }),
  row({ failures: ['not-separated'] }, { state: 'stale' }),
  row(undefined),
];

describe('canPointCutoutFix: the one rule Review, the check strip and the list share', () => {
  it('equals Review\'s old expression over the whole table', () => {
    let trues = 0;
    for (const r of rows) for (const plain of [true, false]) for (const terminal of [true, false])
      for (const look of [V6, OLD, null, undefined]) for (const eligible of [true, false]) {
        const got = canPointCutoutFix(r, plain, terminal, look, eligible);
        expect(got).toBe(reviewBefore(r, plain, terminal, look, eligible));
        if (got) trues++;
      }
    expect(trues).toBeGreaterThan(0);
  });

  it('needs each added condition: run ended, a v6 Look, an eligible photo', () => {
    const r = rows[0]!;
    expect(canPointCutoutFix(r, false, true, V6, true)).toBe(true);
    expect(canPointCutoutFix(r, false, false, V6, true)).toBe(false);
    expect(canPointCutoutFix(r, false, true, OLD, true)).toBe(false);
    expect(canPointCutoutFix(r, false, true, V6, false)).toBe(false);
  });

  it('the list names the click only where Review offers it, and keeps today\'s wording when it cannot say', () => {
    const groups = groupNeedCheckRows([rows[0]!]);
    const step = (review?: Parameters<typeof formatNeedCheckCsv>[3]) => formatNeedCheckCsv(groups, new Map(), true, review).split('\r\n')[1]!.split(',').at(-1);
    expect(step()).toBe(PROJECT_METHOD_REVIEW_COPY.pointCutout);
    expect(step({ lookDefinition: V6, eligiblePhotoIds: new Set(['p']) })).toBe(PROJECT_METHOD_REVIEW_COPY.pointCutout);
    expect(step({ lookDefinition: OLD, eligiblePhotoIds: new Set(['p']) })).not.toBe(PROJECT_METHOD_REVIEW_COPY.pointCutout);
    expect(step({ lookDefinition: V6, eligiblePhotoIds: new Set() })).not.toBe(PROJECT_METHOD_REVIEW_COPY.pointCutout);
  });
});
