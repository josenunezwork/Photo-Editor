import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { devPhotosPath } from '@/test/devPhotos';
import { resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  generalImageLayerProgramReplyAllowed,
  parseGeneralImageLayerProgramReply,
  parseLayerProgram,
  type GeneralImageLayerProgramContext,
} from './layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { PartAtlas, PixelRect, Raster, ReframeSpec } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import { runSource } from './sources';

type Foot = { left: number; rightExclusive: number; bottom: number };
const leggedLockers = [
  'smb/lockers/92-vented-single-tier-3wide-71368gy-u_f.jpg',
  'smb/lockers/95-vented-double-tier-3wide-72358tn-u_f.jpg',
  'smb/lockers-1000/02-62362TN-A_f.jpg',
];
const plinthLocker = 'smb/lockers/65-18-43361RO_f.jpg';
const lockerReceipt = JSON.parse(readFileSync(resolve(
  'scripts/engine-eval/identity-receipts/legshadow/receipt.json',
), 'utf8')) as { photos: { file: string; footContacts: Foot[] | null }[] };

function developmentPhoto(file: string) {
  const path = `tests/fixtures/photos/${file}`;
  if (/holdout|heldout/i.test(path)) throw new Error('Expected a development photo.');
  const found = [resolve(path), devPhotosPath(file)].find(existsSync);
  if (!found) return undefined;
  const canonical = realpathSync(found);
  if (/holdout|heldout/i.test(canonical)) throw new Error('Expected a development photo.');
  return canonical;
}

const programFixture = {
  programId: 'studio-shadow',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  pre: [{
    id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, protect: { part: 'neighbour' },
    source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none',
  }],
  reframe: null,
  post: [],
  intent: [],
  queries: [],
  attempts: [],
};

function studio(width: number, height: number, product = true) {
  const raster: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(250) };
  const parts: Record<string, Uint8Array> = {
    product: new Uint8Array(width * height), backdrop: new Uint8Array(width * height).fill(255),
    neighbour: new Uint8Array(width * height),
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const u = x / width;
      const v = y / height;
      const interior = u >= 0.2 && u <= 0.8 && v >= 0.2 && v <= 0.56 + u * 0.15;
      if (product && interior) {
        parts.product![i] = 255;
        // Pale hardware at the base is deliberately the same colour as the backdrop.
        if (v < 0.53 + u * 0.15) raster.data.fill(90, i * 4, i * 4 + 3);
      }
      if (u > 0.32 && u < 0.38 && v > 0.62 && v < 0.71) parts.neighbour![i] = 64;
      raster.data[i * 4 + 3] = 255;
    }
  }
  return { raster, parts };
}
type Studio = ReturnType<typeof studio>;

function atlasFor(working: Studio, native: Studio): PartAtlas {
  return {
    workingSize: working.raster, nativeSize: native.raster,
    isReliable: ref => 'part' in ref && ref.part in working.parts,
    listParts: () => Object.keys(working.parts), listPicks: () => [],
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const shot = grid === 'working' ? working : native;
      const mask = shot.parts[ref.part];
      if (!mask || !roi) return mask ?? null;
      return cropMask(mask, shot.raster.width, roi);
    },
  };
}

function cropMask(mask: Uint8Array, stride: number, roi: PixelRect) {
  const result = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * stride + roi.x;
    result.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return result;
}

async function preview(working: Studio, native: Studio, fixture: unknown = programFixture, permission?: Uint8Array) {
  const program = parseLayerProgram(fixture);
  expect(program).not.toBeNull();
  return executeLayerProgram({
    program: program!, atlas: atlasFor(working, native), workingSource: working.raster, target: 'preview',
    resolveMatte: adaptResolveMatteForRunner(), runSource, cache: createLayerRenderCache(),
    ...(permission ? { userPermissionMask: { size: native.raster, alpha: permission } } : {}),
  });
}

function checkLocks(shot: Studio, after: Raster, permission?: Uint8Array) {
  const { raster, parts } = shot;
  let changed = 0;
  let protectedChanges = 0;
  for (let i = 0; i < after.data.length; i += 4) {
    if (after.data[i] === raster.data[i] && after.data[i + 1] === raster.data[i + 1]
      && after.data[i + 2] === raster.data[i + 2] && after.data[i + 3] === raster.data[i + 3]) continue;
    if (parts.product![i / 4] === 255 || parts.neighbour![i / 4] || permission?.[i / 4] === 0
      || after.data[i + 3] !== raster.data[i + 3]) protectedChanges++;
    changed++;
  }
  expect(protectedChanges).toBe(0);
  expect(changed).toBeGreaterThan(0);
}

function rgbDrop(before: Raster, after: Raster, i: number) {
  const p = i * 4;
  return Math.max(
    before.data[p]! - after.data[p]!,
    before.data[p + 1]! - after.data[p + 1]!,
    before.data[p + 2]! - after.data[p + 2]!,
  );
}

function darkened(before: Raster, after: Raster, left: number, right: number, top: number, bottom: number) {
  let count = 0;
  let maxDrop = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const drop = rgbDrop(before, after, y * before.width + x);
      if (drop > 0) count++;
      maxDrop = Math.max(maxDrop, drop);
    }
  }
  return { count, maxDrop };
}

async function renderLocker(path: string) {
  const { width, height, data } = jpeg.decode(readFileSync(path), { useTArray: true });
  const raster = { width, height, data };
  const pixels = encodeGeneralImagePixels(width, height, data)!;
  const atlas = buildTier0SceneModel({ pixels, nativeSize: raster, documentRevision: 'studio-shadow-locker' })!.toPartAtlas();
  const { protect: _protect, ...layer } = programFixture.pre[0]!;
  const program = parseLayerProgram({ ...programFixture, pre: [layer] })!;
  const draft = await executeLayerProgram({
    program, atlas, workingSource: raster, target: 'preview',
    resolveMatte: adaptResolveMatteForRunner(), runSource, cache: createLayerRenderCache(),
  });
  const kept = renderLayerProgramPublication(raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
  return { raster, atlas, outputs: [[draft.raster, 'working'], [kept, 'native-roi']] as const };
}

describe('studio shadow planner program', () => {
  it('rejects a studio shadow after a frame while rendering it on the source grid', async () => {
    const shot = studio(101, 107);
    const size = { width: 101, height: 107 };
    const context: GeneralImageLayerProgramContext = {
      mode: 'plan', refusedRungs: [], scene: {
        native: size, working: size, backdrop: 'plain',
        subject: { x: 21, y: 22, width: 60, height: 51 },
        tilt: null, corners: [], logoReference: false, upscale: false,
        parts: [{ id: 'backdrop', kind: 'backdrop', label: 'Studio backdrop', reliable: true,
          box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } }],
      },
    };
    const { protect: _protect, ...shadow } = programFixture.pre[0]!;
    const reframe: ReframeSpec = {
      kind: 'frame', width: 120, height: 120, square: true, margin: 0.1, marginPixels: null, padding: 'auto',
    };
    const plan = {
      kind: 'layer-program-plan', queries: [], pre: [], reframe, post: [shadow],
      summary: 'Frame the product and add a studio shadow.',
      intent: [{ id: 'contact', layerId: 'shadow', say: 'Ground the product.' }],
    };
    const admitted = (proposal: unknown) => {
      const reply = parseGeneralImageLayerProgramReply(proposal);
      expect(reply).not.toBeNull();
      return generalImageLayerProgramReplyAllowed(reply!, context, false);
    };
    await expect(preview(shot, shot, { ...programFixture, pre: [], reframe, post: [shadow] }))
      .rejects.toMatchObject({ sourceKind: 'op:studio-shadow' });

    const unframed = await preview(shot, shot, { ...programFixture, pre: [], post: [shadow] });
    expect(unframed.traces[0]?.changedPixels).toBeGreaterThan(0);
    expect(admitted({ ...plan, reframe: null })).toBe(true);

    const beforeFrame = await preview(shot, shot, { ...programFixture, pre: [shadow], reframe });
    expect(beforeFrame.reframeFrame).not.toBeNull();
    expect(beforeFrame.traces[0]?.changedPixels).toBeGreaterThan(0);
    expect(admitted({ ...plan, pre: [shadow], post: [] })).toBe(true);
    expect(admitted(plan)).toBe(false);
  });

  it('composites through fractional product coverage once on both grids', async () => {
    const shot = studio(101, 107);
    const soft = 71 * shot.raster.width + 55;
    const outside = await preview(shot, shot);
    const outsideRed = outside.raster.data[soft * 4]!;
    expect(outsideRed).toBeLessThan(250);

    shot.parts.product![soft] = 96;
    const expected = encodeLinear((96 * SRGB8_TO_LINEAR[250]! + 159 * SRGB8_TO_LINEAR[outsideRed]!) / 255);
    for (const backdropAlpha of [255, 159]) {
      shot.parts.backdrop![soft] = backdropAlpha;
      const draft = await preview(shot, shot);
      const steps = buildLayerProgramOperationRaster(draft).programSteps!;
      const kept = renderLayerProgramPublication(shot.raster, steps).after;
      expect(draft.raster.data[soft * 4]).toBe(expected);
      expect(kept.data[soft * 4]).toBe(expected);
      checkLocks(shot, draft.raster);
      checkLocks(shot, kept);
    }
  });

  it('shadows fractional coverage at the traced contour of a foot', async () => {
    const shot = studio(101, 107);
    const edge = 68 * shot.raster.width + 55;
    expect(shot.parts.product![edge]).toBe(255);
    shot.parts.product![edge] = 160;
    shot.parts.backdrop![edge] = 95;
    const draft = await preview(shot, shot);
    const kept = renderLayerProgramPublication(shot.raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
    expect(draft.raster.data[edge * 4]).toBeLessThan(250);
    expect(kept.data[edge * 4]).toBe(draft.raster.data[edge * 4]);
    checkLocks(shot, draft.raster);
    checkLocks(shot, kept);
  });

  it('uses the newly exposed native backdrop beneath a fully covered working pixel', async () => {
    const working = studio(100, 100);
    const native = studio(251, 253);
    const edge = 173 * native.raster.width + 150;
    const protectedEdge = edge + 3;
    const excludedEdge = edge + 6;
    for (let x = 59; x < 63; x++) working.parts.backdrop![68 * working.raster.width + x] = 0;
    for (const i of [edge, protectedEdge, excludedEdge]) {
      native.parts.backdrop![i] = 80;
      native.parts.product![i] = 175;
    }
    native.parts.neighbour![protectedEdge] = 64;
    const permission = new Uint8Array(native.raster.width * native.raster.height).fill(255);
    permission[excludedEdge] = 0;
    const draft = await preview(working, native, programFixture, permission);
    const kept = renderLayerProgramPublication(native.raster, buildLayerProgramOperationRaster(draft).programSteps!, permission).after;
    expect(kept.data[edge * 4]).toBeLessThan(250);
    expect(kept.data[protectedEdge * 4]).toBe(250);
    expect(kept.data[excludedEdge * 4]).toBe(250);
    checkLocks(native, kept, permission);
  });

  it('follows an angled base and preserves product, neighbour, and permitted scope at preview and native Keep', async () => {
    const working = studio(101, 107);
    const native = studio(257, 269);
    const nativeProductDetail = 182 * native.raster.width + 126;
    const nativeProtectedDetail = 184 * native.raster.width + 130;
    native.parts.product![nativeProductDetail] = 255;
    native.parts.neighbour![nativeProtectedDetail] = 80;
    const permission = new Uint8Array(native.raster.width * native.raster.height).fill(255);
    for (let i = 0; i < permission.length; i++) {
      if (i % native.raster.width > native.raster.width * 0.72) permission[i] = 0;
    }
    const result = await preview(working, native, programFixture, permission);
    const step = buildLayerProgramOperationRaster(result).programSteps!;
    const kept = renderLayerProgramPublication(native.raster, step, permission).after;
    const previewPermission = new Uint8Array(working.raster.width * working.raster.height)
      .map((_, i) => i % working.raster.width > working.raster.width * 0.73 ? 0 : 255);
    checkLocks(working, result.raster, previewPermission);
    checkLocks(native, kept, permission);
    expect(kept).toMatchObject({ width: 257, height: 269 });
    const firstShadowY = (x: number) => {
      for (let y = 55; y < result.raster.height; y++) {
        const p = (y * result.raster.width + x) * 4;
        if (result.raster.data[p]! < working.raster.data[p]!) return y;
      }
      return -1;
    };
    expect(firstShadowY(29)).toBeGreaterThan(55);
    expect(firstShadowY(65) - firstShadowY(29)).toBeGreaterThan(3);
    native.parts.product![nativeProductDetail] = 0;
    native.parts.neighbour![nativeProtectedDetail] = 0;
    const unprotected = renderLayerProgramPublication(native.raster, step, permission).after;
    expect(unprotected.data[nativeProductDetail * 4]).toBeLessThan(kept.data[nativeProductDetail * 4]!);
    expect(unprotected.data[nativeProtectedDetail * 4]).toBeLessThan(kept.data[nativeProtectedDetail * 4]!);
  });

  it('refuses a program when the photo has no product base', async () => {
    const shot = studio(101, 107, false);
    await expect(preview(shot, shot)).rejects.toMatchObject({ sourceKind: 'op:studio-shadow' });
  });

  it('resolves the native product mask even when Keep and preview have the same dimensions', async () => {
    const working = studio(101, 107);
    const native = studio(101, 107);
    const detail = 71 * native.raster.width + 55;
    native.parts.product![detail] = 64;
    const clear = 72 * native.raster.width + 55;
    for (const shot of [working, native]) {
      shot.raster.data.set([251, 247, 249, 0], clear * 4);
      shot.parts.backdrop![clear] = 80;
    }
    const draft = await preview(working, native);
    expect(draft.raster.data[detail * 4]).toBeLessThan(native.raster.data[detail * 4]!);
    const kept = renderLayerProgramPublication(native.raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
    checkLocks(native, kept);
    const unweighted = draft.raster.data[detail * 4]!;
    const expected = encodeLinear((64 * SRGB8_TO_LINEAR[250]! + 191 * SRGB8_TO_LINEAR[unweighted]!) / 255);
    expect(kept.data[detail * 4]).toBe(expected);
    expect(kept.data.subarray(clear * 4, clear * 4 + 4)).toEqual(native.raster.data.subarray(clear * 4, clear * 4 + 4));
    expect(draft.raster.data.subarray(clear * 4, clear * 4 + 4)).toEqual(working.raster.data.subarray(clear * 4, clear * 4 + 4));
  });

  it('moves the soft drop shadow away from the light while leaving the contact shadow at the base', async () => {
    const shot = studio(101, 107);
    const withLight = (light: string) => ({
      ...programFixture,
      pre: [{ ...programFixture.pre[0]!, source: { op: 'studio-shadow', params: { light, strength: 0.5 } } }],
    });
    const front = await preview(shot, shot);
    const left = await preview(shot, shot, withLight('front-left'));
    const right = await preview(shot, shot, withLight('front-right'));
    const red = (image: Raster, x: number, y: number) => image.data[(y * image.width + x) * 4]!;
    expect(red(left.raster, 84, 74)).toBeLessThan(red(right.raster, 84, 74));
    expect(red(left.raster, 64, 71)).toBeLessThan(235);
    expect(red(right.raster, 64, 71)).toBeLessThan(235);
    const falloff = Array.from({ length: 16 }, (_, i) => red(front.raster, 64, 74 + i));
    expect(falloff).toEqual([...falloff].sort((a, b) => a - b));
    expect(falloff[0]).toBeLessThan(250);
    expect(falloff.at(-1)).toBe(250);
  });

  it('refuses a product that leaves no visible floor at its base', async () => {
    const shot = studio(101, 107);
    for (let y = 75; y < shot.raster.height; y++) {
      shot.parts.product!.fill(255, y * shot.raster.width + 21, y * shot.raster.width + 81);
    }
    await expect(preview(shot, shot)).rejects.toMatchObject({ sourceKind: 'op:studio-shadow' });
  });

  it('casts from a pedestal foot while leaving the floor below the raised cabinet and overlaid lettering unchanged', async () => {
    const shot = studio(150, 150, false);
    const addPart = (left: number, top: number, right: number, bottom: number) => {
      for (let y = top; y < bottom; y++) {
        const row = y * shot.raster.width;
        shot.parts.product!.fill(255, row + left, row + right);
        for (let x = left; x < right; x++) shot.raster.data.fill(90, (row + x) * 4, (row + x) * 4 + 3);
      }
    };
    addPart(35, 20, 115, 85);
    addPart(62, 85, 88, 113);
    addPart(20, 46, 35, 56);
    const result = await preview(shot, shot);
    const red = (x: number, y: number) => result.raster.data[(y * shot.raster.width + x) * 4];
    expect(red(26, 57)).toBe(250);
    expect(red(44, 87)).toBe(250);
    expect(red(75, 114)).toBeLessThan(235);
  });

  it('shadows all four staggered feet without treating the raised rails as supports', async () => {
    const shot = studio(280, 250, false);
    const feet = [
      { left: 40, right: 60, bottom: 200 },
      { left: 100, right: 120, bottom: 194 },
      { left: 160, right: 180, bottom: 188 },
      { left: 220, right: 240, bottom: 182 },
    ];
    const rails = feet.slice(1).map((foot, index) => ({
      left: feet[index]!.right, right: foot.left, bottom: foot.bottom - 20,
    }));
    for (const { left, right, bottom } of [...feet, ...rails]) {
      for (let y = 1; y <= bottom; y++) {
        const row = y * shot.raster.width;
        shot.parts.product!.fill(255, row + left, row + right);
        for (let x = left; x < right; x++) {
          shot.raster.data.fill(90, (row + x) * 4, (row + x) * 4 + 3);
        }
      }
    }
    const draft = await preview(shot, shot);
    const kept = renderLayerProgramPublication(shot.raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
    for (const result of [draft.raster, kept]) {
      checkLocks(shot, result);
      const red = (x: number, y: number) => result.data[(y * result.width + x) * 4]!;
      let railDarkened = 0;
      for (const { left, right, bottom } of rails) {
        for (let y = bottom + 1; y <= bottom + 4; y++) {
          for (let x = left; x < right; x++) {
            if (red(x, y) < 250) railDarkened++;
          }
        }
      }
      expect(railDarkened).toBe(0);
      for (const { left, right, bottom } of feet) {
        expect(red((left + right) / 2, bottom + 1)).toBeLessThan(235);
      }
    }
  });

  for (const file of leggedLockers) {
    const path = developmentPhoto(file);
    it.skipIf(!path)(`grounds the feet of ${file} without shading the air between them`, async () => {
      const feet = lockerReceipt.photos.find(photo => photo.file === file)?.footContacts;
      expect(feet).toHaveLength(4);
      const { raster, atlas, outputs } = await renderLocker(path!);
      for (const [result, grid] of outputs) {
        let midAir = 0;
        let contactDrop = 0;
        for (const [index, foot] of feet!.entries()) {
          const contact = darkened(raster, result, foot.left, foot.rightExclusive, foot.bottom + 1, foot.bottom + 6);
          expect(contact.count).toBeGreaterThan(0);
          contactDrop = Math.max(contactDrop, contact.maxDrop);
          const next = feet![index + 1];
          if (next) {
            midAir += darkened(raster, result, foot.rightExclusive, next.left, 0, Math.min(foot.bottom, next.bottom) - 4).count;
          }
        }
        expect(midAir, grid).toBe(0);
        checkLocks({ raster, parts: {
          product: atlas.getMask({ part: 'product' }, grid)!,
          neighbour: new Uint8Array(0),
        } }, result);
        // A clipped white floor keeps a readable foot contact; its long cast is faint by design.
        expect(contactDrop, grid).toBeGreaterThanOrEqual(8);
      }
    });
  }

  const plinthPath = developmentPhoto(plinthLocker);
  it.skipIf(!plinthPath)('preserves the dark locker plinth and the area above its base', async () => {
    const { raster, outputs } = await renderLocker(plinthPath!);
    let measuredColumns = 0;
    for (let x = 55; x <= 247; x++) {
      let base = -1;
      for (let y = 270; y < raster.height; y++) {
        const p = (y * raster.width + x) * 4;
        if (Math.max(raster.data[p]!, raster.data[p + 1]!, raster.data[p + 2]!) < 60) base = y;
      }
      if (base < 0) continue;
      measuredColumns++;
      for (const [result, grid] of outputs) {
        expect(darkened(raster, result, x, x + 1, 0, base + 1).count, grid).toBe(0);
      }
    }
    expect(measuredColumns).toBe(186);
  });

  it('widens the perspective-sheared cast penumbra linearly with distance from the base', async () => {
    const shot = studio(180, 180, false);
    for (let y = 30; y <= 110; y++) {
      for (let x = 55; x <= 125; x++) {
        const i = y * 180 + x;
        shot.parts.product![i] = 255;
        shot.raster.data.fill(85, i * 4, i * 4 + 3);
      }
    }
    const leftLight = {
      ...programFixture,
      pre: [{ ...programFixture.pre[0]!, source: { op: 'studio-shadow', params: { light: 'front-left', strength: 0.7 } } }],
    };
    const result = await preview(shot, shot, leftLight);
    checkLocks(shot, result.raster);
    const edgeSpan = (row: number) => {
      const drops: number[] = [];
      let peak = 0;
      for (let x = 20; x < 170; x++) {
        const d = 250 - result.raster.data[(row * 180 + x) * 4]!;
        drops.push(d);
        if (d > peak) peak = d;
      }
      expect(peak).toBeGreaterThan(4);
      const loFirst = drops.findIndex(d => d >= peak * 0.2);
      const hiFirst = drops.findIndex(d => d >= peak * 0.8);
      return hiFirst - loFirst;
    };
    // Penumbra widens monotonically farther from the contact line (dy=2 vs dy=9).
    expect(edgeSpan(119)).toBeGreaterThan(edgeSpan(112));
  });

  it('samples ambient shadow chromaticity from existing floor shading and never crushes to pure black', async () => {
    const shot = studio(140, 140, false);
    for (let y = 0; y < 140; y++) {
      for (let x = 0; x < 140; x++) {
        const i = y * 140 + x;
        const p = i * 4;
        // Cool ambient shading on the left half of the floor, warmer lit floor on the right.
        if (x < 70) {
          shot.raster.data.set([222, 226, 232, 255], p);
        } else {
          shot.raster.data.set([236, 235, 232, 255], p);
        }
        if (x >= 35 && x <= 105 && y >= 25 && y <= 88) {
          shot.parts.product![i] = 255;
          shot.raster.data.set([75, 80, 90, 255], p);
        }
      }
    }
    const fullStrength = {
      ...programFixture,
      pre: [{ ...programFixture.pre[0]!, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 1 } } }],
    };
    const result = await preview(shot, shot, fullStrength);
    checkLocks(shot, result.raster);
    const p = (91 * 140 + 85) * 4;
    const beforeR = shot.raster.data[p]!, beforeB = shot.raster.data[p + 2]!;
    const afterR = result.raster.data[p]!, afterB = result.raster.data[p + 2]!;
    expect(afterB / afterR).toBeGreaterThan(beforeB / beforeR + 0.008);
    expect(Math.min(afterR, result.raster.data[p + 1]!, afterB)).toBeGreaterThan(30);
  });

  it.each([0.4, 0.5])('keeps a visible contact shadow on a pure white sweep at strength %s', async strength => {
    const makeSweep = (floor: number) => {
      const shot = studio(140, 140, false);
      for (let i = 0; i < shot.raster.data.length; i += 4) shot.raster.data.fill(floor, i, i + 3);
      for (let y = 25; y <= 88; y++) {
        for (let x = 35; x <= 105; x++) {
          const i = y * 140 + x;
          shot.parts.product![i] = 255;
          // The lowest strip of hardware and the neighbouring mark are the same white as the floor.
          if (y < 87) shot.raster.data.set([75, 80, 90, 255], i * 4);
        }
      }
      return shot;
    };
    const white = makeSweep(255);
    const layer = programFixture.pre[0]!;
    const program = {
      ...programFixture,
      pre: [{ ...layer, source: { ...layer.source, params: { ...layer.source.params, strength } } }],
    };
    const bright = await preview(white, white, program);
    const kept = renderLayerProgramPublication(white.raster, buildLayerProgramOperationRaster(bright).programSteps!).after;
    // Contact band: six rows under the base (row 88), across the product. On main before the clipped-white
    // ramp this read max drop 35 / 44 with 410 / 420 pixels down by 8 or more; the minimum is a readable contact.
    for (const after of [bright.raster, kept]) {
      const contact = darkened(white.raster, after, 35, 106, 89, 95);
      let strong = 0;
      for (let y = 89; y < 95; y++) {
        for (let x = 35; x < 106; x++) if (rgbDrop(white.raster, after, y * 140 + x) >= 8) strong++;
      }
      expect(contact.maxDrop).toBeGreaterThanOrEqual(12);
      expect(contact.maxDrop).toBeLessThanOrEqual(60);
      expect(strong).toBeGreaterThanOrEqual(100);
    }
    checkLocks(white, bright.raster);
    checkLocks(white, kept);
  });

  it('preserves the shadow reach relative to image height when Keep renders at 4× resolution', async () => {
    const makeSweep = (factor: number) => {
      const shot = studio(1000 * factor, 1200 * factor, false);
      for (let y = 240 * factor; y < 860 * factor; y++) {
        const row = y * shot.raster.width;
        shot.parts.product!.fill(255, row + 260 * factor, row + 740 * factor);
      }
      return shot;
    };
    const working = makeSweep(1);
    const native = makeSweep(4);
    const draft = await preview(working, native);
    const kept = renderLayerProgramPublication(native.raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
    const reach = (before: Raster, after: Raster, factor: number) => {
      const floorStart = 860 * factor;
      const x = 500 * factor;
      for (let y = before.height - 1; y >= floorStart; y--) {
        if (rgbDrop(before, after, y * before.width + x) > 0) return (y - floorStart + 1) / before.height;
      }
      return 0;
    };
    const previewReach = reach(working.raster, draft.raster, 1);
    const nativeReach = reach(native.raster, kept, 4);
    expect(previewReach).toBeGreaterThan(0);
    expect(Math.abs(nativeReach - previewReach), `preview=${previewReach}, native=${nativeReach}`)
      .toBeLessThanOrEqual(0.002);
  });
});
