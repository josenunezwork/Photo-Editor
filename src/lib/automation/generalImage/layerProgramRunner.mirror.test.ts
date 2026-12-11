import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  describeLayerProgramReplyRejection,
  generalImageLayerProgramReplyAllowed,
  parseGeneralImageLayerProgramReply,
  parseLayerProgram,
  parseReframeSpec,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import { issueLayerProgramFrameKeep, renderLayerProgramPublication } from './layerProgramKeep';
import * as runner from './layerProgramRunner';
import type { Layer, LayerProgram, NormRect, PartAtlas, PartAtlasPartMeta, Raster, ReframeSpec } from './layerProgramTypes';
import * as operationPlan from './operationPlanRunner';
import { encodeGeneralImagePixels } from './pixels';
import { runSource } from './sources';

// ag-mirror2: a frame may mirror the photo; keepReadable text moves to its mirrored place but keeps its own pixels.
// The draft and native Keep (2x the draft) share one geometry.
const W = 64, H = 48;
const PRODUCT = { x0: 8, y0: 12, x1: 28, y1: 36 };
const SECOND = { x0: 36, y0: 30, x1: 52, y1: 44 };
const TEXT = { x0: 48, y0: 0, x1: 60, y1: 12 };
type Box = typeof PRODUCT;
const inside = (b: Box, x: number, y: number) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;
const norm = (b: Box): NormRect => ({ left: b.x0 * 10_000 / W, top: b.y0 * 10_000 / H, right: b.x1 * 10_000 / W, bottom: b.y1 * 10_000 / H });

/** Asymmetric pixels everywhere (a flip is visible at every column), a striped caption, and translucent edges. */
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

function meta(id: string, kind: string, box: Box, reliable = true): PartAtlasPartMeta {
  return { id, kind, label: id, box: norm(box), coverage: 0.05, dominantRgb: [0, 0, 0], reliable };
}
const PARTS = [meta('product', 'product', PRODUCT), meta('second', 'product', SECOND), meta('caption', 'text', TEXT)];

function atlas(parts: readonly PartAtlasPartMeta[] = PARTS, native = { width: W, height: H }): PartAtlas {
  return {
    workingSize: { width: W, height: H }, nativeSize: native,
    getMask: () => null, isReliable: () => true, listPicks: () => [], listParts: () => parts.map(part => part.id),
    listPartMeta: () => parts, getPartMeta: ref => parts.find(part => 'part' in ref && part.id === ref.part) ?? null,
  };
}

const FRAME = {
  kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: 0, padding: 'transparent',
} as const satisfies ReframeSpec;
const mirrored = (axis: 'horizontal' | 'vertical', keepReadable?: readonly string[]): ReframeSpec =>
  ({ ...FRAME, mirror: axis, ...(keepReadable ? { keepReadable } : {}) });

function program(reframe: ReframeSpec, post: readonly Layer[] = []): LayerProgram {
  return { programId: 'mirror', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], pre: [], reframe, post };
}
const resolveMatte = (() => null) as unknown as Parameters<typeof runner.executeLayerProgram>[0]['resolveMatte'];

function execute(reframe: ReframeSpec, parts = PARTS, post: readonly Layer[] = [], extra: Partial<Parameters<typeof runner.executeLayerProgram>[0]> = {}) {
  return runner.executeLayerProgram({
    program: program(reframe, post), atlas: atlas(parts, { width: 2 * W, height: 2 * H }), cache: runner.createLayerRenderCache(),
    target: 'preview', workingSource: photo(), resolveMatte, runSource, ...extra,
  });
}

/** Independent expectation: plain index flip, then the text box's own pixels at its mirrored place. */
function expectedMirror(source: Raster, axis: 'horizontal' | 'vertical', keep: readonly Box[]): Uint8Array {
  const { width, height, data } = source;
  const out = new Uint8Array(data.length);
  const copy = (to: number, from: number) => out.set(data.subarray(from * 4, from * 4 + 4), to * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      copy(y * width + x, axis === 'horizontal' ? y * width + width - 1 - x : (height - 1 - y) * width + x);
    }
  }
  for (const b of keep) {
    for (let y = b.y0; y < b.y1; y += 1) {
      for (let x = b.x0; x < b.x1; x += 1) {
        const tx = axis === 'horizontal' ? width - b.x1 + (x - b.x0) : x;
        const ty = axis === 'horizontal' ? y : height - b.y1 + (y - b.y0);
        copy(ty * width + tx, y * width + x);
      }
    }
  }
  return out;
}

const binding = { documentId: 'doc-mirror', revision: 1, generation: 1 };
const digest = async (data: Uint8Array) => (await sha256Bytes(data)).slice(0, 16);

async function keepAtNative(execution: runner.LayerProgramExecutionResult) {
  const working = photo();
  const sourcePixels = encodeGeneralImagePixels(W, H, working.data)!;
  const issued = issueLayerProgramFrameKeep({ binding, sourcePixels, execution, nativeSize: { width: 2 * W, height: 2 * H } })!;
  expect(issued).not.toBeNull();
  const { verifyGeneralImageFrameKeep } = await import('./framing');
  expect(verifyGeneralImageFrameKeep(issued.frameKeep, binding, sourcePixels, issued.pixels)).toBe(true);
  return renderLayerProgramPublication(photo(2), issued.operationRaster.programSteps ?? []).base;
}

describe('mirrored frame (ag-mirror2)', () => {
  for (const axis of ['horizontal', 'vertical'] as const) {
    it(`${axis}: draft = flip(source) with the caption unflipped at its mirrored box; native Keep at 2x matches pixel for pixel`, async () => {
      const mirrorBefore = runner.layerFrameMirrorCount(), replayBefore = operationPlan.retainedFrameMirrorCount();
      const execution = await execute(mirrored(axis, ['caption']));
      expect(execution.aborted).toBe(false);
      expect(runner.layerFrameMirrorCount()).toBe(mirrorBefore + 1);
      const draft = execution.raster;
      expect({ width: draft.width, height: draft.height }).toEqual({ width: W, height: H });
      const expected = expectedMirror(photo(), axis, [TEXT]);
      const differing = draft.data.reduce((n, value, i) => n + (value !== expected[i] ? 1 : 0), 0);
      console.log(`[mirror] ${axis} draft bytes differing from flip+unflipped caption: ${differing}`);
      expect(differing).toBe(0);
      expect(execution.reframeFrame?.mirror).toEqual({ axis, keepReadable: [{ x: TEXT.x0, y: TEXT.y0, width: 12, height: 12 }] });
      // The source-grid snapshot stays unflipped: removal witnesses and Keep read the photo as it is.
      expect(execution.preReframeRaster?.data).toEqual(photo().data);

      const native = await keepAtNative(execution);
      expect({ width: native.width, height: native.height }).toEqual({ width: 2 * W, height: 2 * H });
      let off = 0;
      for (let Y = 0; Y < native.height; Y += 1) {
        for (let X = 0; X < native.width; X += 1) {
          const n = (Y * native.width + X) * 4, p = (Math.floor(Y / 2) * W + Math.floor(X / 2)) * 4;
          for (let c = 0; c < 4; c += 1) if (native.data[n + c] !== draft.data[p + c]) off += 1;
        }
      }
      console.log(`[mirror] ${axis} native Keep bytes differing from the 2x draft: ${off}`);
      expect(off).toBe(0);
      expect(operationPlan.retainedFrameMirrorCount()).toBeGreaterThan(replayBefore);
    });
  }

  it('the cached draft keeps the mirror on its retained frame', async () => {
    const cache = runner.createLayerRenderCache();
    const first = await execute(mirrored('horizontal', ['caption']), PARTS, [], { cache });
    const second = await execute(mirrored('horizontal', ['caption']), PARTS, [], { cache });
    expect(second.reframeFromCache).toBe(true);
    expect(second.reframeFrame?.mirror).toEqual(first.reframeFrame?.mirror);
    expect(await digest(second.raster.data)).toBe(await digest(first.raster.data));
    // An unmirrored frame never reuses the mirrored entry.
    const plain = await execute(FRAME, PARTS, [], { cache });
    expect(plain.reframeFromCache).toBe(false);
  });

  it('runner refusals: post layers, an executed reframe, a retained frame without the mirror, and bad keepReadable parts', async () => {
    const tone: Layer = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.1 }, opacity: 1 } };
    await expect(execute(mirrored('horizontal'), PARTS, [tone])).rejects.toThrow(/edits after a mirrored frame/);
    await expect(execute(mirrored('horizontal'), PARTS, [], {
      executeReframe: async source => ({ raster: source, frame: null }),
    })).rejects.toThrow(/cannot carry the mirror/);
    const plain = await execute(FRAME);
    await expect(execute(mirrored('horizontal'), PARTS, [], { retainedReframe: () => plain.reframeFrame! }))
      .rejects.toThrow(/kept framing has no mirror/);
    await expect(execute(mirrored('horizontal', ['missing']))).rejects.toThrow(/was not found/);
    await expect(execute(mirrored('horizontal', ['second']))).rejects.toThrow(/only marks, text, labels and logos/);
    const onProduct = meta('printed', 'label', { x0: 20, y0: 20, x1: 26, y1: 26 });
    await expect(execute(mirrored('horizontal', ['printed']), [...PARTS, onProduct])).rejects.toThrow(/overlaps the product/);
  });

  it('frames without mirror are byte-identical to main and never reach a mirror branch', async () => {
    const mirrorBefore = runner.layerFrameMirrorCount(), replayBefore = operationPlan.retainedFrameMirrorCount();
    // Digests recorded on main f5f1a69a4d with this fixture (no mirror key exists there).
    const preview = await execute(FRAME);
    expect(preview.reframeFrame && 'mirror' in preview.reframeFrame).toBe(false);
    const draft = await digest(preview.raster.data);
    const native = await digest((await keepAtNative(preview)).data);
    // A white-padded frame centred on the one product (the frame-marks path) resamples; it must not move either.
    const centred = await execute({ ...FRAME, padding: [255, 255, 255], marginPixels: 4 }, [PARTS[0]!, PARTS[2]!]);
    const centredDraft = await digest(centred.raster.data);
    const centredNative = await digest((await keepAtNative(centred)).data);
    console.log(`[mirror] unmirrored digests draft=${draft} native=${native} centred=${centredDraft} centredNative=${centredNative}`);
    expect(draft).toBe(MAIN_DIGESTS.draft);
    expect(native).toBe(MAIN_DIGESTS.native);
    expect(centredDraft).toBe(MAIN_DIGESTS.centred);
    expect(centredNative).toBe(MAIN_DIGESTS.centredNative);
    // A stored receipt without mirror parses to the same object and replays to the same bytes.
    const stored = JSON.parse(JSON.stringify(program(FRAME))) as unknown;
    const parsed = parseLayerProgram(stored)!;
    expect(parsed).toEqual(stored);
    expect(JSON.stringify(parsed.reframe)).toBe(JSON.stringify(FRAME));
    const replay = await runner.executeLayerProgram({
      program: parsed, atlas: atlas(PARTS, { width: 2 * W, height: 2 * H }), cache: runner.createLayerRenderCache(),
      target: 'preview', workingSource: photo(), resolveMatte, runSource,
    });
    expect(await digest(replay.raster.data)).toBe(MAIN_DIGESTS.draft);
    expect(runner.layerFrameMirrorCount()).toBe(mirrorBefore);
    expect(operationPlan.retainedFrameMirrorCount()).toBe(replayBefore);
  });
});

const MAIN_DIGESTS = { draft: '145ade9cf473710b', native: '9c526009f1b685bc', centred: '5aa30a71f6244626', centredNative: 'cceb5935f96e7af4' };

describe('mirror contract (ag-mirror2)', () => {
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
  const tone: Layer = { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.1 }, opacity: 1 } };
  const plan = (reframe: unknown, post: readonly Layer[] = []) => ({
    kind: 'layer-program-plan', queries: [], pre: [], post, reframe, summary: 'Mirror it.',
    intent: [{ id: 'i', layerId: 'reframe', say: 'Mirror the photo.' }],
  });
  const admit = (reframe: unknown, post: readonly Layer[] = []) => {
    const reply = parseGeneralImageLayerProgramReply(plan(reframe, post));
    if (!reply) return { parsed: false, reasons: [describeLayerProgramReplyRejection(plan(reframe, post))] };
    const reasons: string[] = [];
    return { parsed: true, admitted: generalImageLayerProgramReplyAllowed(reply, context, false, r => reasons.push(r)), reasons };
  };

  it('admits a mirrored frame with a readable caption and parses it with the two keys', () => {
    expect(admit(mirrored('horizontal', ['caption']))).toEqual({ parsed: true, admitted: true, reasons: [] });
    expect(parseReframeSpec(mirrored('vertical', ['caption']))).toMatchObject({ mirror: 'vertical', keepReadable: ['caption'] });
    expect(parseReframeSpec(FRAME)).toEqual(FRAME);
    expect(parseReframeSpec({ ...FRAME, mirror: null, keepReadable: null })).toEqual(FRAME);
  });

  it('each refusal fires with a plain reason', () => {
    const cases: [unknown, readonly Layer[], RegExp][] = [
      [{ kind: 'straighten', width: 0, height: 0, rotationDegrees: 2, mirror: 'horizontal' }, [], /mirror only goes on a frame reframe/],
      [{ kind: 'upscale', scale: 2, width: 0, height: 0, mirror: 'vertical' }, [], /mirror only goes on a frame reframe/],
      [{ ...FRAME, mirror: 'diagonal' }, [], /must be "horizontal" or "vertical"/],
      [{ ...FRAME, keepReadable: ['caption'] }, [], /keepReadable needs reframe.mirror/],
      [{ ...FRAME, mirror: 'horizontal', keepReadable: [] }, [], /must list 1 to 8 different part ids/],
      [{ ...FRAME, mirror: 'horizontal', keepReadable: ['caption', 'caption'] }, [], /must list 1 to 8 different part ids/],
      [mirrored('horizontal'), [tone], /cannot have post layers yet/],
      [mirrored('horizontal', ['ghost']), [], /unknown part ghost/],
      [mirrored('horizontal', ['product']), [], /is a product; only marks, text, labels and logos/],
      [mirrored('horizontal', ['printed']), [], /overlaps the product/],
    ];
    for (const [reframe, post, reason] of cases) {
      const verdict = admit(reframe, post);
      console.log(`[mirror] contract ${JSON.stringify(reframe).slice(0, 80)} -> ${JSON.stringify(verdict.reasons)}`);
      expect(verdict.admitted ?? false).toBe(false);
      expect(verdict.reasons.join(' ')).toMatch(reason);
    }
  });
});
