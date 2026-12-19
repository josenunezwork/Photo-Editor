import { describe, expect, it } from 'vitest';
import type { LayerProgram, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { COLOURS, H, W, inkColourGone, makeScene, productRetained, surroundFill, type Scene } from '@/lib/automation/generalImage/overlayCaption.fixture';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { OVERLAY_STROKES_RUNG, PRODUCT_COVER_EDIT_COPY, createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';

// Lettering printed over most of a product, through the Ask flow with a scripted planner on the synthetic caption scene
// (overlayCaption.fixture.ts). The local removal is refused for covering the product; with the image service allowed
// the next step is one paid regional edit over the lettering's padded box, judged by the existing paid checks. The
// provider is a stand-in that answers inside the registered zone; nothing leaves the machine.

type Provider = (scene: Scene, roi: PixelRect, inZone: (x: number, y: number) => boolean, crop: Raster) => Uint8Array;

/** A clean answer: the photo without the lettering inside the zone, garbage outside it (the pixel lock must drop it). */
const cleanProvider: Provider = (scene, roi, inZone, crop) => {
  const out = crop.data.slice();
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    const at = ((y + roi.y) * W + x + roi.x) * 4, to = (y * crop.width + x) * 4;
    if (inZone(x + roi.x, y + roi.y)) out.set(scene.clean.subarray(at, at + 4), to);
    else out.set([250, 0, 250, 255], to);
  }
  return out;
};

function register(model: NonNullable<ReturnType<typeof buildTier0SceneModel>>, name: string, alpha: Uint8Array, box: PixelRect) {
  const template = model.getPart('backdrop') ?? model.listParts()[0]!;
  const { unreliable: _unreliable, ...reliable } = template;
  const size = { width: W, height: H };
  model.registerPart({
    ...reliable, name, kind: 'custom', label: name, tier: 1, provenance: 'derived',
    bounds: { working: box, native: box, normalized: pixelBoxToNormalizedBox(box, size) },
    coverage: box.width * box.height / (W * H),
    mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: size }),
  });
}

interface Run {
  readonly imageServicesAllowed?: boolean;
  readonly provider?: Provider;
  /** The text layer's area: the caption's whole extent (the default), or a small box. */
  readonly area?: PixelRect;
}

/**
 * The fixture's caption kept only inside `band` (the clean photo elsewhere), so the lettering area holds all of it: a
 * caption across the middle of the product, its top and bottom edges clear of the lettering.
 */
function bandScene(scene: Scene, band: PixelRect): Scene {
  const marked = scene.clean.slice(), ink = new Uint8Array(W * H), shade = new Float32Array(W * H);
  for (let y = band.y; y < band.y + band.height; y++) for (let x = band.x; x < band.x + band.width; x++) {
    const i = y * W + x;
    marked.set(scene.marked.subarray(i * 4, i * 4 + 4), i * 4);
    ink[i] = scene.ink[i]!;
    shade[i] = scene.shade[i]!;
  }
  return { ...scene, marked, ink, shade };
}

async function runTextRemoval(scene: Scene, options: Run = {}) {
  const size = { width: W, height: H };
  const model = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(W, H, scene.marked)!, nativeSize: size, documentRevision: 'product-cover-paid' })!;
  const box = options.area ?? BAND;
  const alpha = new Uint8Array(W * H);
  for (let y = box.y; y < box.y + box.height; y++) alpha.fill(255, y * W + box.x, y * W + box.x + box.width);
  register(model, 'caption', alpha, box);
  const goal = 'Remove the text printed over the product.';
  const plan: LayerProgram = {
    programId: 'product-cover-paid', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], post: [], reframe: null, attempts: [],
    pre: [{ id: 'remove-text', kind: 'patch', where: { part: 'caption' }, source: { op: 'remove-mark', params: { ...pixelBoxToNormalizedBox(box, size) } }, detail: 'none' }],
    intent: [{ id: 'text', layerId: 'remove-text', say: 'Remove the text printed over the product' }],
  };
  const programs: LayerProgram[] = [];
  const paid: { roi: PixelRect; zone: Uint8Array; kind: string }[] = [];
  const trace: RegionalRepairTraceEvent[] = [];
  const journal: string[] = [];
  const raster: Raster = { width: W, height: H, data: scene.marked };
  const runSource: RunSourceFn = (source, crop, writeAlpha) => {
    if ('generative' in source) {
      const scope = paidMarkSourceScope(source)!;
      paid.push({ roi: scope.roi, zone: scope.alpha, kind: source.generative.kind ?? '' });
      const inZone = (x: number, y: number) => {
        const zx = x - scope.roi.x, zy = y - scope.roi.y;
        return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
      };
      return { ...crop, data: (options.provider ?? cleanProvider)(scene, crop.roi, inZone, crop) };
    }
    // A local fill takes whatever surrounds its matte (a stand-in for LaMa).
    const full = new Uint8Array(W * H);
    for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
      if (writeAlpha[y * crop.width + x]) full[(y + crop.roi.y) * W + x + crop.roi.x] = 255;
    }
    const filled = surroundFill(scene.marked, full);
    const out = crop.data.slice();
    for (let y = 0; y < crop.height; y++) {
      const from = ((y + crop.roi.y) * W + crop.roi.x) * 4;
      out.set(filled.subarray(from, from + crop.width * 4), y * crop.width * 4);
    }
    return { ...crop, data: out };
  };
  const outcome = await runLayerProgramFlow({
    programId: plan.programId, sourceSha256: plan.sourceSha256, goal, workingSource: raster,
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false,
      upscale: false, inpaintLamaAvailable: true, inpaintDonorAvailable: true, markRemoval: true, generativeEditAvailable: true,
      parts: [{ id: 'caption', kind: 'custom', label: 'text', reliable: true, box: pixelBoxToNormalizedBox(box, size) }] },
    atlas: model.toPartAtlas(raster), pace: 'until-complete', sharePreviews: false,
    imageServicesAllowed: options.imageServicesAllowed ?? true, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    hasImageServiceCapacity: () => true, hasPaidComparisonCapacity: () => true, checkPaidPatchPeople: async () => true,
    groundQuery: createSceneModelQueryResolver(model),
    runSource,
    competitionConfig: { enabledKinds: { removal: false } },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', queries: plan.queries, pre: plan.pre, post: plan.post, reframe: plan.reframe, intent: plan.intent, summary: goal }
      : { kind: 'layer-program-cannot-meet', layerId: 'remove-text', reason: 'Nothing else to try.', deliverBestDraft: true, summary: 'Nothing else to try.' },
    onProgram: program => { programs.push(program); },
    onRegionalRepairTrace: event => { trace.push(event); },
    onJournal: (_kind, text) => { journal.push(text); },
    review: async () => ({ state: 'clean', doubts: [] }),
  });
  const attempts = programs.flatMap(program => program.attempts).map(attempt => `${attempt.layerId} ${attempt.rung} ${attempt.outcome}`);
  return { outcome, programs, paid, trace, journal, attempts, box };
}

function delivered(run: Awaited<ReturnType<typeof runTextRemoval>>): Uint8Array | null {
  const { outcome } = run;
  if (outcome.status === 'completed') return outcome.execution.raster.data;
  return outcome.status === 'cannot-meet' && outcome.execution ? outcome.execution.raster.data : null;
}

/** A caption band across the product: most of it, but the product's top and bottom edges stay outside the edit. */
const BAND: PixelRect = { x: 65, y: 150, width: 290, height: 140 };

describe('large lettering over a product takes the paid regional edit when the local fill is refused', () => {
  it('sends one regional remove over the lettering box, keeps the clean answer, and never runs the strokes retry', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const run = await runTextRemoval(scene);
    expect(run.attempts.some(attempt => attempt.includes(OVERLAY_STROKES_RUNG))).toBe(false);
    expect(run.paid).toHaveLength(1);
    expect(run.paid[0]!.kind).toBe('remove');
    // The crop sent is the existing removal zone around the padded lettering box, clipped to the photo.
    const pad = Math.round(0.02 * Math.max(W, H));
    const { roi } = run.paid[0]!;
    expect(roi.x).toBeGreaterThanOrEqual(0);
    expect(roi.y).toBeGreaterThanOrEqual(0);
    expect(roi.x + roi.width).toBeLessThanOrEqual(W);
    expect(roi.y + roi.height).toBeLessThanOrEqual(H);
    expect(roi.x).toBeLessThanOrEqual(run.box.x - pad);
    expect(roi.x + roi.width).toBeGreaterThanOrEqual(run.box.x + run.box.width + pad);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', layerId: 'remove-text', admitted: true, gate: null }));
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'comparison', admitted: true }));
    expect(run.outcome.status).toBe('completed');
    const after = delivered(run)!;
    expect(inkColourGone(scene, after)).toBeGreaterThan(0.98);
    expect(productRetained(scene, after)).toBeGreaterThan(0.98);
    // The provider's garbage outside the zone never reaches the photo.
    let outside = 0;
    for (let i = 0; i < W * H; i++) if (after[i * 4] === 250 && after[i * 4 + 1] === 0) outside++;
    expect(outside).toBe(0);
  });

  it('without consent for the image service nothing is sent, and the local strokes retry runs as before', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const run = await runTextRemoval(scene, { imageServicesAllowed: false });
    expect(run.paid).toHaveLength(0);
    expect(run.attempts).toContain(`remove-text ${OVERLAY_STROKES_RUNG} applied`);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', admitted: false, gate: 'consent' }));
    expect(run.journal.filter(text => text === PRODUCT_COVER_EDIT_COPY.couldFinish)).toHaveLength(1);
    expect(run.outcome.status).toBe('cannot-meet');
  });

  it('small lettering the guard does not refuse stays on device: no paid route is weighed', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const run = await runTextRemoval(scene, { area: { x: BAND.x + 50, y: BAND.y, width: 40, height: 30 } });
    // Any paid call here is main's own witness route on the local draft, never the cover route.
    expect(run.trace.filter(event => event.route === 'product-cover')).toEqual([]);
    expect(run.trace.every(event => event.route === 'witness')).toBe(true);
    expect(run.attempts.some(attempt => attempt.includes('product-cover'))).toBe(false);
  });

  it('a paid answer that leaves the lettering is not used, and the strokes retry does not run after it', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    // The answer is clean except the lettering's left fifth, which it leaves as it was.
    const partial: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y;
        if (inZone(gx, gy) && gx < BAND.x + BAND.width / 5) out.set(s.marked.subarray((gy * W + gx) * 4, (gy * W + gx) * 4 + 4), (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: partial });
    expect(run.paid.length).toBeGreaterThanOrEqual(1);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'comparison', admitted: false }));
    expect(run.journal.some(text => text.startsWith(PRODUCT_COVER_EDIT_COPY.leftover))).toBe(true);
    expect(run.attempts.some(attempt => attempt.includes(OVERLAY_STROKES_RUNG))).toBe(false);
    // The paid draft is not what the run keeps.
    expect([...run.programs.at(-1)!.pre].some(layer => layer.kind === 'patch' && 'generative' in layer.source)).toBe(false);
  });

  it('a paid answer that repaints the product is not used, by the product-cover guard on what it changed', async () => {
    // The caption's whole extent: the edit spans the product.
    const scene = makeScene(COLOURS.red!, 12, 212, false);
    const { x0, y0, x1, y1 } = scene.extent;
    const extent: PixelRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    // Lettering gone, but the product under it repainted as panels 60 levels lighter or darker than it was.
    const relit: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let i = 0; i < crop.width * crop.height; i++) {
        const x = i % crop.width + roi.x, y = Math.floor(i / crop.width) + roi.y;
        if (!inZone(x, y)) continue;
        const shift = (Math.floor(x / 24) + Math.floor(y / 24)) % 2 ? 60 : -60;
        for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.max(0, Math.min(255, out[i * 4 + c]! + shift));
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: relit, area: extent });
    expect(run.paid.length).toBeGreaterThanOrEqual(1);
    expect(run.journal.some(text => text.startsWith(PRODUCT_COVER_EDIT_COPY.coversProduct(0).split(' 0%')[0]!))).toBe(true);
    expect([...run.programs.at(-1)!.pre].some(layer => layer.kind === 'patch' && 'generative' in layer.source)).toBe(false);
  });
});
