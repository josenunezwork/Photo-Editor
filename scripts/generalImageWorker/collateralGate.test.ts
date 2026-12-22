import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { parseGeneralImageCollateralBoxes } from '@/lib/automation/generalImage/collateralFacts';
import { allowedFromBoxes, blurredLab, buildCollateralRegions, ciede2000, collateralEvidenceCrops, collateralEvidenceFact, collateralGateFact, COLLATERAL_GATE_EVIDENCE_THRESHOLDS, COLLATERAL_GATE_MEASUREMENT_ONLY, COLLATERAL_GATE_THRESHOLDS, COLLATERAL_GATE_VERSION, evaluateCollateralGate, srgbToLab, type CollateralGateReport } from './collateralGate';
import { measureCpuMs } from '@/test/cpuBudget';
import { measureRemovalCollateralDraft } from './removalCollateralDraft';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  blendCompositeRepairNearPeople,
  COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD,
  COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD,
  compositeContactSubject,
  compositeQualitySummary,
  inspectCompositeQuality,
  inspectCompositeQualityWithMetrics,
  requestsAddedContactShadow,
} from './compositeQuality';
import { measureGeneralImageDetailRetention } from '@/lib/automation/generalImage/detailRetention';
import type { GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { restoreGenerativeDetail } from './generativeDetailRestoration';
import {
  LOCAL_DETAIL_GUARD_OPT_OUT,
  applyLocalDetailGuard,
  guardGenerativeDetail,
  guardLocalDetail,
} from './localDetailGuard';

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
  it('does no hue-angle work for identical Lab samples', () => {
    const hue = vi.spyOn(Math, 'atan2');
    try {
      expect(ciede2000(50, 2.6772, -79.7751, 50, 2.6772, -79.7751)).toBe(0);
      expect(hue).not.toHaveBeenCalled();
      expect(ciede2000(50, 2.6772, -79.7751, 50, 0, -82.7485)).toBeCloseTo(2.0425, 4);
      expect(hue).toHaveBeenCalledTimes(2);
    } finally {
      hue.mockRestore();
    }
  });
  it('converts sRGB white and black to the Lab extremes', () => {
    expect(srgbToLab(1, 1, 1)[0]).toBeCloseTo(100, 2);
    expect(srgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 6);
  });
  it.each([
    [17, 13, 1, 'b239a21cff567986dc5141632e8b5a4b03a5bcc0c0924a8d6bef82b09c5a4607'],
    [1, 7, 1, '445571c4cf2bada8650b18b361d9c7c3f018bde7afb23b6594980b77cc5733df'],
    [4, 2, 2, 'c52301d0997d7956d755212f68b5b64dffeabc9652170637bf6aa73bc4c48a7b'],
  ] as const)('preserves exact blurred Lab on a %i × %i frame with sigma %i', (width, height, sigma, expected) => {
    const rgba = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * i * 11 + i * 17) % 256);
    const lab = blurredLab(rgba, width, height, sigma);
    const bytes = Buffer.alloc(lab.length * 4);
    lab.forEach((sample, i) => bytes.writeFloatLE(sample, i * 4));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(expected);
  });
});

describe('collateral gate', () => {
  it('passes an unchanged candidate with every metric at zero', () => {
    const report = evaluateCollateralGate(source, new Uint8Array(source), regions);
    expect(report.flagged).toBe(false);
    expect(report.findings).toEqual([]);
    expect(Object.values(report.metrics).every(v => v === 0)).toBe(true);
    expect(report.evaluated.filter(m => m in COLLATERAL_GATE_THRESHOLDS)).toEqual(['a_task_comparea', 'd_meanshift_max', 'b_tile_max', 'b_face_mean_max', 'c_halo_dL_max']);
    expect(report.evaluated.filter(m => !(m in COLLATERAL_GATE_THRESHOLDS))).toEqual(['p_prot_dC', 'p_metal_absdL', 'w_pale_area', 'f_far_p75', 'h_resid', 's_smear', 'g_edge_shift']);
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
  it('skips metrics whose regions are absent (the region-free smear and edge-shift measurements still run)', () => {
    const report = evaluateCollateralGate(source, edit((_x, _y, px, i) => { px[i] = 255; }), { width: W, height: H, allowed: null, protected: [], faces: [], subjects: null, band: 4 });
    expect(report.evaluated).toEqual(['s_smear', 'g_edge_shift']);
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
    expect(COLLATERAL_GATE_EVIDENCE_THRESHOLDS).toEqual({ d_meanshift_max: 0.5, p_prot_dC: 2.0, p_metal_absdL: 1.0, w_pale_area: 2e-4, f_far_p75: 0.5, s_smear: 0.5 });
    expect(COLLATERAL_GATE_MEASUREMENT_ONLY).toEqual(['d_meanshift_max', 'p_prot_dC', 'p_metal_absdL', 'f_far_p75', 's_smear']);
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
  it('formats both facts through the shared sentence the critic coverage reader parses back', () => {
    const box = { x: 10, y: 10, width: 20, height: 20 }, far = { x: 150, y: 120, width: 20, height: 20 };
    const report: CollateralGateReport = { ...outside(), findings: [{ metric: 'c_halo_dL_max', severity: 'strong', value: 30, threshold: 26, box, reason: 's' }, { metric: 'w_pale_area', severity: 'evidence', value: 1, threshold: 0, box: far, reason: 'e' }, { metric: 'a_task_comparea', severity: 'strong', value: 9, threshold: 1, box: far, reason: 'a' }] };
    expect(parseGeneralImageCollateralBoxes(`${collateralGateFact(report)} ${collateralEvidenceFact(report)}`, 'strong')).toEqual([box, far]);
    expect(parseGeneralImageCollateralBoxes(`${collateralGateFact(report)} ${collateralEvidenceFact(report)}`, 'evidence')).toEqual([far]);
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
  it('keeps every pre-smear metric value bit-identical on the saved runs (golden from main before s_smear)', async () => {
    const golden: Record<string, Record<string, number>> = {'s05/w28-loser': {'d_meanshift_max': 9.518746473176218, 'a_task_comparea': 0.22589111328125, 'b_tile_max': 21.03426411233578, 'b_face_mean_max': 0, 'c_halo_dL_max': 0, 'p_prot_dC': 6.471347733856175, 'p_metal_absdL': 8.928570071619855, 'w_pale_area': 0, 'f_far_p75': 0, 'h_resid': 0}, 's05/w34-winner': {'d_meanshift_max': 0.029452059137805374, 'a_task_comparea': 0, 'b_tile_max': 0.30859607311057863, 'b_face_mean_max': 0, 'c_halo_dL_max': 0, 'p_prot_dC': 0.007728251809344735, 'p_metal_absdL': 0.033875858368464414, 'w_pale_area': 0, 'f_far_p75': 0, 'h_resid': 0}, 's02/w23-loser': {'d_meanshift_max': 4.817513211304834, 'a_task_comparea': 0.078369140625, 'b_tile_max': 14.873257637023926, 'b_face_mean_max': 0, 'c_halo_dL_max': 0, 'p_prot_dC': 0, 'p_metal_absdL': 0, 'w_pale_area': 0, 'f_far_p75': 0, 'h_resid': 15.639858459754272}, 's02/w14-winner': {'d_meanshift_max': 2.664140986890208e-05, 'a_task_comparea': 0, 'b_tile_max': 0.00043662074969553306, 'b_face_mean_max': 0, 'c_halo_dL_max': 0.02474705021986523, 'p_prot_dC': 0, 'p_metal_absdL': 0, 'w_pale_area': 0, 'f_far_p75': 0.11894522607326508, 'h_resid': 16.69480644857399}};
    for (const [name, sides] of [['s05', ['w28-loser', 'w34-winner']], ['s02', ['w23-loser', 'w14-winner']]] as const) {
      const f = await fixture(name);
      for (const side of sides) {
        const { metrics } = evaluateCollateralGate(f.source, await f.side(side), f.regions), expected = golden[`${name}/${side}`]!;
        for (const [metric, value] of Object.entries(expected)) expect(metrics[metric as keyof typeof metrics]).toBe(value);
        expect(Object.keys(metrics)).toEqual([...Object.keys(expected), 's_smear', 'g_edge_shift']);
      }
    }
  });
  it('s02 (held out from the s05-dominated product thresholds): the w23 loser is strong; the w14 winner is clean', async () => {
    const f = await fixture('s02');
    const loser = evaluateCollateralGate(f.source, await f.side('w23-loser'), f.regions), winner = evaluateCollateralGate(f.source, await f.side('w14-winner'), f.regions);
    expect(loser.flagged).toBe(true); expect(loser.findings.filter(f => f.metric === 'd_meanshift_max').every(f => f.severity === 'strong')).toBe(true);
    expect(winner.flagged).toBe(false); expect(winner.findings).toEqual([]);
  });
});

/** Deterministic noise for the smear fixtures (mulberry32). */
function noise(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Left half: 3-px cells of random grey 40-220 (texture). Right half: fine bright grain (192-211, under the texture floor). */
function smearSource(w: number, h: number): Uint8Array {
  const rand = noise(7), cells = Array.from({ length: Math.ceil(w / 3) * Math.ceil(h / 3) }, () => 40 + Math.floor(rand() * 181));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = x < w / 2 ? cells[Math.floor(y / 3) * Math.ceil(w / 3) + Math.floor(x / 3)]! : 192 + Math.floor(rand() * 20);
    out.set([v, v, v, 255], (y * w + x) * 4);
  }
  return out;
}
/** 9 x 9 box blur of the rect [x0, x1) x [y0, y1) in place (from the unmodified source). */
function boxBlur(src: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const out = new Uint8Array(src), h = src.length / 4 / w;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) {
    let total = 0, count = 0;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < h && xx < w) { total += src[(yy * w + xx) * 4 + c]!; count++; } }
    out[(y * w + x) * 4 + c] = Math.round(total / count);
  }
  return out;
}
function shift(src: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number, by: number): Uint8Array {
  const out = new Uint8Array(src);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) out[(y * w + x) * 4 + c] = Math.min(255, out[(y * w + x) * 4 + c]! + by);
  return out;
}
const none = (w: number, h: number) => ({ width: w, height: h, allowed: null, protected: [], faces: [], subjects: null, band: 4 });

describe('collateral gate s_smear (texture loss) and g_edge_shift (measurement only)', () => {
  const smearSrc = smearSource(W, H), blurred = boxBlur(smearSrc, W, 20, 40, 80, 100);
  it('scores a blurred textured patch over 0.5, boxes it, and raises a finding only when admitted', () => {
    const shipped = evaluateCollateralGate(smearSrc, blurred, none(W, H));
    expect(shipped.metrics.s_smear).toBeGreaterThan(0.5);
    expect(shipped.findings.some(f => f.metric === 's_smear')).toBe(false);
    const admitted = evaluateCollateralGate(smearSrc, blurred, none(W, H), undefined, allEvidence);
    expect(admitted.metrics.s_smear).toBe(shipped.metrics.s_smear);
    const finding = admitted.findings.find(f => f.metric === 's_smear')!;
    expect(finding).toMatchObject({ severity: 'evidence', threshold: COLLATERAL_GATE_EVIDENCE_THRESHOLDS.s_smear, reason: expect.stringContaining('blurred or smeared') });
    expect(finding.box.x).toBeLessThanOrEqual(20); expect(finding.box.y).toBeLessThanOrEqual(40);
    expect(finding.box.x + finding.box.width).toBeGreaterThanOrEqual(80); expect(finding.box.y + finding.box.height).toBeGreaterThanOrEqual(100);
    expect(finding.box.x + finding.box.width).toBeLessThanOrEqual(90);
    expect(admitted.flagged).toBe(false); expect(admitted.strong).toBe(false);
  });
  it('gives an identical candidate 0 on both metrics', () => {
    const report = evaluateCollateralGate(smearSrc, new Uint8Array(smearSrc), none(W, H));
    expect(report.metrics.s_smear).toBe(0); expect(report.metrics.g_edge_shift).toBe(0);
  });
  it('keeps a brightness shift that keeps the texture under 0.1, and ignores untextured change (the texture mask)', () => {
    // A brightened textured patch, and brightened fine grain that clips to white: the grain's gradients are all lost, but
    // they sit under the frame's texture floor, so that component has no textured pixels and scores 0.
    const brighter = shift(shift(smearSrc, W, 20, 40, 80, 100, 35), W, 105, 10, 195, 150, 80);
    const report = evaluateCollateralGate(smearSrc, brighter, none(W, H));
    expect(report.metrics.s_smear).toBeLessThan(0.1)
  });
  it('ignores a changed component below 0.1% of the frame and down-weights one with under 2000 textured pixels', () => {
    // The same 10 x 10 smear: about 300 px once dilated, over the floor of a 200 x 160 frame (32 px) but under 1200 x 600's (720 px).
    const small = evaluateCollateralGate(smearSrc, boxBlur(smearSrc, W, 20, 40, 30, 50), none(W, H)).metrics.s_smear;
    expect(small).toBeGreaterThan(0); expect(small).toBeLessThan(0.2);
    const big = 600, src = smearSource(big * 2, big);
    const tiny = evaluateCollateralGate(src, boxBlur(src, big * 2, 100, 100, 110, 110), none(big * 2, big));
    expect(tiny.metrics.s_smear).toBe(0);
    expect(evaluateCollateralGate(src, boxBlur(src, big * 2, 100, 100, 160, 160), none(big * 2, big)).metrics.s_smear).toBeGreaterThan(0.5);
  }, 30000);
  it('excludes a protected interior', () => {
    const covered = buildCollateralRegions({ width: W, height: H, products: [rect(8, 28, 92, 112)] });
    expect(evaluateCollateralGate(smearSrc, blurred, covered).metrics.s_smear).toBe(0);
  });
  it('measures g_edge_shift: 0 for identical edges (recoloured inside), over 0 for a translated edge, never a finding', () => {
    const flat = new Uint8Array(N * 4);
    const bar = (x0: number, value: number) => { const out = new Uint8Array(N * 4); for (let i = 0; i < N; i++) { const x = i % W; const v = x >= x0 && x < x0 + 30 ? value : 180; out.set([v, v, v, 255], i * 4); } return out; };
    flat.set(bar(60, 40));
    expect(evaluateCollateralGate(flat, new Uint8Array(flat), none(W, H)).metrics.g_edge_shift).toBe(0);
    // Recoloured with the edges in place: at most the sub-pixel jitter of non-maximum suppression on a new contrast.
    const same = evaluateCollateralGate(flat, bar(60, 90), none(W, H), undefined, allEvidence);
    expect(same.changedFraction).toBeGreaterThan(0);
    expect(same.metrics.g_edge_shift).toBeLessThanOrEqual(0.5);
    const moved = evaluateCollateralGate(flat, bar(66, 40), none(W, H), undefined, allEvidence);
    expect(moved.metrics.g_edge_shift).toBeGreaterThan(2);
    expect([...same.findings, ...moved.findings].some(f => f.metric === 'g_edge_shift')).toBe(false);
    // With a person mask, only components touching it count.
    const elsewhere = buildCollateralRegions({ width: W, height: H, people: [rect(150, 20, 190, 150)] });
    expect(evaluateCollateralGate(flat, bar(66, 40), elsewhere).metrics.g_edge_shift).toBe(0);
  });
});

describe('removalCollateralDraft', () => {
// Synthetic, deterministic scenes: a removal zone (x 100..399, y 180..339) on wood grain with a pale cable bar as the
// soft-zone core. Pixel writers fill the source and reply; the reply equals the source outside the zone.
const W = 512, H = 512, P = W * H;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

// Precompute shared 512x512 ground buffers once at module scope so tests clone via Uint8Array.from instead of
// recomputing trig/grain and allocating short-lived RGB arrays per pixel.
const WOOD_BASE = new Uint8Array(P * 4);
const GREY_BASE = new Uint8Array(P * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4;
    const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
    const g = 28 * Math.sin(y / 3 + Math.sin(x / 40) * 2) + (hash % 31) - 15;
    WOOD_BASE[at] = clamp(120 + g);
    WOOD_BASE[at + 1] = clamp(72 + g * 0.6);
    WOOD_BASE[at + 2] = clamp(40 + g * 0.3);
    WOOD_BASE[at + 3] = 255;
    const gv = clamp(150 + g / 4);
    GREY_BASE[at] = gv;
    GREY_BASE[at + 1] = gv;
    GREY_BASE[at + 2] = gv;
    GREY_BASE[at + 3] = 255;
  }
}

const WOOD_BASE_SHA256 = '0466ce019e635538aa8b1bd1888644b6ff671d296b199bd9679eb2256befe999';

const putRgb = (buf: Uint8Array, at: number, r: number, g: number, b: number) => {
  buf[at] = r; buf[at + 1] = g; buf[at + 2] = b; buf[at + 3] = 255;
};
const copyPx = (from: Uint8Array, to: Uint8Array, at: number) => {
  to[at] = from[at]!; to[at + 1] = from[at + 1]!; to[at + 2] = from[at + 2]!; to[at + 3] = 255;
};
const inZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;
const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
const inCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
const putCup = (buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
  putRgb(buf, at, clamp((200 + (x - 430) / 10) * light), clamp((190 + (y - 260) / 10) * light), clamp(172 * light));
};

type PixelWriter = (buf: Uint8Array, at: number, x: number, y: number) => void;

const STANDARD_ZONE = new Uint8Array(P * 4);
const STANDARD_CORE = new Uint8Array(P);
const STANDARD_LOCK_WRITTEN = new Uint8Array(P * 4);
const STANDARD_LOCK_BAR_ONLY = new Uint8Array(P * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4;
    if (inZone(x, y)) {
      STANDARD_ZONE[at + 3] = 255;
      STANDARD_LOCK_WRITTEN[at + 3] = 255;
      if (bar(x, y)) STANDARD_LOCK_BAR_ONLY[at + 3] = 255;
    }
    if (bar(x, y)) STANDARD_CORE[i] = 255;
  }
}

function measure(
  source: PixelWriter,
  reply: PixelWriter,
  options: { written?: boolean; softZone?: boolean; base?: Uint8Array } = {},
) {
  const src = options.base ? Uint8Array.from(options.base) : new Uint8Array(P * 4);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) source(src, (row + x) * 4, x, y);
  }
  const out = Uint8Array.from(src);
  for (let y = 180; y < 340; y++) {
    const row = y * W;
    for (let x = 100; x < 400; x++) reply(out, (row + x) * 4, x, y);
  }
  const lock = options.written === false ? STANDARD_LOCK_BAR_ONLY : STANDARD_LOCK_WRITTEN;
  const before = [Uint8Array.from(src), Uint8Array.from(out)];
  const report = measureRemovalCollateralDraft(
    src, out, STANDARD_ZONE, lock, W, H,
    options.softZone === false ? null : { core: STANDARD_CORE, protectedPixels: new Uint8Array(P) },
  );
  // Byte comparison: toEqual walks a 1 MiB typed array element by element (about 2.8 s each, most of this file's time).
  expect(Buffer.compare(src, before[0]!)).toBe(0);
  expect(Buffer.compare(out, before[1]!)).toBe(0);
  return report;
}

const cupSource: PixelWriter = (buf, at, x, y) => {
  if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
  else if (inCup(x, y)) putCup(buf, at, x, y);
};

// These tests are long synchronous pixel loops: give the worker's event loop a turn between them, or the runner's
// task updates time out on a loaded machine and the run exits non-zero with every test green.
afterEach(() => new Promise<void>(resolve => { setImmediate(resolve); }));

describe('measureRemovalCollateralDraft', () => {
  it('pins the precomputed wood base buffer to the exact original pixel formula', () => {
    expect(createHash('sha256').update(WOOD_BASE).digest('hex')).toBe(WOOD_BASE_SHA256);
  });

  it('refuses the cup the zone cuts when the reply repaints it in the wood colour', () => {
    const report = measure(cupSource, (buf, at, x, y) => {
      if (inCup(x, y)) putRgb(buf, at, 120, 72, 40);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE });
    expect(report).not.toBeNull();
    expect(report!.erased).toBe(1);
    expect(report!.regions.find(region => region.erased)!.kind).toBe('recoloured');
  });

  it('measures nothing when the reply keeps the cup and only removes the bar', () => {
    expect(measure(cupSource, (buf, at, x, y) => {
      if (inCup(x, y)) putCup(buf, at, x, y);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE })).toBeNull();
  });

  it('a luminance-only change of the cup (a shadow lifted off it) is no loss', () => {
    const shaded: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putCup(buf, at, x, y, 0.6);
    };
    expect(measure(shaded, (buf, at, x, y) => {
      if (inCup(x, y)) putCup(buf, at, x, y);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE })).toBeNull();
  });

  it('judges only written pixels, and does not run without a soft zone', () => {
    const erased: PixelWriter = (buf, at, x, y) => {
      if (inCup(x, y)) putRgb(buf, at, 120, 72, 40);
      else copyPx(WOOD_BASE, buf, at);
    };
    expect(measure(cupSource, erased, { base: WOOD_BASE, written: false })).toBeNull();
    expect(measure(cupSource, erased, { base: WOOD_BASE, softZone: false })).toBeNull();
  });

  // A dark contact strip at the cup's foot, where the cup meets the wood, running past the zone edge.
  const strip = (x: number, y: number) => y >= 330 && y < 345 && x >= 250 && x < 470;
  const footCup = (x: number, y: number) => x >= 360 && x < 480 && y >= 290 && y < 330;
  it('refuses a reply that lifted the contact strip where a kept cup meets the wood', () => {
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (strip(x, y)) putRgb(buf, at, 12, 9, 6);
      else if (footCup(x, y)) putCup(buf, at, x, y);
    };
    const report = measure(source, (buf, at, x, y) => {
      if (footCup(x, y)) putCup(buf, at, x, y);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE });
    expect(report).not.toBeNull();
    expect(report!.regions.find(region => region.erased)?.kind).toBe('contact');
  });

  it('accepts the same dark strip lifted where only wood meets it (a cast shadow, not a contact)', () => {
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (strip(x, y)) putRgb(buf, at, 12, 9, 6);
    };
    const report = measure(source, (buf, at) => copyPx(WOOD_BASE, buf, at), { base: WOOD_BASE });
    expect(report?.erased ?? 0).toBe(0);
  });

  // Review (sonnet) round 1, finding 5: a 12 MP frame with a phase-shifted stripe zone of 7.7 MP.
  it('bounds the cost on a 12 MP frame (zone box averaged down to 1.6 MP)', { timeout: 60_000 }, () => {
    const w = 4096, h = 3072, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
    for (let y = 0; y < h; y++) {
      const yZone = y > 400 && y < 2600;
      const yCore = yZone && y > 1400 && y < 1450;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x, at = i * 4;
        const z = yZone && x > 300 && x < 3800;
        const srcRed = Math.floor(x / 12) % 2 !== 0;
        const sr = srcRed ? 200 : 235, sg = srcRed ? 60 : 215, sb = srcRed ? 60 : 180;
        src[at] = sr; src[at + 1] = sg; src[at + 2] = sb; src[at + 3] = 255;
        if (z) {
          const outRed = Math.floor((x + 6) / 12) % 2 !== 0;
          out[at] = outRed ? 200 : 235; out[at + 1] = outRed ? 60 : 215; out[at + 2] = outRed ? 60 : 180; out[at + 3] = 255;
          zone[at + 3] = 255;
          if (yCore && x < 3000) core[i] = 255;
        } else {
          out[at] = sr; out[at + 1] = sg; out[at + 2] = sb; out[at + 3] = 255;
        }
      }
    }
    const softZone = { core, protectedPixels: new Uint8Array(p) };
    // Thread CPU time, best of two: synchronous single-threaded work without OS scheduling jitter under load.
    let elapsed = Infinity;
    let report = null as ReturnType<typeof measureRemovalCollateralDraft> | null;
    for (let run = 0; run < 2; run++) {
      const measured = measureCpuMs(() => measureRemovalCollateralDraft(src, out, zone, zone, w, h, softZone));
      report = measured.result;
      elapsed = Math.min(elapsed, measured.cpuMs);
    }
    console.log(`12 MP measure: ${Math.round(elapsed)} ms CPU`);
    expect(report?.erased ?? 0).toBe(0);
    expect(elapsed).toBeLessThan(process.env.CI ? 3200 : 2000);
  });
});

// Known limits (module note), pinned so a change in them is seen. Review (sonnet) round 1, findings 2 to 4.
describe('measureRemovalCollateralDraft known limits', () => {
  const inSideCup = (x: number, y: number) => Math.hypot(x - 430, y - 260) < 70;
  for (const [name, base, writeColour] of [
    ['grey cup on a grey counter', GREY_BASE, (buf: Uint8Array, at: number, x: number, y: number) =>
      putRgb(buf, at, Math.round(210 + (x - 430) / 10), Math.round(210 + (y - 260) / 10), 210)],
    ['black bowl on wood', WOOD_BASE, (buf: Uint8Array, at: number) => putRgb(buf, at, 16, 14, 14)],
  ] as const) {
    it(`does not protect a ${name} (brightness-only or dark neighbour)`, () => {
      const report = measure((buf, at, x, y) => {
        if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (inSideCup(x, y)) writeColour(buf, at, x, y);
      }, (buf, at) => copyPx(base, buf, at), { base });
      expect(report?.erased ?? 0).toBe(0);
    });
  }

  it('refuses a near-black target shadow lifted where it touches a kept mat (read as the mat\'s contact strip)', () => {
    const mat = (x: number, y: number) => x >= 380 && y >= 150 && y < 400, strip = (x: number, y: number) => x >= 340 && x < 380 && y >= 150 && y < 400;
    const report = measure((buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
      else if (strip(x, y)) putRgb(buf, at, 12, 9, 6);
    }, (buf, at, x, y) => {
      if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
      else copyPx(WOOD_BASE, buf, at);
    }, { base: WOOD_BASE });
    expect(report?.regions.find(region => region.erased)?.kind).toBe('contact');
  });

  it('refuses a strong sun stripe (+80) the reply removes (read as a recoloured piece)', () => {
    const stripe = (x: number, y: number) => Math.abs(y - 200 - (x - 100) * 0.3) < 14;
    const report = measure((buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (stripe(x, y)) putRgb(buf, at, clamp(WOOD_BASE[at]! + 80), clamp(WOOD_BASE[at + 1]! + 80), clamp(WOOD_BASE[at + 2]! + 80));
    }, (buf, at) => copyPx(WOOD_BASE, buf, at), { base: WOOD_BASE });
    expect(report?.regions.find(region => region.erased)?.kind).toBe('recoloured');
  });
});

// Review (fable) round 2, third pass: a neighbour that shares a colour with a banded ground. Horizontal bands 32 px high
// (period 64), red and a pale colour; a cup within 0.2 of the pale colour, cut by the zone's right edge.
describe('measureRemovalCollateralDraft neighbour sharing a colour with a banded ground', () => {
  const putBand = (buf: Uint8Array, at: number, y: number, pale: readonly [number, number, number], shift: number) => {
    if (Math.floor((y + shift) / 32) % 2 !== 0) putRgb(buf, at, 200, 60, 60);
    else putRgb(buf, at, pale[0], pale[1], pale[2]);
  };
  for (const [name, pale, colour] of [
    ['pale cup on red and beige bands', [235, 215, 180] as const, [200, 190, 172] as const],
    ['white mug on red and white bands', [228, 226, 220] as const, [240, 238, 232] as const],
    ['cream cup on red and beige bands', [235, 215, 180] as const, [225, 200, 150] as const],
  ] as const) {
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putRgb(buf, at, colour[0], colour[1], colour[2]);
      else putBand(buf, at, y, pale, 0);
    };
    const bands = (shift: number): PixelWriter => (buf, at, _x, y) => putBand(buf, at, y, pale, shift);
    for (const shift of [0, 8]) {
      it(`refuses the ${name} erased, the bands ${shift} px out of phase`, () => {
        expect(measure(source, bands(shift))?.erased ?? 0).toBeGreaterThanOrEqual(1);
      });
    }
    it(`known limit: does not protect the ${name} erased with the bands a quarter period (16 px) out of phase`, () => {
      const report = measure(source, bands(16));
      expect(report?.erased).toBe(0);
      // The piece over the cup's footprint is read as moved: the shifted band holds its colour and puts it on new pixels.
      expect(report!.regions.filter(region => region.continuesOut >= 256 && region.held >= 0.25 && region.moved >= 0.25).length).toBeGreaterThanOrEqual(3);
    });
    // The whole window, on this check alone: 1 = erasure refused, 0 = let through. It runs from a quarter to just over
    // half a period (16 to 36 px of 64), exact inversion (32 px) included, with a second narrow gap at 5 px.
    it(`known limit: does not protect the ${name} erased from a quarter to just over half a period out of phase, or at 5 px`, { timeout: 60_000 }, () => {
      const seen = [2, 5, 12, 16, 24, 32, 36, 40, 48].map(shift => `${shift}:${Math.min(1, measure(source, bands(shift))?.erased ?? 0)}`).join(' ');
      expect(seen).toBe('2:1 5:0 12:1 16:0 24:0 32:0 36:0 40:1 48:1');
    });
    // A fix of the limit above must flip this one too: the reply is right and is refused (one paid reply, no wrong pixel).
    it(`known limit: refuses the ${name} kept with the bands a quarter period out of phase (the edge band reads as erased)`, () => {
      expect(measure(source, (buf, at, x, y) => {
        if (inCup(x, y)) putRgb(buf, at, colour[0], colour[1], colour[2]);
        else putBand(buf, at, y, pale, 16);
      })?.erased).toBe(1);
    });
  }
});

// Review (fable) round 2: the measure itself refuses these (the composer test covers them end to end).
describe('measureRemovalCollateralDraft per-piece judgement', () => {
  const mat = (x: number, y: number) => x >= 352 && y >= 120 && y < 420;
  const matScene: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
  };
  for (const [from, to] of [[352, 400], [360, 388], [370, 386], [372, 386], [374, 386]] as const) {
    it(`refuses a strip x ${from}..${to - 1} bitten out of a kept mat (its colour is put nowhere new)`, () => {
      const bite = (x: number, y: number) => x >= from && x < to && y >= 200 && y < 320;
      expect(measure(matScene, (buf, at, x, y) => {
        if (mat(x, y) && !bite(x, y)) putRgb(buf, at, 200, 190, 172);
        else copyPx(WOOD_BASE, buf, at);
      }, { base: WOOD_BASE })?.erased ?? 0).toBeGreaterThanOrEqual(1);
    });
  }
  const crumb = (x: number, y: number) => y >= 300 && y < 320 && x >= 120 && x < 260 && Math.floor((x - 120) / 20) % 2 === 0;
  it('refuses a pale cup erased beside four erased crumbs', () => {
    expect(measure((buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putCup(buf, at, x, y);
      else if (crumb(x, y)) putRgb(buf, at, 70, 110, 60);
    }, (buf, at) => copyPx(WOOD_BASE, buf, at), { base: WOOD_BASE })?.erased ?? 0).toBeGreaterThanOrEqual(1);
  });
});

// Review (fable) round 2, finding 2: on a large frame the right and bottom frame edges count whatever the box's width.
describe('measureRemovalCollateralDraft large-frame edges', () => {
  function big(w: number, zx0: number, cupX: number, edge: 'left' | 'right') {
    const h = 3000, p = w * h, src = new Uint8Array(p * 4), out = new Uint8Array(p * 4), zone = new Uint8Array(p * 4), core = new Uint8Array(p);
    const zx1 = edge === 'left' ? 2200 : w;
    const barX0 = edge === 'right' ? zx0 + 300 : zx0 + 600;
    const barX1 = edge === 'right' ? zx1 - 600 : zx1 - 300;
    for (let y = 0; y < h; y++) {
      const yZone = y >= 600 && y < 2000;
      const yBar = y >= 1280 && y < 1330;
      const dy = y - 1300, dy2 = dy * dy;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x, at = i * 4;
        const z = yZone && x >= zx0 && x < zx1;
        const isBar = yBar && x >= barX0 && x < barX1;
        let sr = 120, sg = 72, sb = 40;
        if (isBar) { sr = 232; sg = 230; sb = 226; }
        else {
          const dx = x - cupX;
          if (dx * dx + dy2 < 90_000) { sr = 200; sg = 190; sb = 172; }
        }
        src[at] = sr; src[at + 1] = sg; src[at + 2] = sb; src[at + 3] = 255;
        if (z) {
          out[at] = 120; out[at + 1] = 72; out[at + 2] = 40; out[at + 3] = 255;
          zone[at + 3] = 255;
        } else {
          out[at] = sr; out[at + 1] = sg; out[at + 2] = sb; out[at + 3] = 255;
        }
        if (isBar) core[i] = 255;
      }
    }
    return measureRemovalCollateralDraft(src, out, zone, zone, w, h, { core, protectedPixels: new Uint8Array(p) });
  }
  for (const [w, zx0] of [[4000, 1800], [4000, 1801], [4001, 1801]] as const) {
    it(`refuses a cup cut by the right frame edge, erased (${w} wide, zone from x ${zx0})`, { timeout: 30_000 }, () => {
      expect(big(w, zx0, w - 1, 'right')?.erased ?? 0).toBeGreaterThanOrEqual(1);
    });
  }
  it('refuses a cup cut by the left frame edge, erased', { timeout: 30_000 }, () => {
    expect(big(4001, 0, 0, 'left')?.erased ?? 0).toBeGreaterThanOrEqual(1);
  });
});
});

describe('compositeQuality', () => {
  const width = 220, height = 180;
  const base = (x: number) => 130 - Math.floor(x / 9);

  function scene() {
    const subject = new Uint8Array(width * height);
    const person = new Uint8Array(width * height);
    const source = new Uint8Array(width * height * 4);
    const candidate = new Uint8Array(source.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const product = x >= 20 && x < 158 && y >= 20 && y <= base(x);
      const trousers = x >= 176 && x < 193 && y >= 63 && y < 155;
      subject[p] = product ? 255 : 0;
      person[p] = trousers ? 255 : 0;
      const v = product ? 70 : trousers ? 48 : 170;
      const d = y - base(x);
      const edited = product ? v + 15 : !trousers && x >= 20 && x < 158 && d > 0 ? Math.round(v - 34 * Math.exp(-d / 11)) : v;
      source.set([v, v, v, 193], p * 4);
      candidate.set([edited, edited, edited, 193], p * 4);
    }
    return { frame: { width, height, source, candidate }, subject, person };
  }

  describe('composite inspection', () => {
    it('checks for a new contact shadow only when the directions call for one', () => {
      const goal = 'Make the blue lockers feel grounded on the warehouse floor. Add a subtle contact shadow and match the room lighting without changing anything else.';
      expect(requestsAddedContactShadow(goal, [])).toBe(true);
      expect(requestsAddedContactShadow(goal, ['Without adding a contact shadow, match the room lighting.'])).toBe(false);
      expect(requestsAddedContactShadow('Match the room lighting without adding a contact shadow.', [])).toBe(false);
      expect(requestsAddedContactShadow('Match the room lighting.', [])).toBe(false);
    });

    it('points the critic to the floor when a requested contact shadow is absent from an otherwise relit photo', () => {
      const { frame, subject, person } = scene();
      const inspect = () => inspectCompositeQuality(frame, subject, [person], { expectAddedContactShadow: true });
      expect(inspect()).toEqual([]);
      for (let i = 0; i < subject.length; i++) {
        if (!subject[i]) frame.candidate.set(frame.source.subarray(i * 4, i * 4 + 4), i * 4);
      }
      expect(inspect()).toContainEqual(expect.objectContaining({
        kind: 'base-seam', reason: 'no visible added contact shadow on the floor below the subject',
        box: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
      }));
      expect(inspectCompositeQuality(frame, subject, [person])).toEqual([]);
      const srcPixels = encodeGeneralImagePixels(width, height, frame.source)!;
      const candidatePixels = encodeGeneralImagePixels(width, height, frame.candidate)!;
      const summary = compositeQualitySummary('Relit the lockers.', srcPixels, candidatePixels, subject, [person], { expectAddedContactShadow: true });
      expect(summary).toContain('no visible added contact shadow');
      expect(parseGeneralImageCollateralBoxes(summary, 'composite')).toHaveLength(1);
    });

    it('finds the cabinet seam even when the comparison target also covers the floor', () => {
      const { frame, subject, person } = scene();
      const source = encodeGeneralImagePixels(width, height, frame.source)!;
      const union = subject.slice();
      union.fill(255, 110 * width);
      expect(compositeContactSubject(source, [{ id: 'combined', mask: union }, { id: 'cabinet', mask: subject }], [person]))
        .toBe('cabinet');
    });

    it('finds a gap in an otherwise continuous diagonal contact shadow', () => {
      const { frame, subject, person } = scene();
      expect(inspectCompositeQuality(frame, subject, [person])).toEqual([]);
      for (let x = 75; x < 103; x++) for (let y = base(x) + 1; y < base(x) + 15; y++) {
        const p = (y * width + x) * 4;
        frame.candidate.set(frame.source.subarray(p, p + 4), p);
      }
      const finding = inspectCompositeQuality(frame, subject, [person]).find(item => item.kind === 'base-seam');
      expect(finding).toMatchObject({ box: { x: expect.any(Number), y: expect.any(Number) } });
      expect(finding!.box.x).toBeGreaterThan(60);
      expect(finding!.box.x).toBeLessThan(103);
    });

    it('locates inconsistent relighting on one panel and accepts a smooth gradient', () => {
      const { frame, subject, person } = scene();
      for (let y = 55; y < 73; y++) for (let x = 88; x < 105; x++) frame.candidate.set([70, 70, 70], (y * width + x) * 4);
      const finding = inspectCompositeQuality(frame, subject, [person]).find(item => item.kind === 'panel-blotch');
      expect(finding?.strength).toBeGreaterThan(10);
      expect(finding?.box).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
      const srcPixels = encodeGeneralImagePixels(width, height, frame.source)!;
      const candidatePixels = encodeGeneralImagePixels(width, height, frame.candidate)!;
      expect(parseGeneralImageCollateralBoxes(compositeQualitySummary('Relit the panel.', srcPixels, candidatePixels, subject, [person]), 'composite')).toContainEqual(finding?.box);
      for (let p = 0; p < subject.length; p++) {
        if (!subject[p]) continue;
        const value = 75 + Math.round((p % width) / 10);
        frame.candidate.set([value, value, value], p * 4);
      }
      expect(inspectCompositeQuality(frame, subject, [person]).some(item => item.kind === 'panel-blotch')).toBe(false);
    });

    it('recognizes an untreated patch at the outer edge of the same panel', () => {
      const { frame, subject, person } = scene();
      for (let y = 56; y < 78; y++) for (let x = 145; x < 158; x++) {
        const p = y * width + x;
        subject[p] = 0;
        frame.candidate.set([70, 70, 70], p * 4);
      }
      const finding = inspectCompositeQuality(frame, subject, [person]).find(item => item.kind === 'panel-blotch');
      expect(finding?.strength).toBeGreaterThan(10);
      expect(finding!.box.x).toBeGreaterThan(120);
    });

    it('detects a new pale cuff rim even with every person pixel intact and blends it into the surrounding floor', () => {
      const { frame, person } = scene();
      const mask = new Uint8Array(frame.source.length);
      for (let y = 159; y < height; y++) for (let x = 161; x < 204; x++) {
        const p = (y * width + x) * 4;
        frame.candidate.set([111, 111, 111, 193], p);
        mask[p + 3] = 255;
      }
      const finding = inspectCompositeQuality(frame, null, [person])[0];
      expect(finding).toMatchObject({ kind: 'person-halo' });
      expect(finding!.box.y).toBeGreaterThan(145);
      const pixels = (rgba: Uint8Array) => encodeGeneralImagePixels(width, height, rgba)!;
      const output = decodeGeneralImagePixels(blendCompositeRepairNearPeople(pixels(frame.source), pixels(frame.candidate), pixels(mask), [person]))!;
      expect(inspectCompositeQuality({ ...frame, candidate: output }, null, [person])).toEqual([]);
      for (let i = 0; i < person.length; i++) {
        const p = i * 4;
        expect(output[p + 3]).toBe(frame.source[p + 3]);
        if (!mask[p + 3] || person[i]) expect(output[p]).toBe(frame.candidate[p]);
      }
      expect(output[(177 * width + 180) * 4]).toBe(111);
    });

    it('flags hard dark shadow edges with k_dark_sharpness >= 8.0 while passing soft linear-light shadows', () => {
      const { frame, subject, person } = scene();
      const softCheck = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
      expect(softCheck.findings).toEqual([]);
      expect(softCheck.metrics.reached).toBe(1);
      expect(softCheck.metrics.kDarkSharpness).toBeLessThan(COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD);

      // Paint a hard 3 px black outline along the floor below the subject base.
      for (let x = 25; x < 150; x++) {
        for (let d = 1; d <= 3; d++) {
          const y = base(x) + d;
          frame.candidate.set([18, 18, 18, 193], (y * width + x) * 4);
        }
        for (let d = 4; d <= 20 && base(x) + d < height; d++) {
          const p = ((base(x) + d) * width + x) * 4;
          frame.candidate.set(frame.source.subarray(p, p + 4), p);
        }
      }
      const hardCheck = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
      expect(hardCheck.metrics.kDarkSharpness).toBeGreaterThanOrEqual(COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD);
      expect(hardCheck.findings).toContainEqual(expect.objectContaining({ kind: 'shadow-edge' }));
      expect(hardCheck.metrics.triggered).toBeGreaterThan(0);
    });

    it('flags floor shadow colour casts exceeding 4.5 ΔE00 while accepting subtle natural ambient tints', () => {
      const { frame, subject, person } = scene();
      // Apply a subtle natural cool ambient tint (< 2.0 ΔE00) in the floor shadow.
      for (let x = 20; x < 158; x++) {
        for (let d = 1; d <= 16 && base(x) + d < height; d++) {
          const p = ((base(x) + d) * width + x) * 4;
          const v = frame.candidate[p]!;
          frame.candidate.set([Math.max(0, v - 1), v, Math.min(255, v + 2), 193], p);
        }
      }
      const natural = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
      expect(natural.metrics.shadowColorCastDeltaE00).toBeLessThan(COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD);
      expect(natural.findings.some(item => item.kind === 'color-cast')).toBe(false);

      // Inject an unnatural strong green colour cast (> 4.5 ΔE00) into the shadow band.
      for (let x = 20; x < 158; x++) {
        for (let d = 1; d <= 16 && base(x) + d < height; d++) {
          const p = ((base(x) + d) * width + x) * 4;
          const v = frame.candidate[p]!;
          frame.candidate.set([Math.max(0, v - 22), Math.min(255, v + 18), Math.max(0, v - 22), 193], p);
        }
      }
      const cast = inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
      expect(cast.metrics.shadowColorCastDeltaE00).toBeGreaterThan(COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD);
      expect(cast.findings).toContainEqual(expect.objectContaining({ kind: 'color-cast' }));
    });

    it('accepts subtle photographed contact creases on clipped pure-white sweeps while still catching unshadowed pastes', () => {
      const subject = new Uint8Array(width * height);
      const source = new Uint8Array(width * height * 4).fill(255);
      const candidate = new Uint8Array(source.length).fill(255);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (x >= 30 && x < 180 && y >= 25 && y <= 125) {
          subject[p] = 255;
          source.set([70, 75, 85, 255], p * 4);
          candidate.set([70, 75, 85, 255], p * 4);
        }
      }
      // Unshadowed paste on clipped white must be caught.
      const unshadowed = inspectCompositeQualityWithMetrics({ width, height, source, candidate }, subject, [], { expectAddedContactShadow: true });
      expect(unshadowed.findings).toContainEqual(expect.objectContaining({
        kind: 'base-seam', reason: 'no visible added contact shadow on the floor below the subject',
      }));

      // Subtle 2-3 sRGB photographed contact crease below the base on a clipped white sweep must pass.
      for (let x = 35; x < 175; x++) {
        for (let d = 1; d <= 3; d++) {
          const v = 255 - (4 - d);
          candidate.set([v, v, v, 255], ((125 + d) * width + x) * 4);
        }
      }
      const subtleReal = inspectCompositeQualityWithMetrics({ width, height, source, candidate }, subject, [], { expectAddedContactShadow: true });
      expect(subtleReal.findings).toEqual([]);
      expect(subtleReal.metrics.reached).toBe(1);
      expect(unshadowed.metrics.triggered).toBeGreaterThan(0);
    });

    it('accepts a naturally side-lit directional shadow tapering off one side of the base', () => {
      const { frame, subject, person } = scene();
      for (let x = 20; x < 158; x++) {
        // Smooth directional shadow strong on the right and tapering cleanly to 0 on the lit left side.
        const weight = Math.max(0, Math.min(1, (x - 45) / 55));
        for (let y = base(x) + 1; y < height; y++) {
          const p = y * width + x;
          if (person[p]) continue;
          const d = y - base(x);
          const v = Math.round(170 - 34 * weight * Math.exp(-d / 11));
          frame.candidate.set([v, v, v, 193], p * 4);
        }
      }
      const findings = inspectCompositeQuality(frame, subject, [person], { expectAddedContactShadow: true });
      expect(findings).toEqual([]);
    });

    it('uses weak, continuous attenuation on an unclipped sweep without accepting a flat or speckled floor', () => {
      const { frame, subject, person } = scene();
      for (let i = 0; i < subject.length; i++) {
        const value = subject[i] ? 165 : 174;
        frame.source.fill(value, i * 4, i * 4 + 3);
      }
      frame.candidate.set(frame.source);
      const inspect = () => inspectCompositeQualityWithMetrics(frame, subject, [person], { expectAddedContactShadow: true });
      const missing = () => inspect().findings.some(finding => finding.kind === 'base-seam');
      expect(missing()).toBe(true);
      for (let x = 20; x < 158; x += 12) {
        const offset = ((base(x) + 1) * width + x) * 4;
        frame.candidate.fill(173, offset, offset + 3);
      }
      expect(missing()).toBe(true);
      frame.candidate.set(frame.source);
      for (let x = 58; x < 70; x++) {
        const offset = ((base(x) + 1) * width + x) * 4;
        frame.candidate.fill(173, offset, offset + 3);
      }
      expect(missing()).toBe(false);
      console.info('composite sweep checks', { reached: 3, triggered: 1, adversarialRejected: 2 });
    });
  });
});

describe('localDetailGuard', () => {
const W = 96, H = 96;
function textured(seed = 7): Uint8Array {
  const bytes = new Uint8Array(W * H * 4);
  let state = seed;
  for (let i = 0; i < W * H; i++) {
    state = (state * 1103515245 + 12345) >>> 0;
    const x = i % W, y = (i - x) / W;
    // Spatially correlated fine texture (like hair or leather grain) plus a little sensor noise.
    const value = Math.round(128 + 30 * Math.sin(1.3 * x + 0.5 * y) + 22 * Math.sin(1.1 * y - 0.4 * x + seed) + ((state >>> 16) % 13) - 6);
    bytes.set([value, Math.max(0, value - 20), Math.min(255, value + 15), 255], i * 4);
  }
  return bytes;
}
/** 3x3 box blur of `source` inside the rectangle; mean-preserving texture loss. */
function smoothed(source: Uint8Array, x0: number, y0: number, x1: number, y1: number, scale = 1): Uint8Array {
  const out = new Uint8Array(source);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = Math.min(H - 1, Math.max(0, y + dy)), xx = Math.min(W - 1, Math.max(0, x + dx)); sum += source[(yy * W + xx) * 4 + c]!; n++; }
    out[(y * W + x) * 4 + c] = Math.round(scale * sum / n);
  }
  return out;
}
const region = (bytes: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
  const values: number[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) values.push(...bytes.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
  return values;
};

describe('local detail guard', () => {
  it('re-injects input texture under a mean-preserving smoothing edit and never writes unchanged pixels or alpha', () => {
    const source = textured(), candidate = smoothed(source, 16, 16, 80, 80);
    for (let i = 3; i < candidate.length; i += 4) candidate[i] = 200; // a candidate alpha the guard must keep
    const before = measureGeneralImageDetailRetention(source, candidate, W, H);
    const result = guardLocalDetail(source, candidate, W, H);
    const after = measureGeneralImageDetailRetention(source, result.pixels, W, H);
    expect(before.lossTiles).toBeGreaterThan(0);
    expect(result.restored).toBe(true);
    expect(result.measurements.detailTilesRestored).toBeGreaterThan(0);
    expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore + 30);
    expect(result.measurements.detailLossTilesAfter).toBeLessThan(result.measurements.detailLossTilesBefore);
    expect(after.tilesMeasured === 0 || after.lossTiles < before.lossTiles).toBe(true);
    for (let i = 0; i < W * H; i++) {
      expect(result.pixels[i * 4 + 3]).toBe(200);
      const unchanged = source[i * 4] === candidate[i * 4] && source[i * 4 + 1] === candidate[i * 4 + 1] && source[i * 4 + 2] === candidate[i * 4 + 2];
      if (unchanged) expect(Array.from(result.pixels.subarray(i * 4, i * 4 + 3))).toEqual(Array.from(candidate.subarray(i * 4, i * 4 + 3)));
    }
    expect(result.fact).toMatch(/Worker detail guard v2: .* re-injected under the edit in \d+ tiles/);
    expect(result.fact).toContain(LOCAL_DETAIL_GUARD_OPT_OUT);
  });

  it('keeps structural edits exactly: a removal fill and a removed bright rim are not resurrected', () => {
    const source = textured(11);
    // A bright two-pixel rim (fringe) across the image, removed by the candidate.
    for (let x = 0; x < W; x++) for (const y of [40, 41]) source.set([250, 250, 250, 255], (y * W + x) * 4);
    // The rim sits inside smoothed (restorable) tiles, so only the per-pixel structure gate protects its removal.
    const candidate = smoothed(source, 0, 16, W, 64);
    for (let x = 0; x < W; x++) for (const y of [40, 41]) candidate.set(candidate.subarray((37 * W + x) * 4, (37 * W + x) * 4 + 4), (y * W + x) * 4);
    // A removed object: the lower-right block becomes a flat fill far from the local mean.
    for (let y = 64; y < 96; y++) for (let x = 64; x < 96; x++) candidate.set([30, 30, 30, 255], (y * W + x) * 4);
    const result = guardLocalDetail(source, candidate, W, H);
    expect(region(result.pixels, 64, 64, 96, 96)).toEqual(region(candidate, 64, 64, 96, 96));
    expect(result.restored).toBe(true);
    for (let x = 0; x < W; x++) for (const y of [40, 41]) expect(Math.abs(result.pixels[(y * W + x) * 4]! - candidate[(y * W + x) * 4]!)).toBeLessThan(24);
  });

  it('does not re-inject a faint removed fringe inside an otherwise restored smoothing edit', () => {
    const base = textured(3), source = new Uint8Array(base);
    for (let x = 0; x < W; x++) for (const y of [40, 41]) for (let c = 0; c < 3; c++) source[(y * W + x) * 4 + c] = Math.min(255, base[(y * W + x) * 4 + c]! + 45);
    const candidate = smoothed(base, 0, 16, W, 64);
    const result = guardLocalDetail(source, candidate, W, H);
    expect(result.restored).toBe(true);
    let lift = 0;
    for (let x = 8; x < W - 8; x++) for (const y of [40, 41]) lift += result.pixels[(y * W + x) * 4 + 1]! - candidate[(y * W + x) * 4 + 1]!;
    expect(lift / (2 * (W - 16))).toBeLessThan(5);
  });

  it('keeps a smooth tone change (contact shadow) while restoring texture at the darker tone', () => {
    const source = textured(5), candidate = smoothed(source, 16, 16, 80, 80, 0.6);
    const result = guardLocalDetail(source, candidate, W, H);
    expect(result.restored).toBe(true);
    const mean = (bytes: Uint8Array) => { const values = region(bytes, 32, 32, 64, 64).filter((_, i) => i % 4 === 1); return values.reduce((a, b) => a + b, 0) / values.length; };
    expect(Math.abs(mean(result.pixels) - mean(candidate))).toBeLessThan(3);
    expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore);
  });

  it('leaves identical and untextured candidates alone and validates the threshold', () => {
    const source = textured();
    const same = guardLocalDetail(source, new Uint8Array(source), W, H);
    expect(same.restored).toBe(false);
    expect(same.fact).toBe('');
    expect(same.measurements.detailTilesMeasured).toBe(0);
    expect(() => guardLocalDetail(source, source, W, H, { lossRatio: 1 })).toThrow();
  });

  it('applies to experiment outcomes with bounded report merging, opt-out and dimension passthrough', () => {
    const source = textured(), input = encodeGeneralImagePixels(W, H, source)!;
    const pixels = encodeGeneralImagePixels(W, H, smoothed(source, 16, 16, 80, 80))!;
    const outcome: GeneralImageExperimentOutcome = { kind: 'candidate', pixels, report: { summary: 'Cleaned the area.', measurements: { residual: 0.1 } } };
    const guarded = applyLocalDetailGuard(outcome, input);
    if (guarded.kind !== 'candidate') throw new Error('candidate expected');
    expect(guarded.pixels).not.toEqual(pixels);
    expect(guarded.report.summary.startsWith('Cleaned the area. Worker detail guard v2:')).toBe(true);
    expect(guarded.report.measurements).toMatchObject({ residual: 0.1, detailGuardVersion: 2 });
    expect(guarded.report.measurements.detailTilesRestored).toBeGreaterThan(0);
    expect(decodeGeneralImagePixels(guarded.pixels)).not.toBeNull();

    expect(applyLocalDetailGuard({ ...outcome, report: { summary: 'Soften skin.', measurements: { [LOCAL_DETAIL_GUARD_OPT_OUT]: 1 } } }, input)).toEqual({ ...outcome, report: { summary: 'Soften skin.', measurements: { [LOCAL_DETAIL_GUARD_OPT_OUT]: 1 } } });
    expect(applyLocalDetailGuard(outcome, encodeGeneralImagePixels(1, 1, new Uint8Array(4))!)).toBe(outcome);
    const observation: GeneralImageExperimentOutcome = { kind: 'observation', report: { summary: 'x', measurements: {} } };
    expect(applyLocalDetailGuard(observation, input)).toBe(observation);

    const full = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, i]));
    const long = applyLocalDetailGuard({ ...outcome, report: { summary: 'y'.repeat(4000), measurements: full } }, input);
    if (long.kind !== 'candidate') throw new Error('candidate expected');
    expect(long.report.summary.length).toBeLessThanOrEqual(4000);
    expect(long.report.summary).toContain('Worker detail guard v2:');
    expect(long.report.measurements).toEqual(full);
  });

  it('guards a generative edit after detail restoration: softened texture under a recolor regains input detail', () => {
    const source = textured(5), recolored = smoothed(source, 16, 16, 80, 80, 0.8);
    const restored = restoreGenerativeDetail(source, recolored, null, W, H).pixels;
    const result = guardGenerativeDetail(source, restored, W, H);
    const before = measureGeneralImageDetailRetention(source, restored, W, H), after = measureGeneralImageDetailRetention(source, result.pixels, W, H);
    expect(before.lossTiles).toBeGreaterThan(0);
    expect(after.retainedPercent).toBeGreaterThan(before.retainedPercent);
    expect(Object.keys(result.measurements).sort()).toEqual(['detailGuardVersion', 'detailRetainedPercentAfter', 'detailRetainedPercentBefore', 'detailTilesMeasured', 'detailTilesRestored']);
    expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore!);
    expect(result.fact).toMatch(/re-injected under the edit/);
    expect(result.fact).not.toContain(LOCAL_DETAIL_GUARD_OPT_OUT);
    for (let i = 3; i < source.length; i += 4) expect(result.pixels[i]).toBe(restored[i]);
    expect(guardGenerativeDetail(source, new Uint8Array(source), W, H)).toEqual({ pixels: source, fact: '', measurements: {} });
  });

  it('never re-injects removed red letter edges inside the target mask on removal, uniform-fill, or recolor intents', () => {
    // Textured grey metal surface with horizontal door seams (which stay correlated after text removal)
    // and sharp translucent red letter bars (which the candidate cleanly removed).
    const clean = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const base = 148 + (y % 16 === 0 ? -24 : 0) + (((x + y) & 1) ? 4 : -4);
      clean.set([base, base, base, 255], (y * W + x) * 4);
    }
    const source = new Uint8Array(clean);
    const mask = new Uint8Array(W * H * 4);
    for (let y = 16; y < 80; y++) for (let x = 16; x < 80; x++) mask[(y * W + x) * 4 + 3] = 255;
    // Sharp translucent red strokes inside the mask (nearly identical luma to grey metal, strong red chroma).
    for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) {
      if ((x >= 28 && x < 36) || (y >= 44 && y < 52) || (x >= 56 && x < 64)) {
        const o = (y * W + x) * 4;
        source[o] = Math.min(255, clean[o]! + 65);
        source[o + 1] = Math.max(0, clean[o + 1]! - 38);
        source[o + 2] = Math.max(0, clean[o + 2]! - 40);
      }
    }

    // 1) With removal intent + target mask: zero tiles restored and candidate pixels stay exact inside mask.
    const byIntent = guardGenerativeDetail(source, clean, W, H, {
      prompt: 'LOCAL EDIT: Remove all three red words, “Custom Colors Available,” including their dark drop shadows.',
      mask,
    });
    expect(byIntent.measurements.detailTilesRestored ?? 0).toBe(0);
    expect(Buffer.from(byIntent.pixels).equals(Buffer.from(clean))).toBe(true);

    // 2) Measurement-based fallback even WITHOUT intent/prompt: removed red strokes are never resurrected!
    const byMeasurement = guardGenerativeDetail(source, clean, W, H);
    let maxGhostDelta = 0;
    for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) {
      const o = (y * W + x) * 4;
      maxGhostDelta = Math.max(
        maxGhostDelta,
        Math.abs(byMeasurement.pixels[o]! - clean[o]!),
        Math.abs(byMeasurement.pixels[o + 1]! - clean[o + 1]!),
        Math.abs(byMeasurement.pixels[o + 2]! - clean[o + 2]!),
      );
    }
    expect(maxGhostDelta).toBeLessThanOrEqual(2);
  });

  it('allows texture restoration outside the target mask while suppressing source re-injection inside it', () => {
    const source = textured(9);
    const candidate = smoothed(source, 8, 8, 88, 88);
    // Target mask covers only the right half (x=48..88); left half (x=8..48) is outside the target mask.
    const mask = new Uint8Array(W * H * 4);
    for (let y = 8; y < 88; y++) for (let x = 48; x < 88; x++) mask[(y * W + x) * 4 + 3] = 255;

    const result = guardLocalDetail(source, candidate, W, H, {
      prompt: 'Remove the promotional overlay.',
      mask,
    });
    // Inside target mask (x=48..88): exact candidate, zero source re-injection.
    expect(region(result.pixels, 48, 8, 88, 88)).toEqual(region(candidate, 48, 8, 88, 88));
    // Outside target mask (x=8..48): softened texture is still restored.
    expect(result.restored).toBe(true);
    expect(region(result.pixels, 16, 16, 40, 80)).not.toEqual(region(candidate, 16, 16, 40, 80));
  });

  it('does not re-inject source detail on local dark-blue recolor or corner-badge uniform fill experiments', () => {
    // Light tan textured locker recolored to dark blue (triggers low raw luma ratio with high correlation).
    const source = textured(5);
    const darkBlue = new Uint8Array(source.length);
    for (let i = 0; i < source.length; i += 4) {
      darkBlue[i] = Math.round(source[i]! * 0.14);
      darkBlue[i + 1] = Math.round(source[i + 1]! * 0.24);
      darkBlue[i + 2] = Math.round(source[i + 2]! * 0.48);
      darkBlue[i + 3] = 255;
    }
    const input = encodeGeneralImagePixels(W, H, source)!;
    const outcome: GeneralImageExperimentOutcome = {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(W, H, darkBlue)!,
      report: {
        summary: 'Recolored the locker’s painted surfaces dark blue.',
        measurements: { recoloredPixels: 4000 },
      },
    };
    const guarded = applyLocalDetailGuard(outcome, input, { prompt: 'Make this locker dark blue. Keep everything else the same.' });
    if (guarded.kind !== 'candidate') throw new Error('candidate expected');
    expect(guarded.pixels).toEqual(outcome.pixels);
    expect(guarded.report.measurements.detailTilesRestored ?? 0).toBe(0);
  });

  it('does not re-inject bright flat source detail on interior-recess, glass-contents, or relighting edits (T1, T2)', () => {
    const source = textured(5);
    // Softened + recessed/darkened interior candidate inside a pane mask (what Gemini/Python produces on T1/T2).
    const recessed = smoothed(source, 16, 16, 80, 80, 0.72);
    const mask = new Uint8Array(W * H * 4);
    for (let y = 16; y < 80; y++) for (let x = 16; x < 80; x++) mask[(y * W + x) * 4 + 3] = 255;

    for (const prompt of [
      "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.",
      'LOCAL EDIT: Make the existing contents look like real objects sitting inside the lockers, viewed through clear glass. Rebuild their lighting with soft contact shadows and recessed side and back shading.',
      'LOCAL EDIT: Make the contents visible through all locker windows look like real objects sitting inside recessed compartments. Replace the flat, pasted-in appearance with believable interior depth and ambient light falloff into the recesses.',
      'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
    ]) {
      const guardedGen = guardGenerativeDetail(source, recessed, W, H, { prompt, mask });
      expect(guardedGen.measurements.detailTilesRestored ?? 0).toBe(0);
      expect(Buffer.from(guardedGen.pixels).equals(Buffer.from(recessed))).toBe(true);
    }

    // Local Python relighting/shading fallback also restores 0 tiles when the task goal is glass/composite relighting.
    const input = encodeGeneralImagePixels(W, H, source)!;
    const outcome: GeneralImageExperimentOutcome = {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(W, H, recessed)!,
      report: {
        summary: 'Reduced haze and shaded recessed locker interiors.',
        measurements: { changedPixels: 4096 },
      },
    };
    const guardedLocal = applyLocalDetailGuard(outcome, input, {
      prompt: ["The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room."],
      mask,
    });
    if (guardedLocal.kind !== 'candidate') throw new Error('candidate expected');
    expect(guardedLocal.pixels).toEqual(outcome.pixels);
    expect(guardedLocal.report.measurements.detailTilesRestored ?? 0).toBe(0);

    // Outside the target mask, texture protection remains active even on a relighting prompt.
    const fullSoftened = smoothed(source, 8, 8, 88, 88, 0.8);
    const halfMask = new Uint8Array(W * H * 4);
    for (let y = 8; y < 88; y++) for (let x = 48; x < 88; x++) halfMask[(y * W + x) * 4 + 3] = 255;
    const split = guardLocalDetail(source, fullSoftened, W, H, {
      prompt: 'Make what you see through the locker glass look real.',
      mask: halfMask,
    });
    expect(region(split.pixels, 48, 8, 88, 88)).toEqual(region(fullSoftened, 48, 8, 88, 88));
    expect(split.restored).toBe(true);
    expect(region(split.pixels, 16, 16, 40, 80)).not.toEqual(region(fullSoftened, 16, 16, 40, 80));
  });
});
});
