import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { verifyGeneralImageFrameKeep } from './framing';
import { retainedFrameTransform } from './framingRaster';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import {
  describeLayerProgramReplyRejection,
  generalImageLayerProgramReplyAllowed,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import { issueLayerProgramFrameKeep, renderLayerProgramPublication } from './layerProgramKeep';
import * as runner from './layerProgramRunner';
import type {
  AdjustmentNodeValue, Layer, LayerProgram, NormRect, PartAtlas, PartAtlasPartMeta, PartRef, Raster, ReframeSpec, ResolveMatteFn,
} from './layerProgramTypes';
import { renderRetainedOperationFrame } from './operationPlanRunner';
import { encodeGeneralImagePixels } from './pixels';
import { runSource } from './sources';

// ag-mirrorpost: layers after a mirrored frame are placed through the same flip as the pixels, so "mirror it and make
// it a bit brighter" runs as one program. Parts and the person's permission are mirrored before the frame warp;
// keepReadable boxes keep their own (unflipped) order. Unmirrored programs stay main's bytes.
const W = 64, H = 48;
const PRODUCT = { x0: 8, y0: 12, x1: 28, y1: 36 };
const TEXT = { x0: 48, y0: 0, x1: 60, y1: 12 };
/** A second product keeps the frame from centring on one subject, so the frame itself is the identity warp. */
const SECOND = { x0: 36, y0: 40, x1: 52, y1: 47 };
type Box = typeof PRODUCT;
const inside = (b: Box, x: number, y: number) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;
const norm = (b: Box): NormRect => ({ left: b.x0 * 10_000 / W, top: b.y0 * 10_000 / H, right: b.x1 * 10_000 / W, bottom: b.y1 * 10_000 / H });
/** The product's left half on the source grid: the only place the person allows the post edit. */
const LEFT_HALF = { x0: 8, y0: 12, x1: 18, y1: 36 };
/** The product's top half: the vertical case's one-sided region (the product spans rows the flip maps onto themselves). */
const TOP_HALF = { x0: 8, y0: 12, x1: 28, y1: 24 };
const HALF = { horizontal: LEFT_HALF, vertical: TOP_HALF } as const;
/** Background right of the product, clear of the caption: no product pixel is allowed. */
const OUTSIDE = { x0: 32, y0: 14, x1: 44, y1: 38 };

/** Asymmetric pixels everywhere (a flip is visible in every column), a striped caption, translucent edges. */
function photo(scale = 1): Raster {
  const width = W * scale, height = H * scale;
  const data = new Uint8Array(width * height * 4);
  for (let Y = 0; Y < height; Y += 1) {
    for (let X = 0; X < width; X += 1) {
      const x = Math.floor(X / scale), y = Math.floor(Y / scale);
      const rgb = inside(TEXT, x, y) ? ((x * 3 + y) % 4 < 2 ? [10, 10, 10] : [250, 250, 250])
        : inside(PRODUCT, x, y) ? [120, 70 + x, 40]
          : inside(SECOND, x, y) ? [30, 90, 150 + y]
          : [x * 3, y * 4, 100 + ((x + 2 * y) % 50)];
      const alpha = y === H - 1 ? 128 : x === 0 ? 200 : 255;
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, alpha], (Y * width + X) * 4);
    }
  }
  return { width, height, data };
}

function boxMask(b: Box, scale = 1): Uint8Array {
  const width = W * scale, height = H * scale;
  return Uint8Array.from({ length: width * height }, (_, i) => (inside(b, Math.floor((i % width) / scale), Math.floor(Math.floor(i / width) / scale)) ? 255 : 0));
}

function meta(id: string, kind: string, box: Box): PartAtlasPartMeta {
  return { id, kind, label: id, box: norm(box), coverage: 0.05, dominantRgb: [0, 0, 0], reliable: true };
}
const PARTS = [meta('product', 'product', PRODUCT), meta('second', 'product', SECOND), meta('caption', 'text', TEXT)];
const BOXES: Readonly<Record<string, Box>> = { product: PRODUCT, second: SECOND, caption: TEXT };

/** Parts are exact source-grid rectangles on the working grid and on the 2x native grid. */
function atlas(): PartAtlas {
  return {
    workingSize: { width: W, height: H }, nativeSize: { width: 2 * W, height: 2 * H },
    getMask: (ref, grid) => {
      const box = 'part' in ref ? BOXES[ref.part] : undefined;
      return box ? boxMask(box, grid === 'working' ? 1 : 2) : null;
    },
    isReliable: () => true, listPicks: () => [], listParts: () => PARTS.map(part => part.id),
    listPartMeta: () => PARTS, getPartMeta: ref => PARTS.find(part => 'part' in ref && part.id === ref.part) ?? null,
  };
}

/** The part's mask over the whole grid as the matte. */
const resolveMatte: ResolveMatteFn = (where, _protect, partAtlas, grid) => {
  const size = grid === 'working' ? partAtlas.workingSize : partAtlas.nativeSize;
  const alpha = partAtlas.getMask(where as PartRef, grid);
  if (!alpha) throw new Error('part missing');
  return { roi: { x: 0, y: 0, ...size }, alpha, band: new Uint8Array(size.width * size.height), reliable: true };
};

const FRAME = {
  kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: 0, padding: 'transparent',
} as const satisfies ReframeSpec;
const mirrored = (axis: 'horizontal' | 'vertical'): ReframeSpec => ({ ...FRAME, mirror: axis, keepReadable: ['caption'] });
const BRIGHTER: AdjustmentNodeValue = { type: 'exposure', params: { exposure: 0.5 }, opacity: 1 };
const brighten: Layer = { id: 'brighter', kind: 'adjust', where: { part: 'product' }, node: BRIGHTER };

function program(reframe: ReframeSpec, post: readonly Layer[] = [brighten]): LayerProgram {
  return { programId: 'mirror-post', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], pre: [], reframe, post };
}

function execute(reframe: ReframeSpec, permission: Box | null = LEFT_HALF, post?: readonly Layer[]) {
  return runner.executeLayerProgram({
    program: program(reframe, post), atlas: atlas(), cache: runner.createLayerRenderCache(), target: 'preview',
    workingSource: photo(), resolveMatte, runSource,
    userPermissionMask: permission ? { alpha: boxMask(permission), size: { width: W, height: H } } : null,
  });
}

/** Where a source pixel (x, y) lands: plain flip, except inside the caption, which moves whole and keeps its order. */
function place(axis: 'horizontal' | 'vertical', x: number, y: number): [number, number] {
  if (inside(TEXT, x, y)) {
    return axis === 'horizontal' ? [W - TEXT.x1 + (x - TEXT.x0), y] : [x, H - TEXT.y1 + (y - TEXT.y0)];
  }
  return axis === 'horizontal' ? [W - 1 - x, y] : [x, H - 1 - y];
}

/** Hand-built expectation: flip the photo, then brighten exactly where the source's product half landed. */
function expected(axis: 'horizontal' | 'vertical'): Uint8Array {
  const source = photo();
  const flipped = new Uint8Array(source.data.length);
  const region = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [tx, ty] = place(axis, x, y);
      flipped.set(source.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (ty * W + tx) * 4);
      if (inside(HALF[axis], x, y)) region[ty * W + tx] = 255;
    }
  }
  return applyAdjustmentNodeToRaster({ width: W, height: H, data: flipped }, { x: 0, y: 0, width: W, height: H }, region, BRIGHTER).data;
}

const differing = (a: Uint8Array, b: Uint8Array) => a.reduce((n, value, i) => n + (value !== b[i] ? 1 : 0), 0);
const binding = { documentId: 'doc-mirror-post', revision: 1, generation: 1 };
const digest = async (data: Uint8Array) => (await sha256Bytes(data)).slice(0, 16);

/** Native Keep at 2x through the production issue path, with the person's permission on the native grid. */
async function keepAtNative(execution: runner.LayerProgramExecutionResult, permission: Box | null = LEFT_HALF) {
  const sourcePixels = encodeGeneralImagePixels(W, H, photo().data)!;
  const issued = issueLayerProgramFrameKeep({ binding, sourcePixels, execution, nativeSize: { width: 2 * W, height: 2 * H } })!;
  expect(issued).not.toBeNull();
  expect(verifyGeneralImageFrameKeep(issued.frameKeep, binding, sourcePixels, issued.pixels)).toBe(true);
  return renderLayerProgramPublication(photo(2), issued.operationRaster.programSteps ?? [], permission ? boxMask(permission, 2) : undefined).after;
}

/** Bytes where native Keep differs from the 2x pixel-replicated draft, and the largest channel difference. */
function offFrom2xDraft(native: Raster, draft: Raster): Readonly<{ bytes: number; max: number }> {
  let bytes = 0, max = 0;
  for (let Y = 0; Y < native.height; Y += 1) {
    for (let X = 0; X < native.width; X += 1) {
      const n = (Y * native.width + X) * 4, p = (Math.floor(Y / 2) * W + Math.floor(X / 2)) * 4;
      for (let c = 0; c < 4; c += 1) {
        const d = Math.abs(native.data[n + c]! - draft.data[p + c]!);
        if (d) { bytes += 1; max = Math.max(max, d); }
      }
    }
  }
  return { bytes, max };
}

describe('post layers after a mirrored frame (ag-mirrorpost)', () => {
  for (const axis of ['horizontal', 'vertical'] as const) {
    it(`${axis}: the post edit lands on the product's mirrored half, the caption reads, native Keep at 2x matches`, async () => {
      const mappingBefore = runner.layerFrameMirrorMappingCount();
      const execution = await execute(mirrored(axis), HALF[axis]);
      expect(execution.aborted).toBe(false);
      expect(execution.reframeFrame?.mirror?.axis).toBe(axis);
      // Rule 12: the production runner reaches the mirrored mapping for the post layer (part mask, write scope, permission).
      const reached = runner.layerFrameMirrorMappingCount() - mappingBefore;
      console.log(`[mirror-post] ${axis} mirrored mappings reached for 1 post layer: ${reached}`);
      expect(reached).toBeGreaterThan(0);
      const draft = execution.raster;
      const off = differing(draft.data, expected(axis));
      console.log(`[mirror-post] ${axis} draft bytes differing from the hand-built image: ${off}`);
      expect(off).toBe(0);
      // The caption box holds the source caption's own pixels, unflipped.
      const tx = axis === 'horizontal' ? W - TEXT.x1 : TEXT.x0, ty = axis === 'horizontal' ? TEXT.y0 : H - TEXT.y1;
      const source = photo();
      for (let y = TEXT.y0; y < TEXT.y1; y += 1) {
        for (let x = TEXT.x0; x < TEXT.x1; x += 1) {
          const from = (y * W + x) * 4, to = ((ty + y - TEXT.y0) * W + tx + x - TEXT.x0) * 4;
          expect([...draft.data.subarray(to, to + 4)]).toEqual([...source.data.subarray(from, from + 4)]);
        }
      }

      // Native Keep at 2x: within the tolerance the same post edit has on an unmirrored frame (the 2x mask edge).
      const native = await keepAtNative(execution, HALF[axis]);
      expect({ width: native.width, height: native.height }).toEqual({ width: 2 * W, height: 2 * H });
      const nativeOff = offFrom2xDraft(native, draft);
      const plain = await execute(FRAME, HALF[axis]);
      const plainOff = offFrom2xDraft(await keepAtNative(plain, HALF[axis]), plain.raster);
      console.log(`[mirror-post] ${axis} native Keep vs 2x draft: mirrored ${JSON.stringify(nativeOff)} unmirrored ${JSON.stringify(plainOff)}`);
      expect(nativeOff.bytes).toBeLessThanOrEqual(plainOff.bytes);
      expect(nativeOff.max).toBeLessThanOrEqual(plainOff.max);
      expect(plainOff.max).toBeLessThan(16);
    });
  }

  it('a post layer whose permission lies outside the product after the mirror writes nothing, as on main', async () => {
    const plain = await execute(FRAME, OUTSIDE);
    expect(differing(plain.raster.data, photo().data)).toBe(0);
    const flipped = await execute(mirrored('horizontal'), OUTSIDE);
    const noEdit = await execute(mirrored('horizontal'), null, []);
    const off = differing(flipped.raster.data, noEdit.raster.data);
    console.log(`[mirror-post] outside permission: bytes changed by the post edit ${off}`);
    expect(off).toBe(0);
    const native = await keepAtNative(flipped, OUTSIDE);
    expect(offFrom2xDraft(native, noEdit.raster)).toEqual({ bytes: 0, max: 0 });
  });

  it('unmirrored programs with the same post layer are byte-identical to main and never reach the mirrored mapping', async () => {
    const mappingBefore = runner.layerFrameMirrorMappingCount();
    const preview = await execute(FRAME);
    const draft = await digest(preview.raster.data);
    const native = await digest((await keepAtNative(preview)).data);
    const noPermission = await digest((await execute(FRAME, null)).raster.data);
    console.log(`[mirror-post] unmirrored digests draft=${draft} native=${native} noPermission=${noPermission}`);
    expect({ draft, native, noPermission }).toEqual(MAIN_DIGESTS);
    expect(runner.layerFrameMirrorMappingCount()).toBe(mappingBefore);
  });
});

// Recorded on main de23dacbe6 with this fixture (main's runner and contract, see the lane report).
const MAIN_DIGESTS = { draft: '11ec937aa3a58ff7', native: '9eb5dafc4265438f', noPermission: '051a888028b72d8b' };

describe('mirror contract admits post layers (ag-mirrorpost)', () => {
  const scene: LayerProgramWireScene = {
    native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain',
    subject: { x: 8, y: 12, width: 20, height: 24 }, tilt: 0, corners: [], logoReference: false, upscale: false,
    parts: [
      { pick: 1, id: 'product', kind: 'product', label: 'Product', box: norm(PRODUCT), reliable: true },
      { pick: 2, id: 'caption', kind: 'text', label: 'Caption', box: norm(TEXT), reliable: true },
      { pick: 3, id: 'printed', kind: 'label', label: 'Printed label', box: norm({ x0: 20, y0: 20, x1: 26, y1: 26 }), reliable: true },
    ],
  };
  const context: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
  const tone: Layer = { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: BRIGHTER };
  const plan = (reframe: unknown, post: readonly Layer[]) => ({
    kind: 'layer-program-plan', queries: [], pre: [], post, reframe, summary: 'Mirror it and make it a bit brighter.',
    intent: [{ id: 'i', layerId: 'reframe', say: 'Mirror the photo.' }, { id: 'j', layerId: 'tone', say: 'Brighten the product.' }],
  });
  const admit = (reframe: unknown, post: readonly Layer[] = [tone]) => {
    const reply = parseGeneralImageLayerProgramReply(plan(reframe, post));
    if (!reply) return { admitted: false, reasons: [describeLayerProgramReplyRejection(plan(reframe, post))] };
    const reasons: string[] = [];
    return { admitted: generalImageLayerProgramReplyAllowed(reply, context, false, r => reasons.push(r)), reasons };
  };

  it('"mirror it and make it a bit brighter" is admitted; the other mirror refusals still fire', () => {
    expect(admit(mirrored('horizontal'))).toEqual({ admitted: true, reasons: [] });
    expect(admit({ ...FRAME, mirror: 'vertical' })).toEqual({ admitted: true, reasons: [] });
    const cases: [unknown, RegExp][] = [
      [{ ...FRAME, mirror: 'horizontal', keepReadable: ['ghost'] }, /unknown part ghost/],
      [{ ...FRAME, mirror: 'horizontal', keepReadable: ['product'] }, /is a product; only marks, text, labels and logos/],
      [{ ...FRAME, mirror: 'horizontal', keepReadable: ['printed'] }, /overlaps the product/],
    ];
    for (const [reframe, reason] of cases) {
      const verdict = admit(reframe);
      expect(verdict.admitted).toBe(false);
      expect(verdict.reasons.join(' ')).toMatch(reason);
    }
  });
});

// Fix round 1: an expanded frame's native callbacks re-base the transform on the native grid, but keepReadable boxes
// live on the retained frame's own grid. Native write limits / permission must land where Keep draws the pixels.
describe('expanded mirrored frame on the native grid', () => {
  const nativeFrameOf = (runner as { layerProgramNativeFrame?: typeof runner.layerProgramNativeFrame }).layerProgramNativeFrame
    // Before the fix the runner spread the native transform onto the frame inline; reproduce that so the test is red.
    ?? ((frame, nativeSize, output) => ({ ...frame, transform: retainedFrameTransform(frame, nativeSize, output) }));
  for (const axis of ['horizontal', 'vertical'] as const) {
    it(`native permission of a ${axis} keepReadable caption lands on Keep's caption pixels`, () => {
      const working = { width: 20, height: 10 }, native = { width: 40, height: 20 };
      const expand = axis === 'horizontal' ? { left: 4, top: 0, right: 4, bottom: 0 } : { left: 0, top: 3, right: 0, bottom: 3 };
      const base = runner.planLayerFrameExpansion(working, native, { kind: 'frame', expand } as ReframeSpec, 'preview')!;
      const frame = { ...base, mirror: { axis, keepReadable: [{ x: 2, y: 2, width: 4, height: 3 }] } };
      const out = { width: native.width + expand.left + expand.right, height: native.height + expand.top + expand.bottom };
      const mask = new Uint8Array(native.width * native.height);
      const rgba = new Uint8Array(mask.length * 4);
      for (let i = 0; i < mask.length; i += 1) rgba.set([0, 0, 0, 255], i * 4);
      // The caption box on the native grid (2x the working box).
      for (let y = 4; y < 10; y += 1) for (let x = 4; x < 12; x += 1) {
        mask[y * native.width + x] = 255;
        rgba.set([255, 0, 0, 255], (y * native.width + x) * 4);
      }
      const pixels = renderRetainedOperationFrame({ ...native, data: rgba }, out, frame);
      const truth: number[] = [];
      for (let i = 0; i < out.width * out.height; i += 1) if (pixels.data[i * 4]! > 200 && pixels.data[i * 4 + 1]! < 50) truth.push(i);
      expect(truth.length).toBeGreaterThan(0);
      const nativeFrame = nativeFrameOf(frame, native, out);
      const placed = runner.reframeLayerProgramPermission({ alpha: mask, size: native }, nativeFrame, out, true)!.alpha;
      const covered: number[] = [];
      for (let i = 0; i < placed.length; i += 1) if (placed[i]! > 127) covered.push(i);
      expect(covered).toEqual(truth);
    });
  }
});
