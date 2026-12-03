import { describe, expect, it } from 'vitest';
import { erfApprox, traceAlphaBaseSupports } from './groundedContactShadow';

const trace = (bottomAt: (x: number) => number) => {
  const width = 440, height = 500;
  const alpha = new Float32Array(width * height);
  for (let x = 50; x < 370; x++) for (let y = 40; y <= bottomAt(x); y++) alpha[y * width + x] = 1;
  return traceAlphaBaseSupports(alpha, width, height);
};

describe('grounded support tracing', () => {
  it('keeps perspective feet and rejects both shallow and high raised spans', () => {
    const result = trace(x => x < 70 ? 440 : x < 150 ? 340 : x < 170 ? 425 : x < 250 ? 380 : x < 270 ? 405 : x < 350 ? 340 : 390);
    expect(result.multiSupportComponents).toBe(1);
    const support = [...result.byComponentId.values()][0]!;
    expect(support.rejectedBridges).toBe(3);
    expect(support.segments.map(s => [s.start, s.end, s.bottom])).toEqual([[50, 70, 440], [150, 170, 425], [250, 270, 405], [350, 370, 390]]);
  });
  it.each([
    ['flush', () => 440],
    ['diagonal', (x: number) => 400 + Math.floor(x / 10)],
    ['stepped', (x: number) => x < 150 ? 400 : x < 250 ? 420 : 440],
    ['pedestal', (x: number) => x >= 200 && x < 220 ? 440 : 340],
  ] as const)('retains the fallback for a %s support', (_, bottomAt) => {
    const result = trace(bottomAt);
    expect(result.byComponentId.size).toBe(1);
    expect(result.multiSupportComponents).toBe(0);
  });
  it('does not discard near-bottom feet or count a detached speck as a leg', () => {
    const alpha = new Float32Array(100 * 100);
    for (let y = 10; y < 98; y++) for (let x = 20; x < 80; x++) {
      if (y < 80 || x < 30 || x >= 70) alpha[y * 100 + x] = 1;
    }
    alpha[999] = 1;
    const result = traceAlphaBaseSupports(alpha, 100, 100);
    expect(result.multiSupportComponents).toBe(1);
    expect([...result.byComponentId.values()][0]!.segments.map(s => s.bottom)).toEqual([97, 97]);
  });
  it('needs the raised span to stand between two kept supports', () => {
    // A notch beside the base is dropped evidence; the two kept spans are one base with a small step.
    const width = 140, height = 230, alpha = new Float32Array(width * height);
    const bottoms = [100, 80, 110, 200, 203];
    for (let x = 10; x < 130; x++) for (let y = 10; y <= bottoms[Math.floor((x - 10) / 24)]!; y++) alpha[y * width + x] = 1;
    const result = traceAlphaBaseSupports(alpha, width, height);
    const support = [...result.byComponentId.values()][0]!;
    expect(support.segments.length).toBe(2);
    expect(support.rejectedBridges).toBeGreaterThan(0);
    expect(result.multiSupportComponents).toBe(0);
  });
  it('integrates the horizontal Gaussian symmetrically', () => {
    expect(erfApprox(0)).toBeCloseTo(0, 7);
    expect(Math.abs(erfApprox(1) - 0.84270079)).toBeLessThan(1.5e-7);
    expect(erfApprox(-1)).toBe(-erfApprox(1));
  });
});
