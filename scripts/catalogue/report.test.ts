import { expect, it } from 'vitest';
import { parseSpec } from './spec';
import { imageSummary, nextStep, summary, type ImageRow } from './report';

function row(status: ImageRow['status'], reason = ''): ImageRow {
  return { imageId: 'image-1', listingId: 'sku-1', sourceImage: 'input.jpg', originalFilename: 'input.jpg', imageOrder: 1,
    url: null, listingSnapshotSha256: '', image: { path: 'input.jpg' }, fingerprint: '', sourceSha256: null,
    presentationSpec: parseSpec({ version: 1, background: '#ffffff', sizes: [{ name: 'shop', width: 2000, height: 2000 }], format: 'jpeg', quality: 95,
      framing: { rule: 'centre', margin: 0.075 }, mark: null, filename: '{sku}.{ext}', blockingQc: [] }),
    status, complete: true, outputs: [], exceptions: reason ? [{ imageId: 'image-1', listingId: 'sku-1', sourceImage: 'input.jpg', stage: 'source', reason, blocking: true, evidence: null }] : [],
    marketplace: null, evidenceDirectory: '', timingsMs: { marketplace: 100, format: 10 }, approvedForRelease: false };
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
