import { describe, expect, it } from 'vitest';
import { allowedFromBoxes, buildCollateralRegions, ciede2000, collateralEvidenceCrops, collateralGateFact, COLLATERAL_GATE_THRESHOLDS, evaluateCollateralGate, srgbToLab } from './collateralGate';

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
function edit(fn: (x: number, y: number, px: Uint8Array, i: number) => void): Uint8Array {
  const out = new Uint8Array(source);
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
    expect(report.evaluated).toEqual(['a_task_comparea', 'd_meanshift_max', 'b_tile_max', 'b_face_mean_max', 'c_halo_dL_max']);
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
