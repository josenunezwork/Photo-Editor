import { describe, expect, it } from 'vitest';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { groupNeedCheckRows, needCheckRowDistance } from './projectMethodNeedCheckModel';
import { PROJECT_METHOD_NEED_CHECK_GROUPS, projectMethodReasonText } from './projectMethodsCopy';

function checkRow(
  ordinal: number,
  documentRefId: string,
  extra: Partial<ProjectMethodResultRow> = {},
): ProjectMethodResultRow {
  return {
    ordinal,
    documentRefId,
    state: 'needs-check',
    reason: 'Needs check',
    ...extra,
  };
}

describe('projectMethodNeedCheckModel', () => {
  it('groups mixed shop reasons largest-first, keeps single-photo groups, and orders size near-misses first', async () => {
    const version = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Catalogue 800',
      request: 'White 800',
      size: { width: 800, height: 800 },
    });

    const rows: ProjectMethodResultRow[] = [
      checkRow(0, 'custom-text-1', {
        failure: { failures: ['not-separated; model-unsure'], subjectRoute: 'local-object-model' },
      }),
      checkRow(1, 'hardware-1', {
        failure: { failures: ['more-than-one-product'], subjectRoute: 'busy-scene' },
      }),
      checkRow(2, 'locker-320-a', {
        failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } },
      }),
      checkRow(3, 'room-1', {
        failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' },
      }),
      checkRow(4, 'locker-420', {
        failure: { failures: ['source-enlargement-required'], sourceSize: { width: 420, height: 420 } },
      }),
      checkRow(5, 'room-2', {
        failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' },
      }),
      checkRow(6, 'locker-525', {
        failure: { failures: ['source-enlargement-required'], sourceSize: { width: 525, height: 639 } },
      }),
      checkRow(7, 'room-3', {
        failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' },
      }),
      checkRow(8, 'hardware-2', {
        failure: { failures: ['more-than-one-product'], subjectRoute: 'busy-scene' },
      }),
      checkRow(9, 'locker-320-b', {
        failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } },
      }),
    ];

    const groups = groupNeedCheckRows(rows, { lookDefinition: version.definition });

    expect(groups.map(group => ({ kind: group.kind, count: group.rows.length, canRetry: group.canRetryWithSettings }))).toEqual([
      { kind: 'would-enlarge', count: 4, canRetry: true },
      { kind: 'busy-background', count: 3, canRetry: false },
      { kind: 'multiple-products', count: 2, canRetry: false },
      { kind: 'outline-uncertain', count: 1, canRetry: false },
    ]);

    expect(groups[0]!.title).toBe(PROJECT_METHOD_NEED_CHECK_GROUPS['would-enlarge'].title);
    expect(groups[0]!.fix).toBe(PROJECT_METHOD_NEED_CHECK_GROUPS['would-enlarge'].fix);
    // 525x639 is closest to 800x800, then 420x420, then the two 320x320 photos in ordinal order.
    expect(groups[0]!.rows.map(row => row.documentRefId)).toEqual([
      'locker-525',
      'locker-420',
      'locker-320-a',
      'locker-320-b',
    ]);
    // Equal-size 2-photo vs 1-photo groups keep their own buckets; a group of one is still a group.
    expect(groups[3]!.rows.map(row => row.documentRefId)).toEqual(['custom-text-1']);
  });

  it('orders post-render check failures by normalized distance from the look limit, matching the CLI', async () => {
    const version = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Studio',
      request: 'White',
    });
    if (version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6 method');
    const residualSpec = version.definition.artifact.checks.find(check => check.metric === 'background-residual');
    const limit = residualSpec && 'maximum' in residualSpec && typeof residualSpec.maximum === 'number' ? residualSpec.maximum : 6;

    const far = checkRow(0, 'far', {
      failure: {
        failures: ['background-residual:outside-method-threshold'],
        checks: [{ metric: 'background-residual', required: true, status: 'fail', value: limit * 2.5 }],
      },
    });
    const near = checkRow(1, 'near', {
      failure: {
        failures: ['background-residual:outside-method-threshold'],
        checks: [{ metric: 'background-residual', required: true, status: 'fail', value: limit * 1.1 }],
      },
    });
    const unmeasured = checkRow(2, 'unmeasured', {
      failure: {
        failures: ['background-residual:measurement-unavailable'],
        checks: [{ metric: 'background-residual', required: true, status: 'unavailable', value: null }],
      },
    });

    expect(needCheckRowDistance(near, { lookDefinition: version.definition })).toBeCloseTo(0.1, 5);
    expect(needCheckRowDistance(far, { lookDefinition: version.definition })).toBeCloseTo(1.5, 5);
    expect(needCheckRowDistance(unmeasured, { lookDefinition: version.definition })).toBeNull();

    const groups = groupNeedCheckRows([far, unmeasured, near], { lookDefinition: version.definition });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.kind).toBe('background-check');
    expect(groups[0]!.rows.map(row => row.documentRefId)).toEqual(['near', 'far', 'unmeasured']);
  });

  it('orders edge-clipped and coverage-refused rows by measured contact or coverage excess and keeps unknown reasons honest', () => {
    const rows: ProjectMethodResultRow[] = [
      checkRow(0, 'clipped-heavy', {
        failure: { failures: ['cropped-at-source-frame'], borderContact: 0.25 },
      }),
      checkRow(1, 'clipped-light', {
        failure: { failures: ['cropped-at-source-frame'], borderContact: 0.04 },
      }),
      checkRow(2, 'unknown-code', {
        failure: { failures: ['future-unrecognized-check'] },
      }),
    ];

    const groups = groupNeedCheckRows(rows);
    expect(groups.map(group => group.kind)).toEqual(['cropped-at-edge', 'other-check']);
    expect(groups[0]!.rows.map(row => row.documentRefId)).toEqual(['clipped-light', 'clipped-heavy']);
    expect(groups[1]!.title).toBe(PROJECT_METHOD_NEED_CHECK_GROUPS['other-check'].title);

    const markAndOverlayGroups = groupNeedCheckRows([
      checkRow(0, 'high-text', { failure: { failures: ['overlay-text'] } }),
      checkRow(1, 'margin-text', { failure: { failures: ['margin-text'] } }),
      checkRow(2, 'low-text', { failure: { failures: ['possible-overlay-text'] } }),
      checkRow(3, 'edge-text', { failure: { failures: ['edge-text-or-marks'] } }),
      checkRow(4, 'missing-logo', { failure: { failures: ['mark-not-found'] } }),
      checkRow(5, 'diff-logo', { failure: { failures: ['logo-differs'] } }),
      checkRow(6, 'uncertain-logo', { failure: { failures: ['logo-uncertain'] } }),
    ]);
    expect(markAndOverlayGroups.map(g => ({ kind: g.kind, title: g.title, canRetry: g.canRetryWithSettings }))).toEqual([
      { kind: 'logo-check', title: PROJECT_METHOD_NEED_CHECK_GROUPS['logo-check'].title, canRetry: true },
      { kind: 'overlay-text', title: PROJECT_METHOD_NEED_CHECK_GROUPS['overlay-text'].title, canRetry: false },
      { kind: 'margin-text', title: PROJECT_METHOD_NEED_CHECK_GROUPS['margin-text'].title, canRetry: false },
      { kind: 'possible-overlay-text', title: PROJECT_METHOD_NEED_CHECK_GROUPS['possible-overlay-text'].title, canRetry: false },
      { kind: 'edge-text-or-marks', title: PROJECT_METHOD_NEED_CHECK_GROUPS['edge-text-or-marks'].title, canRetry: false },
    ]);
    expect(projectMethodReasonText(['logo-differs'])).toBe('Logo differs from the look’s logo.');
    expect(projectMethodReasonText(['logo-uncertain'])).toBe('Couldn’t tell whether this photo has a logo.');
  });

  it('uses plain shop-owner words without technical jargon in every group title and fix', () => {
    const banned = /\b(?:hash|histogram|delta|threshold|outlier|cluster)\b/i;
    for (const entry of Object.values(PROJECT_METHOD_NEED_CHECK_GROUPS)) {
      expect(entry.title).not.toMatch(banned);
      expect(entry.fix).not.toMatch(banned);
    }
  });
});
