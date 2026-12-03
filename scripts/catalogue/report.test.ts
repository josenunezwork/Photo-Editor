import { expect, it } from 'vitest';
import { parseSpec } from './spec';
import { imageSummary, METHOD_EXCEPTION_ACTION_TEXT, methodExceptionReport, nextStep, summary, type ImageRow } from './report';
import { escalateMethodRun } from './methodEscalate';
import type { MethodRunRow } from './methodRun';
import { LIFESTYLE_SOURCE_ACTION, LIFESTYLE_SOURCE_HOLD, LIFESTYLE_SOURCE_TITLE } from './lifestyleSource';
import { METHOD_LOGO_UNSAFE_REASON, METHOD_LOGO_NOT_NATIVE_REASON } from './report';

it('separates a native kept logo advisory from a held non-native logo', () => {
  const base = { sourceSha256: 'a'.repeat(64), originalUnchanged: true, outputs: [] };
  const report = methodExceptionReport('digest', [
    { ...base, source: 'native.png', status: 'written', failures: [], execution: { catalogueLogo: { status: 'kept-unsafe' } } },
    { ...base, source: 'scaled.png', status: 'needs-check', failures: ['logo-kept-not-native'], execution: { catalogueLogo: { status: 'kept-not-native' } } },
  ]);
  expect(report.groups.map(group => group.reason).sort()).toEqual([METHOD_LOGO_UNSAFE_REASON, METHOD_LOGO_NOT_NATIVE_REASON].sort());
  expect(report.exceptions[0]?.advisory).toBe(true);
  expect(report.exceptions[1]?.advisory).toBeUndefined();
});

function row(status: ImageRow['status'], reason = ''): ImageRow {
  return { imageId: 'image-1', listingId: 'sku-1', sourceImage: 'input.jpg', originalFilename: 'input.jpg', imageOrder: 1,
    url: null, listingSnapshotSha256: '', image: { path: 'input.jpg' }, fingerprint: '', sourceSha256: null,
    presentationSpec: parseSpec({ version: 1, background: '#ffffff', sizes: [{ name: 'shop', width: 2000, height: 2000 }], format: 'jpeg', quality: 95,
      framing: { rule: 'centre', margin: 0.075 }, mark: null, filename: '{sku}.{ext}', blockingQc: [] }),
    status, complete: true, outputs: [], exceptions: reason ? [{ imageId: 'image-1', listingId: 'sku-1', sourceImage: 'input.jpg', stage: 'source', reason, blocking: true, evidence: null }] : [],
    marketplace: null, evidenceDirectory: '', timingsMs: { marketplace: 100, format: 10 }, approvedForRelease: false,
    tierVerdicts: { marketplaceCard: 'held', strictNative: 'held' }, feasibilityStatus: 'review-touchup' };
}

it('lists every image status, retained time, reason and remedy without counting total twice', () => {
  const failed = row('error', 'cmyk-unsupported: 4-component JPEG');
  failed.timingsMs.total = 150;
  const report = imageSummary([row('prepared'), row('held', 'segmentation:fail'), failed], 3, 1);
  expect(report).toMatchObject({ schema: 'catalogue-summary-v1', selected: 3, reused: 1, prepared: 1, held: 1, errors: 1, providerRequests: 0 });
  expect(report.rows.map(item => item.elapsedMs)).toEqual([110, 110, 150]);
  expect(report.rows[2]).toMatchObject({ reasons: [{ stage: 'source', reason: 'cmyk-unsupported: 4-component JPEG', blocking: true }], nextStep: expect.stringContaining('colour-managed tool') });
  const text = summary([failed], 1, 0);
  expect(text).toContain('| sku-1 | input.jpg | error | 0.150 |');
  expect(text).toContain('| marketplace | 0.100 |');
  expect(text).not.toContain('| total |');
});

it('provides recovery steps for missing, oversized, corrupt and held images', () => {
  expect(nextStep(row('error', 'ENOENT'))).toContain('relative to --assets');
  expect(nextStep(row('error', 'source-exceeds-32-MiB'))).toContain('smaller local copy');
  expect(nextStep(row('error', 'decode-failed'))).toContain('re-export');
  expect(nextStep(row('error', 'cutout child exited'))).toContain('--resume');
  expect(nextStep(row('held', 'segmentation:fail'))).toContain('--only');
});

it('groups lifestyle holds in Prepare and Method with the same advice and retains the original findings', () => {
  const prepare = { ...row('held', 'segmentation:fail'), holdReason: LIFESTYLE_SOURCE_HOLD } as const;
  const released = { ...row('prepared'), sourceImage: 'released.jpg', approvedForRelease: true };
  const report = imageSummary([prepare, released], 2, 0);
  expect(report).toMatchObject({ held: 1, released: 1, holdGroups: [{
    reason: LIFESTYLE_SOURCE_HOLD, count: 1, photos: ['input.jpg'], recommendedNextStep: LIFESTYLE_SOURCE_ACTION,
  }] });
  expect(report.rows[0]).toMatchObject({ nextStep: LIFESTYLE_SOURCE_ACTION,
    reasons: [{ reason: 'segmentation:fail', blocking: true }] });
  expect(summary([prepare, released], 2, 0)).toContain('## ' + LIFESTYLE_SOURCE_TITLE);
  const method = methodExceptionReport('digest', [{ ...heldRow('not-separated', 1), holdReason: LIFESTYLE_SOURCE_HOLD }]);
  expect(method.groups).toEqual([{
    reason: LIFESTYLE_SOURCE_HOLD, count: 1, photos: ['product-1.png'], recommendedNextStep: 'keep-lifestyle-source',
  }]);
  expect(method.exceptions[0]).toMatchObject({ reason: LIFESTYLE_SOURCE_HOLD, failures: ['not-separated'] });
});

it('groups actual refusal causes separately from unavailable checks and retains secondary evidence', () => {
  const hold = (source: string, ...failures: string[]): MethodRunRow => ({
    source, status: 'needs-check', sourceSha256: 'a'.repeat(64), originalUnchanged: true, failures, outputs: [],
    execution: { checks: [{ metric: 'output-size', required: true, status: 'unavailable', value: null }] },
  });
  const rows = [
    hold('small.png', 'source-enlargement-required'),
    hold('four-locks.png', 'supplied-matte: more-than-one-product'),
    hold('mixed.png', 'source-enlargement-required', 'more-than-one-product'),
    hold('caption.png', 'margin-text'),
    hold('edge.png', 'edge-text-or-marks'),
    hold('stamp.png', 'overlay-text'),
    hold('busy.png', 'not-separated'),
    hold('corrupt.png', 'decode-failed: overlay-text'),
    { ...hold('accepted.png'), status: 'written' as const },
  ];
  const report = methodExceptionReport('digest', rows);
  expect(report.count).toBe(8);
  expect(report.groups).toEqual([
    { reason: 'decode-failed', count: 1, photos: ['corrupt.png'], recommendedNextStep: null },
    { reason: 'edge-text-or-marks', count: 1, photos: ['edge.png'], recommendedNextStep: 'manual-crop' },
    { reason: 'margin-text', count: 1, photos: ['caption.png'], recommendedNextStep: 'review-margin-marks' },
    { reason: 'more-than-one-product', count: 2, photos: ['four-locks.png', 'mixed.png'], recommendedNextStep: 'multi-product' },
    { reason: 'not-separated', count: 1, photos: ['busy.png'], recommendedNextStep: 'unseparable-scene' },
    { reason: 'overlay-text', count: 1, photos: ['stamp.png'], recommendedNextStep: 'engine-overlay-text' },
    { reason: 'source-enlargement-required', count: 1, photos: ['small.png'], recommendedNextStep: 'smaller-frame' },
  ]);
  expect(report.exceptions[2]).toMatchObject({ check: 'more-than-one-product', value: null,
    failures: ['source-enlargement-required', 'more-than-one-product'] });
});

const localReviewHolds = [
  ['mark-not-on-plain-background', 'review-mark'],
  ['detached-ink-islands', 'unseparable-scene'],
  ['mask covers 0.976 of the frame (> 0.85)', 'unseparable-scene'],
  ['mask covers 0.0000 of the frame (< 0.002)', 'unseparable-scene'],
] as const;

const textReviewHolds = [
  ['margin-text', 'review-margin-marks'],
  ['adjacent-text-or-marks', 'manual-crop'],
  ['edge-text-or-marks', 'manual-crop'],
] as const;

function heldRow(reason: string, index: number): MethodRunRow {
  return { source: `product-${index}.png`, status: 'needs-check', sourceSha256: 'a'.repeat(64),
    originalUnchanged: true, failures: [reason], outputs: [] };
}

it.each([
  ...localReviewHolds,
  ...textReviewHolds,
  ['overlay-text', 'engine-overlay-text'],
  ['possible-overlay-text', 'engine-overlay-text'],
  ['zzz-new', null],
] as const)('reports advice for %s', (reason, recommendedNextStep) => {
  const report = methodExceptionReport('digest', [heldRow(reason, 0)]);
  expect(report.exceptions).toMatchObject([{ reason, recommendedNextStep }]);
  expect(report.groups).toMatchObject([{ reason, recommendedNextStep, count: 1, photos: ['product-0.png'] }]);
});

it('explains the default caption policy and directs remaining holds to review', () => {
  const { recommendedNextStep } = methodExceptionReport('digest', [heldRow('margin-text', 0)]).exceptions[0]!;
  expect(recommendedNextStep).not.toBeNull();
  const advice = METHOD_EXCEPTION_ACTION_TEXT[recommendedNextStep!];
  expect(advice).toContain('Run `method margin-marks --in <folder>`');
  expect(advice).toContain('Recurring detached captions are removed by default');
  expect(advice).toContain('or crop by hand.');
  expect(advice).not.toMatch(/--approve-ids|--yes|auto.?approv|approv\w* by default/iu);
});

it.each([false, true])('plans zero engine tasks for holds that need local review (confirmed: %s)', async yes => {
  const holds = [...localReviewHolds, ...textReviewHolds];
  const rows = holds.map(([reason], index) => heldRow(reason, index));
  const { plan, groups, queue } = await escalateMethodRun({ input: 'in', out: 'out',
    method: 'local.look.json', receipt: { methodDigest: 'digest', rows }, perPhotoCapMicros: 410_000, yes });
  expect(groups.map(group => group.recommendedNextStep).sort())
    .toEqual(holds.map(([, step]) => step).sort());
  expect(plan).toBeNull();
  expect(queue).toBeNull();
});

it('groups enlargement holds by the advice that applies to their source dimensions', () => {
  const hold = (source: string, width: number, height: number): MethodRunRow => ({
    source, status: 'needs-check', sourceSha256: 'a'.repeat(64), originalUnchanged: true,
    failures: ['source-enlargement-required'], outputs: [], execution: { source: { width, height } },
  });
  const rows = [hold('small.png', 1000, 999), hold('same.png', 1000, 1000), hold('large.png', 2000, 1000)];
  const report = methodExceptionReport('digest', rows, { width: 1000, height: 1000 });
  expect(report.exceptions.map(exception => exception.recommendedNextStep)).toEqual(['smaller-frame', 'keep-size', 'keep-size']);
  expect(report.groups).toEqual([
    { reason: 'source-enlargement-required', count: 1, photos: ['small.png'], recommendedNextStep: 'smaller-frame' },
    { reason: 'source-enlargement-required', count: 2, photos: ['same.png', 'large.png'], recommendedNextStep: 'keep-size' },
  ]);
  expect(METHOD_EXCEPTION_ACTION_TEXT['keep-size']).toContain('--max-enlargement up to 1.5');
});
