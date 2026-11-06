import { describe, expect, it } from 'vitest';

import { checkMarketplaceImage } from './checker';
import { MARKETPLACE_PROFILES } from './profiles';
import { MARKETPLACE_REPORT_SCHEMA, summarizeReportImages, validateMarketplaceReport, type MarketplaceBatchReportV1, type MarketplaceReportImage } from './report';
import { summarizeSet } from './setSummary';
import { render, scene } from './testFixtures';

const HASH = 'c'.repeat(64);

function report(): MarketplaceBatchReportV1 {
  const rendered = render(scene(80, 80, [{ cx: 40, cy: 40, radius: 20 }], [90, 30, 160]), MARKETPLACE_PROFILES['amazon-main'], { canvas: { width: 160, height: 160 } });
  const check = checkMarketplaceImage({ output: rendered.output, alpha: rendered.alpha, resampledSource: rendered.resampledSource, profiles: [MARKETPLACE_PROFILES['amazon-main']] });
  const images: MarketplaceReportImage[] = [{
    stem: 'disk',
    source: { path: 'in/disk.png', sha256: HASH, width: 80, height: 80, orientation: 1 },
    segmentation: { route: 'alpha-input' },
    outputs: [{ profileId: 'amazon-main', path: 'images/disk.amazon-main.png', format: 'png', presetHash: HASH, metrics: check.metrics, verdict: check.verdicts[0]! }],
    error: null,
    timingsMs: { decode: 1, check: 2 },
  }, {
    stem: 'broken',
    source: { path: 'in/broken.jpg', sha256: HASH, width: 0, height: 0, orientation: 1 },
    segmentation: null,
    outputs: [],
    error: 'CMYK JPEG is not supported',
    timingsMs: {},
  }];
  return {
    schema: MARKETPLACE_REPORT_SCHEMA,
    createdAt: '2026-11-05T12:00:00.000Z',
    run: { profiles: ['amazon-main'], shadowPreset: 'none', format: 'png', walmartMin: null, layoutMode: 'centre', sam: 'none', concurrency: 2, limit: null },
    preset: { canonicalJson: '{}', sha256: HASH },
    toolRevisions: { marketplaceCutout: 'r1' },
    images,
    set: { 'amazon-main': summarizeSet([{ stem: 'disk', presetHash: HASH, metrics: check.metrics }]) },
    summary: summarizeReportImages(images),
  };
}

describe('marketplace report schema', () => {
  it('accepts a well-formed report and survives a JSON round trip', () => {
    const value = report();
    expect(validateMarketplaceReport(value)).toEqual({ ok: true });
    expect(validateMarketplaceReport(JSON.parse(JSON.stringify(value)))).toEqual({ ok: true });
    expect(value.summary).toMatchObject({ images: 2, errors: 1, checked: 1 });
  });

  it('rejects a wrong schema, inconsistent summary counts, a foreign preset hash and a passing drift override', () => {
    const value = JSON.parse(JSON.stringify(report())) as { summary: Record<string, unknown> };
    expect(validateMarketplaceReport({ ...value, schema: 'v0' })).toMatchObject({ ok: false });
    expect(validateMarketplaceReport({ ...value, summary: { ...value.summary, failed: 7 } })).toMatchObject({ ok: false, errors: [expect.stringMatching(/summary.failed/)] });
    const foreign = JSON.parse(JSON.stringify(value));
    foreign.images[0].outputs[0].presetHash = 'd'.repeat(64);
    expect(validateMarketplaceReport(foreign)).toMatchObject({ ok: false, errors: [expect.stringMatching(/differs from the run preset/)] });
    const lying = JSON.parse(JSON.stringify(value));
    lying.images[0].outputs[0].verdict.driftOverride = true;
    lying.images[0].outputs[0].verdict.overall = 'pass';
    expect(validateMarketplaceReport(lying)).toMatchObject({ ok: false });
    const unchecked = JSON.parse(JSON.stringify(value));
    unchecked.images[0].outputs[0].verdict.notChecked = ['text'];
    expect(validateMarketplaceReport(unchecked)).toMatchObject({ ok: false, errors: [expect.stringMatching(/notChecked/)] });
  });
});
