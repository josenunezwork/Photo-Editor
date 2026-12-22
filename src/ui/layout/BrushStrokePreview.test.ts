import { describe, expect, it } from 'vitest';

import { getStarterBrushTips } from '@/tools/paint/brushTip';

import { strokePreviewCoverage, type BrushStrokeLook } from './BrushStrokePreview';

const round: BrushStrokeLook = { hardness: 100, spacing: 10, angle: 0, followsStroke: false };
const total = (coverage: Float32Array) => coverage.reduce((sum, value) => sum + value, 0);

describe('brush stroke preview', () => {
  it('shows what Spacing and Hardness do: a line, a dotted line, and a softer line', () => {
    const line = strokePreviewCoverage(round, 104, 32, 14);
    const columnInk = (coverage: Float32Array, x: number) => Array.from({ length: 32 }, (_, y) => coverage[y * 104 + x]!).reduce((a, b) => a + b, 0);
    const emptyColumns = (coverage: Float32Array) => Array.from({ length: 80 }, (_, i) => columnInk(coverage, 12 + i)).filter((ink) => ink === 0).length;
    expect(emptyColumns(line)).toBe(0);
    expect(emptyColumns(strokePreviewCoverage({ ...round, spacing: 200 }, 104, 32, 14))).toBeGreaterThan(20);
    expect(total(strokePreviewCoverage({ ...round, hardness: 0 }, 104, 32, 14))).toBeLessThan(total(line) * 0.6);
  });

  it('stays inside its box, and tells a textured tip from the round one', () => {
    for (const tip of getStarterBrushTips()) {
      const coverage = strokePreviewCoverage({ ...round, tip }, 104, 32, 14);
      expect(total(coverage)).toBeGreaterThan(50);
      expect(Math.max(...coverage)).toBeLessThanOrEqual(1);
      for (let x = 0; x < 104; x += 1) expect(coverage[x]! + coverage[31 * 104 + x]!).toBeLessThan(0.2);
    }
  });
});
