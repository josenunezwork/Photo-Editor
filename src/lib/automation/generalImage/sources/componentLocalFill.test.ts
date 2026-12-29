import { describe, expect, it } from 'vitest';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { COMPONENT_LOCAL_FILL, componentLocalFill, componentLocalFillInSlices, planComponentClusters } from './componentLocalFill';
import { fillMatchRing } from './fillSource';

const MAGENTA = [255, 0, 255] as const;

/** Deterministic textured table: a glare zone and a dark wood zone, both with wavy grain and fine noise. */
function texturedTable(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  let seed = 12345;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return ((seed >>> 16) & 255) / 255 - 0.5;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const glare = x < width * 0.4;
      const grain = Math.sin(y * 0.55 + 2.5 * Math.sin(x * 0.045)) * (glare ? 10 : 22);
      const base = glare ? [196, 170, 140] : [118, 78, 46];
      const n = noise() * 6;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(base[c]! + grain + n)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

interface PlantedSpecks {
  readonly marked: { width: number; height: number; data: Uint8Array };
  readonly truth: Uint8Array;
  readonly alpha: Uint8Array;
  readonly protect: Uint8Array;
}

/** Light and dark crumbs (radius 2-6) on a grid with jitter, one cut by the left frame edge, one beside a protected part. */
function plantSpecks(width = 220, height = 150): PlantedSpecks {
  const table = texturedTable(width, height);
  const truth = table.data.slice();
  const data = table.data.slice();
  const alpha = new Uint8Array(width * height);
  const protect = new Uint8Array(width * height);
  const discs: [number, number, number, boolean][] = [[0, 70, 5, false]];
  let k = 0;
  for (let gy = 18; gy < height - 12; gy += 30) {
    for (let gx = 22; gx < width - 12; gx += 32) {
      k++;
      discs.push([gx + (k * 7) % 9 - 4, gy + (k * 5) % 7 - 3, 2 + k % 5, k % 2 === 0]);
    }
  }
  for (const [cx, cy, r, light] of discs) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * width + x;
        alpha[i] = 255;
        data.set(light ? [244, 240, 232] : [34, 26, 20], i * 4);
      }
    }
  }
  // A protected magenta part three pixels right of the first grid speck's box.
  const [px, py, pr] = discs[1]!;
  for (let y = py - 8; y <= py + 8; y++) {
    for (let x = px + pr + 3; x <= px + pr + 12; x++) {
      const i = y * width + x;
      protect[i] = 255;
      data.set(MAGENTA, i * 4);
      truth.set(MAGENTA, i * 4);
    }
  }
  return { marked: { width, height, data }, truth, alpha, protect };
}

function maskedMae(truth: Uint8Array, out: Uint8Array, alpha: Uint8Array) {
  let sum = 0, n = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(truth[i * 4 + c]! - out[i * 4 + c]!);
    n += 3;
  }
  return sum / n;
}

const fullRoi = (width: number, height: number) => ({ x: 0, y: 0, width, height });

describe('planComponentClusters', () => {
  it('declines a single mark and any component wider than a speck', () => {
    const width = 100, height = 120;
    const one = new Uint8Array(width * height);
    one.fill(255, 10 * width + 10, 10 * width + 20);
    expect(planComponentClusters(one, width, height)).toBeNull();
    const big = one.slice();
    for (let y = 30; y < 30 + COMPONENT_LOCAL_FILL.maxComponentPx + 1; y++) big[y * width + 60] = 255;
    expect(planComponentClusters(big, width, height)).toBeNull();
  });

  it('heals neighbours within the cluster gap together and distant specks apart', () => {
    const width = 100, height = 40;
    const alpha = new Uint8Array(width * height);
    for (const x of [10, 16, 70]) alpha[20 * width + x] = 255;
    const plan = planComponentClusters(alpha, width, height)!;
    expect(plan.components).toBe(3);
    expect(plan.clusters.map(cluster => cluster.componentIds.length).sort()).toEqual([1, 2]);
  });
});

describe('componentLocalFill', () => {
  it('heals scattered specks on a textured table with less truth error than one surround colour', () => {
    const scene = plantSpecks();
    const { width, height } = scene.marked;
    const roi = fullRoi(width, height);
    const local = componentLocalFill(scene.marked, roi, scene.alpha, { excludedFrame: scene.protect })!;
    expect(local).not.toBeNull();
    expect(local.components).toBeGreaterThan(20);
    const ring = computeRing(scene.alpha, width, height, 6);
    const flat = fillMatchRing({ ...scene.marked, roi }, scene.alpha, ring);
    const localMae = maskedMae(scene.truth, local.crop.data, scene.alpha);
    const flatMae = maskedMae(scene.truth, flat.data, scene.alpha);
    console.info(`[componentLocalFill] components=${local.components} clusters=${local.clusters}`
      + ` truthMAE local=${localMae.toFixed(2)} match-ring=${flatMae.toFixed(2)}`);
    expect(localMae).toBeLessThan(flatMae * 0.6);
    // Nothing outside the mark changes, and no healed pixel carries the protected part's colour.
    for (let i = 0; i < scene.alpha.length; i++) {
      const o = i * 4;
      if (!scene.alpha[i]) {
        expect(local.crop.data.subarray(o, o + 4)).toEqual(scene.marked.data.subarray(o, o + 4));
      } else {
        const [r, g, b] = local.crop.data.subarray(o, o + 3);
        expect(r! > 200 && g! < 60 && b! > 200).toBe(false);
        expect(local.crop.data[o + 3]).toBe(255);
      }
    }
  });

  it('never copies a protected part that touches a speck', () => {
    const width = 160, height = 120;
    const frame = texturedTable(width, height);
    const alpha = new Uint8Array(width * height);
    const protect = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 100; x < 130; x++) {
        protect[y * width + x] = 255;
        frame.data.set(MAGENTA, (y * width + x) * 4);
      }
    }
    for (const [cx, cy] of [[96, 60], [30, 30]] as const) {
      for (let y = cy - 3; y <= cy + 3; y++) {
        for (let x = cx - 3; x <= cx + 3; x++) {
          alpha[y * width + x] = 255;
          frame.data.set([30, 24, 18], (y * width + x) * 4);
        }
      }
    }
    const local = componentLocalFill(frame, fullRoi(width, height), alpha, { excludedFrame: protect })!;
    let magenta = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue;
      const [r, g, b] = local.crop.data.subarray(i * 4, i * 4 + 3);
      if (r! > 150 && g! < 100 && b! > 150) magenta++;
    }
    expect(magenta).toBe(0);
  });

  it('heals a speck cut by the frame edge from inward texture', () => {
    const scene = plantSpecks();
    const { width, height } = scene.marked;
    const local = componentLocalFill(scene.marked, fullRoi(width, height), scene.alpha)!;
    const edge = new Uint8Array(scene.alpha.length);
    for (let y = 60; y <= 80; y++) for (let x = 0; x <= 6; x++) edge[y * width + x] = scene.alpha[y * width + x]!;
    expect(edge.some(Boolean)).toBe(true);
    const edgeMae = maskedMae(scene.truth, local.crop.data, edge);
    expect(edgeMae).toBeLessThan(15);
  });

  it('works inside an ROI of the frame and is deterministic', () => {
    const scene = plantSpecks();
    const roi = { x: 40, y: 10, width: 120, height: 100 };
    const alpha = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      for (let x = 0; x < roi.width; x++) alpha[y * roi.width + x] = scene.alpha[(roi.y + y) * scene.marked.width + roi.x + x]!;
    }
    const a = componentLocalFill(scene.marked, roi, alpha)!;
    const b = componentLocalFill(scene.marked, roi, alpha)!;
    expect(a.crop.data).toEqual(b.crop.data);
    expect(a.crop.roi).toEqual(roi);
  });

  it('leaves no disc on plain, evenly lit ground, and heals the see-through part of a mark', () => {
    const width = 160, height = 120;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const light = Math.round(150 + (i % width) * 0.4);
      data.set([light, light - 4, light - 10, 255], i * 4);
    }
    const truth = data.slice(), alpha = new Uint8Array(width * height);
    for (const [cx, cy] of [[40, 40], [110, 80]] as const) {
      for (let y = cy - 5; y <= cy + 5; y++) for (let x = cx - 5; x <= cx + 5; x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > 25) continue;
        alpha[y * width + x] = 255;
        data.set([20, 20, 20, x === cx ? 90 : 255], (y * width + x) * 4);
      }
    }
    const { crop } = componentLocalFill({ width, height, data }, fullRoi(width, height), alpha)!;
    expect(maskedMae(truth, crop.data, alpha)).toBeLessThan(2);
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) expect(crop.data[i * 4 + 3]).toBe(255);
  });

  it('gives the preview, which stops between specks, the bytes Keep makes, and nothing once cancelled', async () => {
    const { marked, alpha } = plantSpecks();
    const roi = fullRoi(marked.width, marked.height), stop = new AbortController();
    const sliced = await componentLocalFillInSlices(marked, roi, alpha, {});
    expect(sliced!.crop.data).toEqual(componentLocalFill(marked, roi, alpha)!.crop.data);
    stop.abort();
    expect(await componentLocalFillInSlices(marked, roi, alpha, {}, stop.signal)).toBeNull();
  });

  it('declines when a cluster has no clean source', () => {
    const width = 12, height = 12;
    const frame = texturedTable(width, height);
    const alpha = new Uint8Array(width * height);
    alpha[2 * width + 2] = 255;
    alpha[9 * width + 9] = 255;
    expect(componentLocalFill(frame, fullRoi(width, height), alpha, { excludedFrame: new Uint8Array(width * height).fill(1) }))
      .toBeNull();
  });
});
