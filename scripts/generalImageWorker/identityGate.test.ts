import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { buildCollateralRegions } from './collateralGate';
import { evaluateIdentityGate, identityErodeRadius, IDENTITY_GATE_HARD_RULES, IDENTITY_GATE_THRESHOLDS, type IdentityInstance } from './identityGate';

// 128 px synthetic scene written by __fixtures__/identityGate/make-golden.py: a textured blue product with a lettering plate
// (rows 8..72, cols 8..80), a skin-tone person (cols 88..122) and a background; golden.json is identity_score.py's output.
const DIR = path.join(__dirname, '__fixtures__', 'identityGate'), W = 128, H = 128, N = W * H;
const png = async (name: string) => new Uint8Array((await decodePngPixels(fs.readFileSync(path.join(DIR, name + '.png')))).data);
const maskOf = async (name: string) => { const rgba = await png(name), m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = rgba[i * 4]! > 127 ? 1 : 0; return m; };
const golden = JSON.parse(fs.readFileSync(path.join(DIR, 'golden.json'), 'utf8')) as { rows: Record<string, { erode_px: number; frame_de_p95: number; products: Record<string, number | null>; people: Record<string, number | null> }> };
async function scene() {
  const source = await png('source'), product = await maskOf('product'), person = await maskOf('person');
  const instances = (productRole: IdentityInstance['role'] = 'protected'): IdentityInstance[] => [{ kind: 'product', mask: product, id: 'product', role: productRole }, { kind: 'person', mask: person, id: 'person' }];
  return { source, product, person, instances, cand: (name: string) => png('cand-' + name) };
}

describe('identity gate', () => {
  it('passes identical images with every dE at 0', async () => {
    const s = await scene(), r = evaluateIdentityGate({ source: s.source, candidate: await s.cand('identical'), width: W, height: H, instances: s.instances() });
    expect(r.pass).toBe(true); expect(r.failures).toEqual([]);
    expect(r.measured).toEqual(['product-hue', 'product-lettering', 'person-identity']);
    for (const region of [r.metrics.products!, r.metrics.people!]) { expect(region.de_p95).toBe(0); expect(region.de_median).toBe(0); expect(region.de_frac_gt5).toBe(0); expect(region.ssim).toBe(1); }
    expect(r.metrics.frame_de_p95).toBe(0);
  });
  it('fails product-hue on a hue rotation inside the product mask and passes the same rotation outside it', async () => {
    const s = await scene();
    const inside = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue'), width: W, height: H, instances: s.instances() });
    expect(inside.pass).toBe(false); expect(inside.failures).toEqual(['product-hue']);
    expect(inside.metrics.products!.de_p95).toBeGreaterThanOrEqual(IDENTITY_GATE_THRESHOLDS.productHueDeP95);
    const outside = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue-outside'), width: W, height: H, instances: s.instances() });
    expect(outside.pass).toBe(true); expect(outside.metrics.products!.de_p95).toBe(0);
    expect(outside.metrics.frame_de_p95).toBeGreaterThan(0);
  });
  it('exempts a target product from the hue check but still measures its lettering', async () => {
    const s = await scene(), r = evaluateIdentityGate({ source: s.source, candidate: await s.cand('hue'), width: W, height: H, instances: s.instances('target') });
    expect(r.pass).toBe(true); expect(r.failures).not.toContain('product-hue');
    expect(r.metrics.products).toBeNull(); expect(r.measured).not.toContain('product-hue');
    expect(r.metrics.unmeasured['product-hue']).toBe('no protected product mask');
    expect(r.measured).toContain('product-lettering'); expect(r.metrics.lettering!.edge_f1).not.toBeNull();
    const blurred = evaluateIdentityGate({ source: s.source, candidate: await s.cand('lettering-blur'), width: W, height: H, instances: s.instances('target') }, { hardRules: { ...IDENTITY_GATE_HARD_RULES, productLettering: true } });
    expect(blurred.failures).toEqual(['product-lettering']);
  });
  it('measures lettering loss on a blurred plate; the rule is measurement-only, so it fails only when made hard', async () => {
    expect(IDENTITY_GATE_HARD_RULES.productLettering).toBe(false);
    const s = await scene(), candidate = await s.cand('lettering-blur'), input = { source: s.source, candidate, width: W, height: H, instances: s.instances() };
    const measured = evaluateIdentityGate(input);
    expect(measured.metrics.lettering!.edge_f1!).toBeLessThan(IDENTITY_GATE_THRESHOLDS.productLetteringEdgeF1);
    expect(measured.failures).not.toContain('product-lettering');
    expect(evaluateIdentityGate(input, { hardRules: { ...IDENTITY_GATE_HARD_RULES, productLettering: true } }).failures).toContain('product-lettering');
  });
  it('fails person-identity when the person region is swapped', async () => {
    const s = await scene(), r = evaluateIdentityGate({ source: s.source, candidate: await s.cand('person-swap'), width: W, height: H, instances: s.instances() });
    expect(r.failures).toEqual(['person-identity']);
    expect(r.metrics.people!.ssim).toBeLessThan(IDENTITY_GATE_THRESHOLDS.personSsim);
    expect(r.metrics.people!.de_p95).toBeGreaterThanOrEqual(IDENTITY_GATE_THRESHOLDS.personDeP95);
  });
  it('passes with nothing measured when there are no masks, and treats a mask emptied by erosion as unmeasured', async () => {
    const s = await scene(), candidate = await s.cand('person-swap');
    const none = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H });
    expect(none).toMatchObject({ pass: true, failures: [], measured: [] });
    const sliver = new Uint8Array(N); for (let y = 20; y < 100; y++) for (let x = 100; x < 103; x++) sliver[y * W + x] = 1;
    const thin = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H, instances: [{ kind: 'person', mask: sliver }] });
    expect(thin).toMatchObject({ pass: true, failures: [], measured: [] });
    expect(thin.metrics.unmeasured['person-identity']).toBe('protected person region is empty after erosion');
  });
  it('fails a size mismatch as dimensions without throwing', async () => {
    const s = await scene();
    const r = evaluateIdentityGate({ source: s.source, candidate: new Uint8Array(64 * 64 * 4), width: W, height: H, instances: s.instances() });
    expect(r).toMatchObject({ pass: false, failures: ['dimensions'], measured: [] });
    expect(evaluateIdentityGate({ source: s.source, candidate: s.source, width: W, height: H, instances: [{ kind: 'product', mask: new Uint8Array(10) }] }).failures).toEqual(['dimensions']);
    expect(evaluateIdentityGate({ source: s.source, candidate: s.source, width: 0, height: H }).failures).toEqual(['dimensions']);
  });
  it('uses the scorer erosion radius max(2, round(0.004 * max(H, W)))', () => {
    expect(identityErodeRadius(1300, 1300)).toBe(5);
    expect(identityErodeRadius(517, 517)).toBe(2);
    expect(identityErodeRadius(2650, 512)).toBe(11);
    expect(identityErodeRadius(128, 128)).toBe(2);
  });
  it('fails collateral-strong only when collateral regions are passed and a strong a/c finding is present', async () => {
    const s = await scene(), candidate = await s.cand('hue-outside');
    const regions = buildCollateralRegions({ width: W, height: H, people: [s.person], products: [s.product] });
    const r = evaluateIdentityGate({ source: s.source, candidate, width: W, height: H, instances: s.instances(), collateralRegions: regions });
    expect(r.failures).toEqual(['collateral-strong']); expect(r.measured).toContain('collateral-strong');
    expect(r.metrics.collateral!.strong.map(f => f.metric)).toContain('a_task_comparea');
    expect(evaluateIdentityGate({ source: s.source, candidate: await s.cand('identical'), width: W, height: H, instances: s.instances(), collateralRegions: regions }).pass).toBe(true);
  });
  it('matches identity_score.py on the golden fixture (dE within 0.05, ssim and edge_f1 within 0.01)', async () => {
    const s = await scene();
    for (const [name, py] of Object.entries(golden.rows)) {
      const r = evaluateIdentityGate({ source: s.source, candidate: await s.cand(name), width: W, height: H, instances: s.instances() });
      expect(r.metrics.erode_px, name).toBe(py.erode_px);
      expect(Math.abs(r.metrics.frame_de_p95! - py.frame_de_p95), name).toBeLessThanOrEqual(0.05);
      for (const [region, ts] of [[py.products, r.metrics.products!], [py.people, r.metrics.people!]] as const) {
        expect(ts.px, name).toBe(region.px);
        for (const k of ['de_median', 'de_p95'] as const) expect(Math.abs(ts[k] - (region[k] as number)), `${name} ${k}`).toBeLessThanOrEqual(0.05);
        expect(Math.abs(ts.ssim - (region.ssim as number)), `${name} ssim`).toBeLessThanOrEqual(0.01);
        expect(Math.abs(ts.edge_f1! - (region.edge_f1 as number)), `${name} edge_f1`).toBeLessThanOrEqual(0.01);
        expect(ts.text_tiles, `${name} text_tiles`).toBe(region.text_tiles);
      }
    }
  });
});
