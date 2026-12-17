import { describe, expect, it } from 'vitest';
import {
  assertSafeEvalPath,
  createSyntheticHoleScene,
  evaluateInpaintDraft,
  formatMiganEvalMarkdown,
  measureEdgeSeamError,
  measureHolePsnr,
  measureHoleSsim,
  runMiganEvalSuite,
  SYNTHETIC_SCENES,
} from './miganEval';

describe('miganEval offline synthetic benchmark', () => {
  it('refuses held-out and photo fixture paths', () => {
    expect(() => assertSafeEvalPath('/tmp/heldout/case.png')).toThrow(/forbidden/i);
    expect(() => assertSafeEvalPath('/tmp/holdout-fixtures/a')).toThrow(/forbidden/i);
    expect(() => assertSafeEvalPath('/tmp/held_out/a')).toThrow(/forbidden/i);
    expect(() => assertSafeEvalPath('tests/fixtures/photos/smb/a.jpg')).toThrow(/forbidden/i);
    expect(assertSafeEvalPath('/tmp/synthetic-out/report.json')).toContain('synthetic-out');
  });

  it('generates all four required deterministic synthetic hole scenes with clean exteriors', () => {
    expect(SYNTHETIC_SCENES).toEqual([
      'structured-stripes',
      'tiled-texture',
      'gradient-with-edge',
      'noise',
    ]);
    for (const kind of SYNTHETIC_SCENES) {
      const a = createSyntheticHoleScene(kind, { width: 96, height: 96, holeSize: 24 });
      const b = createSyntheticHoleScene(kind, { width: 96, height: 96, holeSize: 24 });
      expect(a.clean.data).toEqual(b.clean.data);
      expect(a.marked.data).toEqual(b.marked.data);
      expect(a.mask.reduce((acc, v) => acc + (v > 0 ? 1 : 0), 0)).toBe(24 * 24);
      // Perfect oracle fill scores 0 truth loss, Infinity PSNR, 1.0 SSIM, and 0 outside changes.
      const oracle = evaluateInpaintDraft(a, 'migan', a.clean, 1);
      expect(oracle.truthLoss).toBe(0);
      expect(oracle.psnrDb).toBe(Infinity);
      expect(oracle.ssim).toBeCloseTo(1, 5);
      expect(oracle.outsideChanged).toBe(0);
    }
  });

  it('measures lower PSNR/SSIM and higher edge-seam error when the hole fill is degraded', () => {
    const scene = createSyntheticHoleScene('gradient-with-edge', { width: 96, height: 96, holeSize: 24 });
    expect(measureHolePsnr(scene.clean, scene.clean, scene.mask)).toBe(Infinity);
    expect(measureHoleSsim(scene.clean, scene.clean, scene.mask)).toBeCloseTo(1, 5);
    const badPsnr = measureHolePsnr(scene.clean, scene.marked, scene.mask);
    const badSsim = measureHoleSsim(scene.clean, scene.marked, scene.mask);
    expect(badPsnr).toBeLessThan(15);
    expect(badSsim).toBeLessThan(0.5);
    expect(measureEdgeSeamError(scene.marked, scene.mask)).toBeGreaterThan(
      measureEdgeSeamError(scene.clean, scene.mask),
    );
  });

  it('runs harmonic, exemplar, PatchMatch, and an injected MI-GAN port across all scenes and formats a table', async () => {
    let miganCalls = 0;
    const report = await runMiganEvalSuite({
      width: 96,
      height: 96,
      holeSize: 24,
      migan: async rgb => {
        miganCalls += 1;
        // Flat mid-grey synthetic MI-GAN port to verify harness wiring without weights.
        const data = new Uint8Array(rgb.data.length);
        for (let i = 0; i < data.length; i += 4) {
          data[i] = 128;
          data[i + 1] = 128;
          data[i + 2] = 128;
          data[i + 3] = 255;
        }
        return { fill: { width: rgb.width, height: rgb.height, data }, seconds: 0.01, peakRssMiB: 10 };
      },
    });
    expect(miganCalls).toBe(4);
    expect(report.rows).toHaveLength(16);
    expect(report.summary.map(row => row.method)).toEqual(['harmonic', 'exemplar', 'patchmatch', 'migan']);
    for (const row of report.rows) {
      expect(row.outsideChanged).toBe(0);
      expect(Number.isFinite(row.truthLoss)).toBe(true);
      expect(Number.isFinite(row.ssim)).toBe(true);
      expect(Number.isFinite(row.edgeSeamMae)).toBe(true);
    }
    const md = formatMiganEvalMarkdown(report);
    expect(md).toContain('| Scene | Method | Truth loss (MAE) |');
    expect(md).toContain('structured-stripes');
    expect(md).toContain('tiled-texture');
    expect(md).toContain('gradient-with-edge');
    expect(md).toContain('noise');
  });
});
