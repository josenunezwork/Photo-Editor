import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { allowedFromBoxes, buildCollateralRegions, ciede2000, collateralEvidenceCrops, collateralEvidenceFact, collateralGateFact, COLLATERAL_GATE_EVIDENCE_THRESHOLDS, COLLATERAL_GATE_MEASUREMENT_ONLY, COLLATERAL_GATE_THRESHOLDS, COLLATERAL_GATE_VERSION, evaluateCollateralGate, srgbToLab, type CollateralGateReport } from './collateralGate';

const W = 200, H = 160, N = W * H;
function textured(): Uint8Array {
  const out = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) { const x = i % W, y = (i - x) / W; out.set([70 + (x * 7 + y * 3) % 40, 90 + (x * 5) % 30, 110 + (y * 11) % 35, 255], i * 4); }
  return out;
}
const source = textured();
function rect(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const m = new Uint8Array(N);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 1;
  return m;
}
const person = rect(30, 20, 80, 150), product = rect(120, 40, 180, 120);
const regions = buildCollateralRegions({ width: W, height: H, people: [person], products: [product] });
function edit(fn: (x: number, y: number, px: Uint8Array, i: number) => void, base: Uint8Array = source): Uint8Array {
  const out = new Uint8Array(base);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) fn(x, y, out, (y * W + x) * 4);
  return out;
}

describe('collateral gate colour science', () => {
  it('matches published CIEDE2000 reference pairs (Sharma et al.)', () => {
    expect(ciede2000(50, 2.6772, -79.7751, 50, 0, -82.7485)).toBeCloseTo(2.0425, 4);
    expect(ciede2000(50, -1, 2, 50, 0, 0)).toBeCloseTo(2.3669, 4);
    expect(ciede2000(60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387)).toBeCloseTo(1.2644, 4);
  });
  it('converts sRGB white and black to the Lab extremes', () => {
    expect(srgbToLab(1, 1, 1)[0]).toBeCloseTo(100, 2);
    expect(srgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 6);
  });
});

describe('collateral gate', () => {
  it('passes an unchanged candidate with every metric at zero', () => {
    const report = evaluateCollateralGate(source, new Uint8Array(source), regions);
    expect(report.flagged).toBe(false);
    expect(report.findings).toEqual([]);
    expect(Object.values(report.metrics).every(v => v === 0)).toBe(true);
    expect(report.evaluated.filter(m => m in COLLATERAL_GATE_THRESHOLDS)).toEqual(['a_task_comparea', 'd_meanshift_max', 'b_tile_max', 'b_face_mean_max', 'c_halo_dL_max']);
    expect(report.evaluated.filter(m => !(m in COLLATERAL_GATE_THRESHOLDS))).toEqual(['p_prot_dC', 'p_metal_absdL', 'w_pale_area', 'f_far_p75', 'h_resid']);
    expect(report.strong).toBe(false); expect(report.evidence).toBe(false);
  });
  it('flags a re-graded (darkened) product at the product', () => {
    const report = evaluateCollateralGate(source, edit((x, y, px, i) => { if (product[y * W + x]) for (let c = 0; c < 3; c++) px[i + c] = Math.round(px[i + c]! * 0.8); }), regions);
    expect(report.flagged).toBe(true);
    expect(report.metrics.d_meanshift_max).toBeGreaterThan(COLLATERAL_GATE_THRESHOLDS.d_meanshift_max);
    const finding = report.findings.find(f => f.metric === 'd_meanshift_max')!;
    expect(finding.box.x).toBeGreaterThanOrEqual(120); expect(finding.box.x + finding.box.width).toBeLessThanOrEqual(180);
  });
  it('flags changed area outside the allowed region and boxes it', () => {
    const report = evaluateCollateralGate(source, edit((x, y, px, i) => { if (x >= 90 && x < 115 && y < 140) px[i] = 250; }), regions);
    expect(report.metrics.a_task_comparea).toBeGreaterThan(COLLATERAL_GATE_THRESHOLDS.a_task_comparea);
    const finding = report.findings.find(f => f.metric === 'a_task_comparea')!;
    expect(finding.box.x).toBeGreaterThanOrEqual(88); expect(finding.box.x + finding.box.width).toBeLessThanOrEqual(117);
  });
  it('does not count change inside the subject edge band', () => {
    const report = evaluateCollateralGate(source, edit((x, y, px, i) => { if (x >= 78 && x < 82 && y >= 30 && y < 140) px[i] = 250; }), regions);
    expect(report.metrics.a_task_comparea).toBe(0);
  });
  it('flags a regenerated head', () => {
    const report = evaluateCollateralGate(source, edit((x, y, px, i) => { if (person[y * W + x] && y < 38) px.set([200, 160, 140], i); }), regions);
    expect(report.metrics.b_face_mean_max).toBeGreaterThan(COLLATERAL_GATE_THRESHOLDS.b_face_mean_max);
    expect(report.findings.some(f => f.metric === 'b_face_mean_max' && f.box.y < 40)).toBe(true);
  });
  it('flags a pale rim just outside the subject', () => {
    const report = evaluateCollateralGate(source, edit((x, y, px, i) => { if (x >= 81 && x < 84 && y >= 40 && y < 120) px.set([250, 250, 250], i); }), regions);
    expect(report.metrics.c_halo_dL_max).toBeGreaterThan(COLLATERAL_GATE_THRESHOLDS.c_halo_dL_max);
    expect(report.flagged).toBe(true);
  });
  it('skips metrics whose regions are absent', () => {
    const report = evaluateCollateralGate(source, edit((_x, _y, px, i) => { px[i] = 255; }), { width: W, height: H, allowed: null, protected: [], faces: [], subjects: null, band: 4 });
    expect(report.evaluated).toEqual([]);
    expect(report.flagged).toBe(false);
  });
  it('derives evidence crops inside the frame and a fact sentence', () => {
    const allowed = allowedFromBoxes([{ x: 10, y: 10, width: 20, height: 20 }], W, H);
    const report = evaluateCollateralGate(source, edit((x, _y, px, i) => { if (x > 100) px[i] = 255; }), { width: W, height: H, allowed, protected: [], faces: [], subjects: null, band: 4 });
    expect(report.flagged).toBe(true);
    const crops = collateralEvidenceCrops(report, W, H);
    expect(crops.length).toBeGreaterThan(0);
    for (const crop of crops) { expect(crop.x).toBeGreaterThanOrEqual(0); expect(crop.y).toBeGreaterThanOrEqual(0); expect(crop.x + crop.width).toBeLessThanOrEqual(W); expect(crop.y + crop.height).toBeLessThanOrEqual(H); expect(crop.width).toBeLessThanOrEqual(512); }
    expect(collateralGateFact(report)).toContain('Host collateral check flagged');
    expect(collateralGateFact(evaluateCollateralGate(source, new Uint8Array(source), regions))).toBe('');
  });
});

/** Every evidence metric raises findings (the default leaves the held-out failures measurement-only). */
const allEvidence = { measurementOnly: [] } as const;
/** The product repainted neutral grey, so the low-chroma metrics see it. */
const neutralSource = edit((x, y, px, i) => { if (product[y * W + x]) { const g = 130 + (x * 3) % 20; px.set([g, g, g], i); } });
const shiftProduct = (k: number) => edit((x, y, px, i) => { if (product[y * W + x]) for (let c = 0; c < 3; c++) px[i + c]! += k; }, neutralSource);
const streak = edit((x, y, px, i) => { if (x >= 88 && x < 112 && y >= 140 && y < 150) px.set([250, 250, 250], i); });

describe('collateral gate v2 tiers', () => {
  it('is version 2 with frozen evidence thresholds and keeps the v1 thresholds', () => {
    expect(COLLATERAL_GATE_VERSION).toBe(2);
    expect(COLLATERAL_GATE_THRESHOLDS).toEqual({ d_meanshift_max: 1.4, a_task_comparea: 0.02, b_tile_max: 16, b_face_mean_max: 7, c_halo_dL_max: 26 });
    expect(COLLATERAL_GATE_EVIDENCE_THRESHOLDS).toEqual({ d_meanshift_max: 0.5, p_prot_dC: 2.0, p_metal_absdL: 1.0, w_pale_area: 2e-4, f_far_p75: 0.5 });
    expect(COLLATERAL_GATE_MEASUREMENT_ONLY).toEqual(['d_meanshift_max', 'p_prot_dC', 'p_metal_absdL', 'f_far_p75']);
  });
  it('grades a product mean shift: 0.69 is evidence, 1.38 evidence, a darkened product strong', () => {
    const small = evaluateCollateralGate(neutralSource, shiftProduct(2), regions, undefined, allEvidence);
    expect(small.metrics.d_meanshift_max).toBeGreaterThan(0.5); expect(small.metrics.d_meanshift_max).toBeLessThan(1.4);
    expect(small.findings.find(f => f.metric === 'd_meanshift_max')?.severity).toBe('evidence');
    expect(small.flagged).toBe(false); expect(small.strong).toBe(false); expect(small.evidence).toBe(true);
    expect(evaluateCollateralGate(neutralSource, shiftProduct(4), regions, undefined, allEvidence).findings.filter(f => f.metric === 'd_meanshift_max').map(f => f.severity)).toEqual(['evidence']);
    const strong = evaluateCollateralGate(source, edit((x, y, px, i) => { if (product[y * W + x]) for (let c = 0; c < 3; c++) px[i + c] = Math.round(px[i + c]! * 0.8); }), regions);
    expect(strong.findings.find(f => f.metric === 'd_meanshift_max')?.severity).toBe('strong');
    expect(strong.flagged).toBe(true); expect(strong.strong).toBe(true);
  });
  it('measures neutral-surface tint and lightness, with findings only when admitted', () => {
    const tinted = edit((x, y, px, i) => { if (product[y * W + x]) { px[i]! += 4; px[i + 1]! += 2; px[i + 2]! -= 8; } }, neutralSource);
    const report = evaluateCollateralGate(neutralSource, tinted, regions, undefined, allEvidence);
    expect(report.metrics.p_prot_dC).toBeGreaterThan(2);
    expect(report.findings.find(f => f.metric === 'p_prot_dC')).toMatchObject({ severity: 'evidence', reason: expect.stringContaining('neutral metal') });
    const lighter = evaluateCollateralGate(neutralSource, shiftProduct(3), regions, undefined, allEvidence);
    expect(lighter.metrics.p_metal_absdL).toBeGreaterThan(1); expect(lighter.metrics.p_prot_dC).toBeLessThan(0.01);
    expect(lighter.findings.find(f => f.metric === 'p_metal_absdL')?.reason).toContain('lighter');
    // Default: p_prot_dC and p_metal_absdL failed the held-out acceptance, so they stay in metrics without findings.
    const shipped = evaluateCollateralGate(neutralSource, tinted, regions);
    expect(shipped.metrics.p_prot_dC).toBe(report.metrics.p_prot_dC);
    expect(shipped.findings.some(f => f.metric === 'p_prot_dC' || f.metric === 'p_metal_absdL')).toBe(false);
  });
  it('boxes a new near-white streak outside protected interiors as evidence', () => {
    const report = evaluateCollateralGate(source, streak, { ...regions, allowed: null });
    expect(report.metrics.w_pale_area).toBeGreaterThan(COLLATERAL_GATE_EVIDENCE_THRESHOLDS.w_pale_area);
    const finding = report.findings.find(f => f.metric === 'w_pale_area')!;
    expect(finding.severity).toBe('evidence');
    expect(finding.box).toEqual({ x: 88, y: 140, width: 24, height: 10 });
    expect(evaluateCollateralGate(source, new Uint8Array(source), regions).metrics.w_pale_area).toBe(0);
  });
  it('measures far-field drift from a global shift and leaves a local edit at zero', () => {
    const drift = evaluateCollateralGate(source, edit((_x, _y, px, i) => { for (let c = 0; c < 3; c++) px[i + c]! += 2; }), regions, undefined, allEvidence);
    expect(drift.metrics.f_far_p75).toBeGreaterThan(0.5);
    const finding = drift.findings.find(f => f.metric === 'f_far_p75')!;
    expect(finding.severity).toBe('evidence'); expect(finding.reason).toContain('full-frame regeneration');
    expect(evaluateCollateralGate(source, shiftProduct(4), regions).metrics.f_far_p75).toBe(0);
  });
  it('exempts a face that overlaps a target box from b_face, and demotes b_face to evidence otherwise', () => {
    const head = edit((x, y, px, i) => { if (person[y * W + x] && y < 38) px.set([200, 160, 140], i); });
    const plain = evaluateCollateralGate(source, head, regions);
    expect(plain.findings.find(f => f.metric === 'b_face_mean_max')?.severity).toBe('evidence');
    const exempt = evaluateCollateralGate(source, head, buildCollateralRegions({ width: W, height: H, people: [person], products: [product], targetBoxes: [{ x: 40, y: 15, width: 30, height: 20 }] }));
    expect(exempt.findings.some(f => f.metric === 'b_face_mean_max')).toBe(false);
    expect(exempt.metrics.b_face_mean_max).toBe(0);
    const elsewhere = evaluateCollateralGate(source, head, buildCollateralRegions({ width: W, height: H, people: [person], products: [product], targetBoxes: [{ x: 120, y: 130, width: 30, height: 20 }] }));
    expect(elsewhere.metrics.b_face_mean_max).toBe(plain.metrics.b_face_mean_max);
  });
  it('measures h_resid on a source-pale rim: kept residue is high, a repaired rim is near zero, never a finding', () => {
    const paleRim = edit((x, y, px, i) => { if (x >= 81 && x < 84 && y >= 40 && y < 120) px.set([200, 200, 200], i); });
    const kept = evaluateCollateralGate(paleRim, new Uint8Array(paleRim), regions), fixed = evaluateCollateralGate(paleRim, source, regions);
    expect(kept.metrics.h_resid).toBeGreaterThan(20); expect(fixed.metrics.h_resid).toBeLessThan(2);
    expect([...kept.findings, ...fixed.findings].some(f => f.metric === 'h_resid')).toBe(false);
  });
});

describe('collateral gate v2 facts and crops', () => {
  const outside = () => evaluateCollateralGate(source, edit((x, y, px, i) => { if (x >= 90 && x < 115 && y < 140) px[i] = 250; }), regions);
  it('keeps the v1 fact sentence byte-identical (golden; the critic coverage lane parses it)', () => {
    expect(collateralGateFact(outside())).toBe('Host collateral check flagged possible damage outside the requested change: changed area of 3723 px outside the region the edit was allowed to touch at x 88-116, y 0-141. Compare source and candidate crops there before accepting.');
    expect(collateralEvidenceFact(outside())).toBe('');
  });
  it('gives an evidence-only report an empty gate fact and a non-empty evidence fact in the same box format', () => {
    const report = evaluateCollateralGate(source, streak, { ...regions, allowed: null });
    expect(report.flagged).toBe(false); expect(report.evidence).toBe(true);
    expect(collateralGateFact(report)).toBe('');
    expect(collateralEvidenceFact(report)).toMatch(/^Host collateral evidence \(weak signals for inspection, not proof of damage\): a new near-white blob appeared .* at x 88-112, y 140-150\./);
  });
  it('lists strong findings only in the gate fact and orders findings and crops strong first', () => {
    // The product's small shift (evidence) is measured before the rim halo (strong); the report still lists strong first.
    const report = evaluateCollateralGate(neutralSource, edit((x, y, px, i) => { if (x >= 81 && x < 84 && y >= 40 && y < 120) px.set([250, 250, 250], i); }, shiftProduct(2)), regions, undefined, allEvidence);
    expect(report.findings[0]!.metric).toBe('c_halo_dL_max');
    expect(report.findings.map(f => f.severity)).toEqual([...report.findings.map(f => f.severity)].sort((a, b) => (a === 'strong' ? 0 : 1) - (b === 'strong' ? 0 : 1)));
    expect(report.findings.some(f => f.metric === 'd_meanshift_max' && f.severity === 'evidence')).toBe(true);
    expect(collateralGateFact(report)).toContain('halo or pale fringe');
    expect(collateralGateFact(report)).not.toContain('near-white blob');
    const box = { x: 10, y: 10, width: 20, height: 20 }, far = { x: 150, y: 120, width: 20, height: 20 };
    const unordered: CollateralGateReport = { ...report, findings: [{ metric: 'w_pale_area', severity: 'evidence', value: 1, threshold: 0, box: far, reason: 'e' }, { metric: 'c_halo_dL_max', severity: 'strong', value: 30, threshold: 26, box, reason: 's' }] };
    expect(collateralEvidenceCrops(unordered, W, H)[0]).toEqual({ x: 0, y: 0, width: 46, height: 46 });
  });
});

describe('collateral gate on saved runs (downsampled to 128 px)', () => {
  const DIR = path.join(__dirname, '__fixtures__', 'collateral-gate');
  const png = async (file: string) => new Uint8Array((await decodePngPixels(fs.readFileSync(file))).data);
  async function fixture(name: string) {
    const labels = await png(path.join(DIR, name, 'products.png')), n = 128 * 128;
    const products = [1, 2, 3, 4].map(k => { const m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = labels[i * 4] === 40 * k ? 1 : 0; return m; });
    return { source: await png(path.join(DIR, name, 'source.png')), regions: buildCollateralRegions({ width: 128, height: 128, products }), side: (s: string) => png(path.join(DIR, name, `${s}.png`)) };
  }
  it('s05: the w28 loser (re-graded mailbox) is strong; the w34 winner is clean', async () => {
    const f = await fixture('s05');
    const loser = evaluateCollateralGate(f.source, await f.side('w28-loser'), f.regions), winner = evaluateCollateralGate(f.source, await f.side('w34-winner'), f.regions);
    expect(loser.flagged).toBe(true); expect(loser.metrics.d_meanshift_max).toBeGreaterThan(5);
    expect(loser.metrics.p_prot_dC).toBeGreaterThan(COLLATERAL_GATE_EVIDENCE_THRESHOLDS.p_prot_dC);
    expect(winner.flagged).toBe(false); expect(winner.evidence).toBe(false);
    expect(winner.metrics.d_meanshift_max).toBeLessThan(0.5); expect(winner.metrics.p_prot_dC).toBeLessThan(1);
  });
  it('s02 (held out from the s05-dominated product thresholds): the w23 loser is strong; the w14 winner is clean', async () => {
    const f = await fixture('s02');
    const loser = evaluateCollateralGate(f.source, await f.side('w23-loser'), f.regions), winner = evaluateCollateralGate(f.source, await f.side('w14-winner'), f.regions);
    expect(loser.flagged).toBe(true); expect(loser.findings.filter(f => f.metric === 'd_meanshift_max').every(f => f.severity === 'strong')).toBe(true);
    expect(winner.flagged).toBe(false); expect(winner.findings).toEqual([]);
  });
});
