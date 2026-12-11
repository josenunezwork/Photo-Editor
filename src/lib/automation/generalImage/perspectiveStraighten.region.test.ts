import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyHomography, invertHomography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/marketplace/types';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import * as perspective from './perspectiveStraighten';
import { measurePerspectiveCorrection, planPerspectiveFrame, type PerspectiveCorrection, type PerspectiveSearchRegion } from './perspectiveStraighten';

// Counts the runner's calls into the line search and the region each one carried (rule 12: show the branch is reached).
const regionCalls = vi.hoisted(() => [] as (PerspectiveSearchRegion | undefined)[]);
vi.mock('./perspectiveStraighten', async (importOriginal) => {
  const original = await importOriginal<typeof import('./perspectiveStraighten')>();
  return { ...original, planPerspectiveFrame: (...args: Parameters<typeof original.planPerspectiveFrame>) => {
    regionCalls.push(args[4]);
    return original.planPerspectiveFrame(...args);
  } };
});

// Synthetic scenes only: a cabinet face whose verticals converge by a planted keystone inside `face`, and stronger
// distractors outside it (full-height rails converging the other way and a dense horizontal shelf grid).
type Scene = Readonly<{ name: string; width: number; height: number; face: PerspectiveSearchRegion;
  faceConvergence: number; faceLines: readonly number[]; distractorConvergence: number; rails: readonly number[] }>;

const SCENES: readonly Scene[] = [
  { name: 'face left', width: 520, height: 380, face: { x: 40, y: 70, width: 200, height: 250 },
    faceConvergence: 0.0005, faceLines: [-205, -175, -145, -115, -85, -55],
    distractorConvergence: -0.0009, rails: [20, 60, 100, 140, 180, 220, 250] },
  { name: 'face right', width: 560, height: 400, face: { x: 300, y: 60, width: 220, height: 280 },
    faceConvergence: -0.0004, faceLines: [55, 90, 125, 160, 195, 225],
    distractorConvergence: 0.0008, rails: [-260, -220, -180, -140, -100, -60, -20] },
  { name: 'face centre, steep', width: 600, height: 420, face: { x: 200, y: 80, width: 200, height: 270 },
    faceConvergence: 0.0007, faceLines: [-90, -55, -20, 20, 55, 90],
    distractorConvergence: -0.0010, rails: [-280, -250, -220, -150, 150, 220, 250, 280] },
];

const inside = (scene: Scene, x: number, y: number) => x >= scene.face.x && x < scene.face.x + scene.face.width
  && y >= scene.face.y && y < scene.face.y + scene.face.height;

/** World line X = k appears as x = k * (1 + c*y) in frame-centred coordinates (the detector's keystone model). */
function render(scene: Scene): RgbaImage {
  const { width, height } = scene;
  const data = new Uint8Array(width * height * 4);
  for (let py = 0; py < height; py++) {
    const v = py + 0.5 - height / 2;
    for (let px = 0; px < width; px++) {
      const u = px + 0.5 - width / 2;
      let luma = 232;
      if (inside(scene, px, py)) {
        const worldX = u / (1 + scene.faceConvergence * v);
        if (scene.faceLines.some(k => Math.abs(worldX - k) < 2)) luma = 30;
      } else if (px < scene.face.x - 24 || px >= scene.face.x + scene.face.width + 24
        || py < scene.face.y - 24 || py >= scene.face.y + scene.face.height + 24) {
        const worldX = u / (1 + scene.distractorConvergence * v);
        if (scene.rails.some(k => Math.abs(worldX - k) < 2.5)) luma = 15;
        else if (Math.abs(((v % 12) + 12) % 12 - 6) < 1.2) luma = 90;
      }
      const offset = (py * width + px) * 4;
      data[offset] = luma; data[offset + 1] = luma; data[offset + 2] = luma; data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

const degrees = (radians: number) => radians * 180 / Math.PI;

/** Worst tilt of the planted face verticals after the measured correction (the planted tilt when nothing is measured). */
function residualTilt(scene: Scene, correction: PerspectiveCorrection | null): number {
  const { width, height } = scene;
  const top = scene.face.y + 4 - height / 2, bottom = scene.face.y + scene.face.height - 4 - height / 2;
  const forward = correction && invertHomography(correction.inverse);
  return Math.max(...scene.faceLines.map((k) => {
    const a = { x: (k * (1 + scene.faceConvergence * top) + width / 2) / width, y: (top + height / 2) / height };
    const b = { x: (k * (1 + scene.faceConvergence * bottom) + width / 2) / width, y: (bottom + height / 2) / height };
    if (!correction || !forward) return Math.abs(degrees(Math.atan2((b.x - a.x) * width, (b.y - a.y) * height)));
    const p = applyHomography(forward, a), q = applyHomography(forward, b);
    if (!p || !q) return 90;
    return Math.abs(degrees(Math.atan2((q.x - p.x) * correction.output.width, (q.y - p.y) * correction.output.height)));
  }));
}

describe('perspective line search inside a marked region', () => {
  it.each(SCENES)('$name: the region recovers the planted face correction within 0.3 deg', (scene) => {
    const image = render(scene);
    const planted = residualTilt(scene, null);
    const withoutRegion = residualTilt(scene, measurePerspectiveCorrection(image, image));
    const withRegion = residualTilt(scene, measurePerspectiveCorrection(image, image, scene.face));
    console.log(`[persp-region] ${scene.name} planted=${planted.toFixed(3)}deg whole-frame=${withoutRegion.toFixed(3)}deg region=${withRegion.toFixed(3)}deg`);
    expect(planted).toBeGreaterThan(1);
    expect(withoutRegion).toBeGreaterThan(0.3);
    expect(withRegion).toBeLessThanOrEqual(0.3);
  });

  it.each(SCENES)('$name: no region and a region too small for the detector both give the whole-frame result', (scene) => {
    const image = render(scene);
    const main = planPerspectiveFrame(image, image, true);
    const mainKeep = planPerspectiveFrame(image, image, false);
    for (const region of [undefined, { x: scene.face.x, y: scene.face.y, width: 40, height: 40 },
      { x: -500, y: -500, width: 10, height: 10 }, { x: 0, y: 0, width: Number.NaN, height: 100 },
      { x: 0, y: 0, width: scene.width, height: scene.height }]) {
      expect(planPerspectiveFrame(image, image, true, undefined, region)).toEqual(main);
      expect(planPerspectiveFrame(image, image, false, undefined, region)).toEqual(mainKeep);
      expect(measurePerspectiveCorrection(image, image, region)).toEqual(measurePerspectiveCorrection(image, image));
    }
  });

  it('keeps output size and crop maths: a region frame differs from the whole-frame one only in the measured transform', () => {
    const scene = SCENES[0]!;
    const image = render(scene);
    const crop = { width: 300, height: 240 };
    const frame = planPerspectiveFrame(image, image, false, crop, scene.face);
    expect(frame?.requestedSize).toEqual(crop);
    expect(frame?.transform.output).toEqual(crop);
  });
});

describe('the runner passes a marked area as the perspective search region', () => {
  const scene = SCENES[0]!;
  const image = render(scene);
  const atlas: PartAtlas = { nativeSize: image, workingSize: image, getMask: () => null,
    isReliable: () => false, listPicks: () => [], listParts: () => [] };
  const reframeOnly: LayerProgram = Object.freeze({ programId: 'persp', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [],
    intent: [], queries: [], pre: [], reframe: { kind: 'perspective' as const, width: 0, height: 0 }, post: [] });
  const tone = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' },
    node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } } as const;
  const straighten = { ...reframeOnly, reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: 2 } } as unknown as LayerProgram;
  const perspectiveWithTone = { ...reframeOnly, post: [tone] } as unknown as LayerProgram;
  // The face drawn on a half-size grid: the runner scales its bounding box onto the source.
  const mask = (() => {
    const size = { width: image.width / 2, height: image.height / 2 };
    const alpha = new Uint8Array(size.width * size.height);
    for (let y = scene.face.y / 2; y < (scene.face.y + scene.face.height) / 2; y++) {
      for (let x = scene.face.x / 2; x < (scene.face.x + scene.face.width) / 2; x++) alpha[y * size.width + x] = 255;
    }
    return { alpha, size };
  })();
  const run = (program: LayerProgram, extra: Partial<Parameters<typeof executeLayerProgram>[0]> = {}) => executeLayerProgram({
    program, target: 'preview', workingSource: image, cache: createLayerRenderCache(), atlas,
    resolveMatte: () => { throw new Error('No matte expected'); },
    runSource: () => { throw new Error('No pixel patch expected'); },
    signal: new AbortController().signal, ...extra,
  });
  const hasRegion = () => regionCalls.filter(Boolean).length;
  beforeEach(() => { regionCalls.length = 0; });

  it('reaches the region branch once per masked reframe-only perspective run, with the mask bounding box', async () => {
    const unmasked = await run(reframeOnly);
    expect(regionCalls).toEqual([undefined]);
    expect(unmasked.reframeFrame).toEqual(perspective.planPerspectiveFrame(image, image, true));
    let reached = 0;
    for (const masks of [{ writePermissionMask: mask }, { userPermissionMask: mask }, { writePermissionMask: mask, userPermissionMask: mask }]) {
      regionCalls.length = 0;
      const masked = await run(reframeOnly, masks);
      expect(regionCalls).toEqual([scene.face]);
      reached += hasRegion();
      expect(masked.reframeFrame).toEqual(planPerspectiveFrame(image, image, true, undefined, scene.face));
      expect(Buffer.from(masked.raster.data).equals(Buffer.from(unmasked.raster.data))).toBe(false);
    }
    regionCalls.length = 0;
    const keep = await run(reframeOnly, { target: 'native-keep', nativeSource: image, writePermissionMask: mask });
    expect(regionCalls).toEqual([scene.face]);
    reached += hasRegion();
    expect(keep.reframeFrame).toEqual(planPerspectiveFrame(image, image, false, undefined, scene.face));
    console.log(`[persp-region-runner] region cells reached=${reached}`);
    expect(reached).toBe(4);
  });

  it('a masked run after an unmasked one on the same cache does not reuse the whole-frame correction', async () => {
    const cache = createLayerRenderCache();
    const unmasked = await run(reframeOnly, { cache });
    const masked = await run(reframeOnly, { cache, writePermissionMask: mask });
    const again = await run(reframeOnly, { cache });
    expect(masked.reframeFrame).not.toEqual(unmasked.reframeFrame);
    expect(again.reframeFrame).toEqual(unmasked.reframeFrame);
    expect(Buffer.from(again.raster.data).equals(Buffer.from(unmasked.raster.data))).toBe(true);
  });

  it('unmasked, non-perspective and refused programs never reach the region branch', async () => {
    let cells = 0;
    for (const program of [reframeOnly, straighten]) {
      const first = await run(program);
      const second = await run(program);
      expect(Buffer.from(first.raster.data).equals(Buffer.from(second.raster.data))).toBe(true);
      cells++;
    }
    await run(straighten, { writePermissionMask: mask }).catch(() => null);
    await run(straighten, { userPermissionMask: mask }).catch(() => null);
    // A perspective program with a layer keeps ag-perspmenu's scope refusal under a mask.
    await expect(run(perspectiveWithTone, { writePermissionMask: mask })).rejects.toThrow();
    await expect(run(perspectiveWithTone, { userPermissionMask: mask })).rejects.toThrow();
    cells += 4;
    console.log(`[persp-region-runner] other cells=${cells} region reached=${hasRegion()}`);
    expect(hasRegion()).toBe(0);
  });
});
