import { describe, expect, it } from 'vitest';
import { speckLimits } from '@/lib/automation/generalImage/scatteredSpecks';
import { COMPONENT_LOCAL_FILL, componentLocalFill, componentLocalMaxPx, planComponentClusters } from './componentLocalFill';

const width = 160, height = 120;

function frame() {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = 110 + Math.round(Math.sin(y * 0.6 + 2 * Math.sin(x * 0.05)) * 18);
      data.set([v + 20, v, v - 30, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function disc(alpha: Uint8Array, cx: number, cy: number, r: number) {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x >= 0 && y >= 0 && x < width && y < height && (x - cx) ** 2 + (y - cy) ** 2 <= r * r) alpha[y * width + x] = 255;
    }
  }
}

describe('componentLocalMaxPx', () => {
  it('follows the speck detector limit plus its halo, never below the fixed limit', () => {
    for (const [w, h] of [[1536, 1024], [2048, 1536], [4000, 3000], [1024, 768], [200, 140]] as const) {
      const longEdge = Math.max(w, h);
      const expected = Math.max(COMPONENT_LOCAL_FILL.maxComponentPx,
        speckLimits(w, h).maxDiameter + 2 * Math.max(1, Math.round(longEdge * 0.003)));
      expect(componentLocalMaxPx(w, h)).toBe(expected);
    }
    expect(componentLocalMaxPx(1536, 1024)).toBe(87);
    expect(componentLocalMaxPx(1024, 768)).toBe(COMPONENT_LOCAL_FILL.maxComponentPx);
  });
});

describe('partial component-local plan and fill', () => {
  const alpha = new Uint8Array(width * height);
  disc(alpha, 20, 20, 3);
  disc(alpha, 130, 24, 4);
  disc(alpha, 30, 100, 2);
  disc(alpha, 90, 70, 36); // 73 px across: above 64.

  it('declines the whole mask by default and lists the large component with partial', () => {
    expect(planComponentClusters(alpha, width, height)).toBeNull();
    const plan = planComponentClusters(alpha, width, height, 1, { partial: true })!;
    expect(plan.components).toBe(3);
    expect(plan.left).toHaveLength(1);
    expect(plan.clusters.flatMap(c => c.componentIds)).not.toContain(plan.left[0]);
    // A larger limit heals it too.
    expect(planComponentClusters(alpha, width, height, 1, { maxComponentPx: 80 })!.left).toEqual([]);
  });

  it('declines when every component is too large, even with partial', () => {
    const big = new Uint8Array(width * height);
    disc(big, 40, 60, 34);
    disc(big, 120, 60, 34);
    expect(planComponentClusters(big, width, height, 1, { partial: true })).toBeNull();
  });

  it('heals the specks, leaves the large component as frame pixels and keeps the replay marker', () => {
    const f = frame();
    const marked = { ...f, data: f.data.slice() };
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) marked.data.set([250, 250, 250], i * 4);
    const roi = { x: 0, y: 0, width, height };
    expect(componentLocalFill(marked, roi, alpha)).toBeNull();
    const fill = componentLocalFill(marked, roi, alpha, { partial: true })!;
    expect(fill.leftComponents).toBe(1);
    let leftPixels = 0, healed = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const same = [0, 1, 2, 3].every(c => fill.crop.data[i * 4 + c] === marked.data[i * 4 + c]);
      if (fill.left![i]) {
        leftPixels++;
        expect(same).toBe(true);
      } else if (!same) healed++;
    }
    expect(leftPixels).toBeGreaterThan(3000);
    expect(healed).toBeGreaterThan(40);
    const replay = fill.crop.componentLocalReplay!;
    expect(replay.seed).toBe(1);
    // The whole mark, the left component included, stays out of every native source patch.
    expect(replay.excluded.mask.filter(v => v === 2).length).toBe(alpha.filter(Boolean).length);
    // A fill that heals everything reports nothing left.
    const all = componentLocalFill(marked, roi, alpha, { maxComponentPx: 80 })!;
    expect(all.left).toBeNull();
    expect(all.leftComponents).toBe(0);
  });
});
