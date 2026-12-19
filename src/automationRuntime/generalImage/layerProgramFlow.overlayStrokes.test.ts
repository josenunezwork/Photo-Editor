import { describe, expect, it } from 'vitest';
import type { LayerProgram, PixelRect, Raster, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { COLOURS, H, W, inkColourGone, makeScene, numbersKept, productRetained, type Rgb, type Scene } from '@/lib/automation/generalImage/overlayCaption.fixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { isLocalProductRemovalRefusal } from '@/lib/automation/generalImage/removalProductCover';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { OVERLAY_STROKES_RUNG, PRODUCT_COVER_RUNG, adoptCoincidentProtectedMarks, createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';

// End to end through the Ask flow with a scripted planner, on the synthetic caption scene (overlayCaption.fixture.ts):
// the planner grounds the caption as its extent box (as the live run did) plus a corner logo on the backdrop. The
// extent is refused for covering the product, the host retries on the overlay's own strokes, the fill (a harmonic
// stand-in for LaMa: it takes whatever surrounds the matte) rebuilds each stroke from the product beside it, and the
// logo is removed too. No photo is read, nothing is paid.

const LOGO: PixelRect = { x: 330, y: 352, width: 44, height: 28 };
const LOGO_RGB: Rgb = [30, 30, 30];

function withLogo(scene: Scene): Uint8Array {
  const data = scene.marked.slice();
  for (let y = LOGO.y + 6; y < LOGO.y + LOGO.height - 6; y++) for (let x = LOGO.x + 6; x < LOGO.x + LOGO.width - 6; x++) {
    if ((x + y) % 7 < 4) data.set(LOGO_RGB, (y * W + x) * 4);
  }
  return data;
}

/**
 * A surround fill: each written pixel relaxes to the mean of its neighbours (harmonic), held by the unwritten pixels
 * around the crop's writes, read from the stage raster with a margin when the crop has none of its own.
 */
const surroundFillSource: RunSourceFn = (_source, crop, alpha, _ring, stage) => {
  const full = stage?.raster ?? crop;
  const origin = stage?.raster ? crop.roi : { x: 0, y: 0, width: crop.width, height: crop.height };
  const pad = 8;
  const x0 = Math.max(0, origin.x - pad), y0 = Math.max(0, origin.y - pad);
  const x1 = Math.min(full.width, origin.x + crop.width + pad), y1 = Math.min(full.height, origin.y + crop.height + pad);
  const width = x1 - x0, height = y1 - y0;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(full.data.subarray(((y0 + y) * full.width + x0) * 4, ((y0 + y) * full.width + x1) * 4), y * width * 4);
  const written: number[] = [];
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    if (alpha[y * crop.width + x]) written.push((origin.y - y0 + y) * width + origin.x - x0 + x);
  }
  for (let iter = 0; iter < 300; iter++) {
    for (const i of written) {
      const x = i % width, y = (i - x) / width;
      for (let c = 0; c < 3; c++) {
        let sum = 0, n = 0;
        if (x > 0) { sum += data[(i - 1) * 4 + c]!; n++; }
        if (x < width - 1) { sum += data[(i + 1) * 4 + c]!; n++; }
        if (y > 0) { sum += data[(i - width) * 4 + c]!; n++; }
        if (y < height - 1) { sum += data[(i + width) * 4 + c]!; n++; }
        data[i * 4 + c] = Math.round(sum / n);
      }
    }
  }
  const out = crop.data.slice();
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    const from = ((origin.y - y0 + y) * width + origin.x - x0 + x) * 4;
    out.set(data.subarray(from, from + 3), (y * crop.width + x) * 4);
  }
  return { ...crop, data: out };
};

function register(scene: ReturnType<typeof buildTier0SceneModel> & object, name: string, alpha: Uint8Array, box: PixelRect, kind: 'mark' | 'custom') {
  const template = scene.getPart('backdrop') ?? scene.listParts()[0]!;
  const { unreliable: _unreliable, ...reliable } = template;
  const size = { width: W, height: H };
  scene.registerPart({
    ...reliable, name, kind, label: name, tier: 1, provenance: 'derived', ...(kind === 'mark' ? { markCore: alpha } : {}),
    bounds: { working: box, native: box, normalized: pixelBoxToNormalizedBox(box, size) },
    coverage: box.width * box.height / (W * H),
    mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: size }),
  });
}

function captionModel(scene: Scene) {
  const marked = withLogo(scene);
  const size = { width: W, height: H };
  const model = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(W, H, marked)!, nativeSize: size, documentRevision: 'overlay-strokes-flow',
  })!;
  const { x0, y0, x1, y1 } = scene.extent;
  const extentBox = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const extent = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) extent.fill(255, y * W + x0, y * W + x1);
  const logo = new Uint8Array(W * H);
  for (let y = LOGO.y; y < LOGO.y + LOGO.height; y++) logo.fill(255, y * W + LOGO.x, y * W + LOGO.x + LOGO.width);
  register(model, 'caption', extent, extentBox, 'custom');
  register(model, 'logo', logo, LOGO, 'mark');
  return { marked, size, model, extentBox, extent };
}

interface CaptionRun {
  readonly goal?: string;
  /** The caption layer's own intent and Source. */
  readonly textSay?: string;
  readonly textSource?: Source;
  /** Without the logo layer (and its review finding). */
  readonly noLogo?: boolean;
}

async function runCaptionRemoval(scene: Scene, options: CaptionRun = {}) {
  const { marked, size, model, extentBox } = captionModel(scene);
  const goal = options.goal ?? 'Remove the text printed over the product and the corner logo.';
  const extentNorm = pixelBoxToNormalizedBox(extentBox, size);
  const plan: LayerProgram = {
    programId: 'overlay-strokes', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], post: [], reframe: null, attempts: [],
    pre: [
      { id: 'remove-text', kind: 'patch', where: { part: 'caption' }, source: options.textSource ?? { op: 'remove-mark', params: { ...extentNorm } }, detail: 'none' },
      ...options.noLogo ? [] : [{ id: 'remove-logo', kind: 'patch' as const, where: { part: 'logo' }, source: { inpaint: 'lama' as const }, detail: 'none' as const }],
    ],
    intent: [
      { id: 'text', layerId: 'remove-text', say: options.textSay ?? 'Remove the text printed over the product' },
      ...options.noLogo ? [] : [{ id: 'logo', layerId: 'remove-logo', say: 'Remove the corner logo' }],
    ],
  };
  const programs: LayerProgram[] = [];
  const turns: string[] = [];
  const sources: string[] = [];
  const raster: Raster = { width: W, height: H, data: marked };
  const outcome = await runLayerProgramFlow({
    programId: plan.programId, sourceSha256: plan.sourceSha256, goal, workingSource: raster,
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false,
      upscale: false, inpaintLamaAvailable: true, inpaintDonorAvailable: true, markRemoval: true,
      parts: [
        { id: 'caption', kind: 'custom', label: 'text', reliable: true, box: pixelBoxToNormalizedBox(extentBox, size) },
        { id: 'logo', kind: 'mark', label: 'logo', reliable: true, box: pixelBoxToNormalizedBox(LOGO, size) },
      ] },
    atlas: model.toPartAtlas(raster), pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    groundQuery: createSceneModelQueryResolver(model),
    runSource: (source, crop, alpha, ring, stage) => { sources.push(JSON.stringify(source)); return surroundFillSource(source, crop, alpha, ring, stage); },
    competitionConfig: { enabledKinds: { removal: false } },
    propose: async context => {
      turns.push(context.mode);
      if (context.mode === 'plan') {
        const { queries, pre, post, reframe, intent } = plan;
        return { kind: 'layer-program-plan', queries, pre, post, reframe, intent, summary: goal };
      }
      return { kind: 'layer-program-cannot-meet', layerId: context.repair?.targetLayerId ?? 'remove-text',
        reason: 'Nothing else to try.', deliverBestDraft: true, summary: 'Nothing else to try.' };
    },
    onProgram: program => { programs.push(program); },
    // The scripted reviewer passes a draft whose lettering colour is gone and whose logo is gone.
    review: async ({ after }) => {
      const leftInk = inkColourGone(scene, after.data) < 0.98;
      let logoLeft = 0;
      if (!options.noLogo) for (let y = LOGO.y; y < LOGO.y + LOGO.height; y++) for (let x = LOGO.x; x < LOGO.x + LOGO.width; x++) if (after.data[(y * W + x) * 4]! < 120) logoLeft++;
      const doubts = [
        ...(leftInk ? [{ layerId: 'remove-text', primitive: 'edit-effect' as const, about: 'what' as const, box: null, from: 'review' as const,
          gating: true, note: 'Lettering remains.' }] : []),
        ...(logoLeft ? [{ layerId: 'remove-logo', primitive: 'edit-effect' as const, about: 'what' as const, box: null, from: 'review' as const,
          gating: true, note: 'The logo remains.' }] : []),
      ];
      return doubts.length ? { state: 'look', doubts } : { state: 'clean', doubts: [] };
    },
  });
  const attempts = (programs.at(-1)?.attempts ?? []).map(attempt => `${attempt.layerId} ${attempt.rung} ${attempt.outcome}`);
  return { outcome, programs, turns, sources, attempts, marked };
}

function logoPixelsLeft(data: Uint8Array): number {
  let left = 0;
  for (let y = LOGO.y; y < LOGO.y + LOGO.height; y++) for (let x = LOGO.x; x < LOGO.x + LOGO.width; x++) if (data[(y * W + x) * 4]! < 120) left++;
  return left;
}

function expectStrokesRoute(run: Awaited<ReturnType<typeof runCaptionRemoval>>) {
  const refusal = run.programs.flatMap(program => program.attempts).find(attempt => attempt.outcome === 'refused');
  expect(refusal?.layerId).toBe('remove-text');
  expect(refusal?.rung).toBe(PRODUCT_COVER_RUNG);
  expect(isLocalProductRemovalRefusal(refusal?.reason)).toBe(true);
  expect(run.attempts).toContain(`remove-text ${OVERLAY_STROKES_RUNG} applied`);
  // A matte fault excludes no Source: the retried layer keeps its own.
  const retried = run.programs.at(-1)?.pre.find(layer => layer.id === 'remove-text');
  expect(retried?.kind === 'patch' ? retried.source : null).toMatchObject({ op: 'remove-mark' });
  expect(run.programs.at(-1)?.queries.some(entry => entry.query.kind === 'overlay-strokes')).toBe(true);
  // No planner turn was needed to tighten the matte.
  expect(run.turns).toEqual(['plan']);
}

/** The draft the run delivers: the completed one, or the best draft a cannot-meet keeps. */
function deliveredRaster(run: Awaited<ReturnType<typeof runCaptionRemoval>>): Uint8Array | null {
  const { outcome } = run;
  if (outcome.status === 'completed') return outcome.execution.raster.data;
  return outcome.status === 'cannot-meet' && outcome.deliverBestDraft && outcome.execution ? outcome.execution.raster.data : null;
}

describe('overlaid lettering on a product, through the Ask flow', () => {
  it.each(Object.entries(COLOURS).flatMap(([name, colour]) => [6, 12].map(cell => ({ name, colour, cell }))))(
    'refuses the extent, retries on the strokes, removes the lettering and the logo, keeps the product ($name, $cell px cells)',
    async ({ colour, cell }) => {
      const scene = makeScene(colour, cell, 212, false);
      const run = await runCaptionRemoval(scene);
      expectStrokesRoute(run);
      // The stand-in fill is harmonic, so where a stroke touches a door number the device's own seam check can hold
      // the run open; the delivered draft is then the kept best draft, and the check is the only open finding.
      if (run.outcome.status === 'cannot-meet') {
        expect(run.outcome.verdict.doubts.every(doubt => doubt.from === 'measured' && doubt.layerId === 'remove-text'
          && !isLocalProductRemovalRefusal(doubt.note))).toBe(true);
      } else expect(run.outcome.status).toBe('completed');
      const after = deliveredRaster(run);
      expect(after).not.toBeNull();
      expect(productRetained(scene, after!)).toBeGreaterThan(0.95);
      // A completed draft has no lettering colour left. A held draft is the best draft as the device's own checks left
      // it: around the door numbers the surgical step restores source pixels, lettering included (measured on the
      // 12 px captions: 80-87% of the lettering gone, the rest at the numbers' row).
      expect(inkColourGone(scene, after!)).toBeGreaterThan(run.outcome.status === 'completed' ? 0.98 : 0.75);
      expect(numbersKept(scene, after!, new Uint8Array(W * H))).toBeGreaterThan(0.95);
      // The corner logo's result is in the delivered draft, and both steps are in the delivered program and traces.
      expect(logoPixelsLeft(after!)).toBe(0);
      const delivered = run.outcome.status === 'completed' || run.outcome.status === 'cannot-meet' ? run.outcome : null;
      expect(delivered?.program?.intent.map(item => item.layerId).sort()).toEqual(['remove-logo', 'remove-text']);
      expect([...new Set(delivered?.execution?.traces.map(trace => trace.layerId))].filter(id => !id.startsWith('$')).sort())
        .toEqual(['remove-logo', 'remove-text']);
    });

  it('the logo layer names the corner mark the scene protects, so its pixels are written, not kept', async () => {
    const run = await runCaptionRemoval(makeScene(COLOURS.blue!, 6, 212, false));
    const logo = run.programs.at(-1)?.pre.find(layer => layer.id === 'remove-logo');
    expect(logo?.where).toEqual({ union: [{ part: 'logo' }, { part: 'corner-mark:bottom-right' }] });
  });

  it('with panel seams: the kept draft still has the product and its numbers, and no lettering or logo', async () => {
    const scene = makeScene(COLOURS.red!, 6);
    const run = await runCaptionRemoval(scene);
    expectStrokesRoute(run);
    const execution = 'execution' in run.outcome ? run.outcome.execution : null;
    expect(execution).not.toBeNull();
    const after = execution!.raster.data;
    expect(productRetained(scene, after)).toBeGreaterThan(0.95);
    expect(inkColourGone(scene, after)).toBeGreaterThan(0.98);
    expect(numbersKept(scene, after, new Uint8Array(W * H))).toBeGreaterThan(0.99);
    expect(logoPixelsLeft(after)).toBe(0);
  });

  it('pale lettering on a pale product: stops honestly and never erases the product', async () => {
    const scene = makeScene([226, 216, 204], 12, 212, false);
    const run = await runCaptionRemoval(scene);
    expect(run.attempts).toContain(`remove-text ${OVERLAY_STROKES_RUNG} applied`);
    expect(run.outcome.status).not.toBe('completed');
    const execution = 'execution' in run.outcome ? run.outcome.execution : null;
    // Whatever draft is kept, the product is intact: the lettering was not separable, so it was not touched.
    if (execution) expect(productRetained(scene, execution.raster.data)).toBeGreaterThan(0.95);
    expect(run.outcome.status).toBe('cannot-meet');
    // The stop says why, in the person's terms.
    expect(run.outcome.status === 'cannot-meet' ? run.outcome.reason : '').toMatch(/too close to the product.s own colour/);
  });
});

describe('the automatic strokes retry is for lettering and marks only', () => {
  // Review 2 (finding 1): on a photo with no overlay the "strokes" in a refused box are the product's own thin dark
  // detail, so a shadow removal refused for covering the product must not be moved onto them and filled.
  it('a cover refusal for "Remove the shadow across the unit" gets no strokes retry, and the detail is untouched', async () => {
    const scene = makeScene(COLOURS.blue!, 6, 212, false);
    const run = await runCaptionRemoval(scene, {
      goal: 'Remove the shadow across the unit.', textSay: 'Remove the shadow across the unit', noLogo: true,
    });
    const refusal = run.programs.flatMap(program => program.attempts).find(attempt => attempt.outcome === 'refused');
    expect(refusal?.rung).toBe(PRODUCT_COVER_RUNG);
    expect(run.attempts.some(attempt => attempt.includes(OVERLAY_STROKES_RUNG))).toBe(false);
    expect(run.programs.some(program => program.queries.some(entry => entry.query.kind === 'overlay-strokes'))).toBe(false);
    // The lettering stands in for the product's own thin dark detail: none of it on the product is written.
    const after = deliveredRaster(run) ?? run.marked;
    let detail = 0, changed = 0;
    for (let i = 0; i < W * H; i++) {
      if (!scene.ink[i] || !scene.product[i]) continue;
      detail++;
      if ([0, 1, 2].some(c => after[i * 4 + c] !== run.marked[i * 4 + c])) changed++;
    }
    expect(detail).toBeGreaterThan(0);
    expect(changed).toBe(0);
  });
});

describe('a corner logo is adopted only when the person asked for it', () => {
  // Review 2 (finding 3): adoption lifts the scene's own protection of the corner logo, which is the only guard against
  // a layer the planner mis-grounded onto it, so the request and the layer must both ask to remove a logo.
  const scene = makeScene(COLOURS.blue!, 6, 212, false);
  const { marked, model } = captionModel(scene);
  const atlas = model.toPartAtlas({ width: W, height: H, data: marked });
  const program = (say: string): LayerProgram => ({
    programId: 'adopt', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], post: [], reframe: null, attempts: [],
    pre: [{ id: 'remove-logo', kind: 'patch', where: { part: 'logo' }, source: { inpaint: 'lama' }, detail: 'none' }],
    intent: [{ id: 'logo', layerId: 'remove-logo', say }],
  });
  const whereOf = (next: LayerProgram) => next.pre[0]!.where;

  it('a logo layer under a logo request takes the corner mark', () => {
    expect(whereOf(adoptCoincidentProtectedMarks(program('Remove the corner logo'), atlas, resolveMatte,
      'Remove the text printed over the product and the corner logo.'))).toEqual({ union: [{ part: 'logo' }, { part: 'corner-mark:bottom-right' }] });
  });

  it.each([
    ['Remove the dust', 'Remove the dust on the unit.'],
    ['Remove the dust', 'Remove the text printed over the product and the corner logo.'],
    ['Remove the scratch near the logo', 'Remove the scratches and the logo.'],
    ['Remove the corner logo', 'Remove the dust on the unit.'],
    ['Remove the corner logo', 'Make the unit brighter.'],
  ])('"%s" for "%s" leaves the corner mark protected', (say, goal) => {
    expect(whereOf(adoptCoincidentProtectedMarks(program(say), atlas, resolveMatte, goal))).toEqual({ part: 'logo' });
  });

  it('door digits and labels inside the target are never adopted', () => {
    const logoMask = atlas.getMask({ part: 'logo' }, 'working')!;
    const metaOf = (id: string, kind: string) => ({ id, kind, label: kind, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
      coverage: 0.01, dominantRgb: [30, 30, 30] as const, reliable: true });
    const extra: Record<string, ReturnType<typeof metaOf>> = { 'door-digits': metaOf('door-digits', 'text'), 'door-label': metaOf('door-label', 'label') };
    const wrapped: typeof atlas = {
      ...atlas,
      listEdgeProtectedParts: () => Object.keys(extra),
      isReliable: ref => 'part' in ref && ref.part in extra ? true : atlas.isReliable(ref),
      getPartMeta: ref => 'part' in ref && ref.part in extra ? extra[ref.part]! : atlas.getPartMeta?.(ref) ?? null,
      getMask: (ref, grid, roi) => 'part' in ref && ref.part in extra ? logoMask : atlas.getMask(ref, grid, roi),
    };
    expect(whereOf(adoptCoincidentProtectedMarks(program('Remove the corner logo'), wrapped, resolveMatte,
      'Remove the corner logo.'))).toEqual({ part: 'logo' });
  });
});
