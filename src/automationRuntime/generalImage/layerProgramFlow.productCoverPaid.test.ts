import { describe, expect, it } from 'vitest';
import type { Layer, LayerProgram, PixelRect, Raster, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { COLOURS, H, PRODUCT, W, dilate, inkColourGone, makeScene, productRetained, surroundFill, type Scene } from '@/lib/automation/generalImage/overlayCaption.fixture';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { OVERLAY_STROKES_RUNG, PRODUCT_COVER_EDIT_COPY, PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK, PRODUCT_COVER_EDIT_MAX_RIM_STEP, createSceneModelQueryResolver, measureLetteringLeft, runLayerProgramFlow, type GeneralImageDevLastRun } from './layerProgramFlow';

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
  /** Whether the text layer's target counts as confirmed (grounded on an earlier pass); true by default. */
  readonly confirmed?: boolean;
  /** The text layer's stated intent. */
  readonly say?: string;
  /** Lets the host admit a second paid call. */
  readonly secondCall?: boolean;
  /** The host's image-service capacity runs out once the paid edit is dispatched, before its request goes out. */
  readonly capacityDropsAtCall?: boolean;
  /** Capacity runs out once this many paid edits were dispatched (the last one's request never goes out). */
  readonly capacityDropsAtDispatch?: number;
  /** The text layer's local Source (main's mark removal by default). */
  readonly source?: Source;
  /** What the local fill leaves: the surround (the default), a half-contrast ghost of the lettering, or the clean photo. */
  readonly localFill?: 'surround' | 'ghost' | 'clean';
  /** The session's spent-removal book, shared across runs. */
  readonly spent?: Set<string>;
  /** Layers ahead of the text layer in `pre`, with the parts they need. */
  readonly earlier?: readonly Extract<Layer, { kind: 'patch' }>[];
  readonly extraParts?: Readonly<Record<string, PixelRect>>;
  /** The text layer is a planner's find query for the lettering (unconfirmed until a pixel witness confirms it). */
  readonly findNoun?: string;
  /** Receives each pass's paid-eligibility reasons. */
  readonly onEligibility?: (reasons: readonly string[]) => void;
  /**
   * The program as a live planner wrote it for a shop photo (2026-12-19): an overlay-strokes query near the caption, a
   * LaMa patch on it, and a corner-mark patch on a numbered part, with the planner's own wording.
   */
  readonly liveShaped?: boolean;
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
  for (const [name, rect] of Object.entries(options.extraParts ?? {})) {
    const part = new Uint8Array(W * H);
    for (let y = rect.y; y < rect.y + rect.height; y++) part.fill(255, y * W + rect.x, y * W + rect.x + rect.width);
    register(model, name, part, rect);
  }
  const goal = 'Remove the text printed over the product.';
  const corner = model.listNumberedParts().find(entry => entry.part.name === 'corner-logo')?.pick;
  const plan: LayerProgram = options.liveShaped ? {
    programId: 'product-cover-live', sourceSha256: 'a'.repeat(64), steerEpoch: 0, post: [], reframe: null, attempts: [],
    queries: [{ id: 'overlay-text', query: { kind: 'overlay-strokes', near: pixelBoxToNormalizedBox(paddedBox(box, 1), size) } }],
    pre: [
      { id: 'remove-text', kind: 'patch', where: { part: 'overlay-text' }, source: { inpaint: 'lama' }, detail: 'none' },
      { id: 'patch-corner-logo', kind: 'patch', where: { pick: corner! }, source: { op: 'remove-corner-mark', params: { corner: 'bottom-right' } }, detail: 'none' },
    ],
    intent: [
      { id: 'remove-overlay-text', layerId: 'remove-text', say: 'Remove the red text overlaid on the unit' },
      { id: 'remove-corner-logo', layerId: 'patch-corner-logo', say: 'Remove the logo in the bottom-right corner' },
    ],
  } : {
    programId: 'product-cover-paid', sourceSha256: 'a'.repeat(64), steerEpoch: 0, post: [], reframe: null, attempts: [],
    queries: options.findNoun ? [{ id: 'text', query: { kind: 'find', noun: options.findNoun, count: 'all' } }] : [],
    pre: [...(options.earlier ?? []),
      { id: 'remove-text', kind: 'patch', where: { part: options.findNoun ? 'text' : 'caption' }, source: options.source ?? { op: 'remove-mark', params: { ...pixelBoxToNormalizedBox(box, size) } }, detail: 'none' }],
    intent: [{ id: 'text', layerId: 'remove-text', say: options.say ?? 'Remove the text printed over the product' }],
  };
  const programs: LayerProgram[] = [];
  const paid: { roi: PixelRect; zone: Uint8Array; kind: string }[] = [];
  const trace: RegionalRepairTraceEvent[] = [];
  const journal: string[] = [];
  const raster: Raster = { width: W, height: H, data: scene.marked };
  const runSource: RunSourceFn = (source, crop, writeAlpha, ring) => {
    if ('generative' in source) {
      const scope = paidMarkSourceScope(source)!;
      paid.push({ roi: scope.roi, zone: scope.alpha, kind: source.generative.kind ?? '' });
      const inZone = (x: number, y: number) => {
        const zx = x - scope.roi.x, zy = y - scope.roi.y;
        return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
      };
      // Through the editor's own generative Source, as the app runs it: only the provider port is a stand-in.
      return generativeSourcePlugin.execute(source, crop, writeAlpha, ring, {
        runGenerative: async () => ({ ...crop, data: (options.provider ?? cleanProvider)(scene, crop.roi, inZone, crop) }),
      });
    }
    // A local fill takes whatever surrounds its matte (a stand-in for LaMa), or leaves the lettering at half its
    // contrast (the ghost the live fills leave), or restores the clean photo.
    const full = new Uint8Array(W * H);
    for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
      if (writeAlpha[y * crop.width + x]) full[(y + crop.roi.y) * W + x + crop.roi.x] = 255;
    }
    const filled = options.localFill === 'clean' ? scene.clean
      : options.localFill === 'ghost' ? scene.marked.map((value, i) => i % 4 === 3 ? value : Math.round((value + scene.clean[i]!) / 2))
        : surroundFill(scene.marked, full);
    const out = crop.data.slice();
    for (let y = 0; y < crop.height; y++) {
      const from = ((y + crop.roi.y) * W + crop.roi.x) * 4;
      out.set(filled.subarray(from, from + crop.width * 4), y * crop.width * 4);
    }
    return { ...crop, data: out };
  };
  let dispatched = false, dispatches = 0;
  const outcome = await runLayerProgramFlow({
    programId: plan.programId, sourceSha256: plan.sourceSha256, goal, workingSource: raster,
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: options.liveShaped ? ['bottom-right'] : [], logoReference: false,
      upscale: false, inpaintLamaAvailable: true, inpaintDonorAvailable: true, markRemoval: true, generativeEditAvailable: true,
      // The task's own scene parts (product, backdrop, …) as the editor lists them, then the caption.
      parts: [...model.listNumberedParts().map(({ pick, part }) => ({ id: part.name, pick, kind: part.kind, label: part.label, reliable: !part.unreliable,
        box: { left: part.bounds.normalized.left, top: part.bounds.normalized.top, right: part.bounds.normalized.right, bottom: part.bounds.normalized.bottom } })),
      { id: 'caption', kind: 'custom', label: 'text', reliable: true, box: pixelBoxToNormalizedBox(box, size) }] },
    atlas: model.toPartAtlas(raster), pace: 'until-complete', sharePreviews: false,
    imageServicesAllowed: options.imageServicesAllowed ?? true, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    hasImageServiceCapacity: () => !dispatched, hasPaidComparisonCapacity: () => true, checkPaidPatchPeople: async () => true,
    ...(options.confirmed === false ? {} : { previouslyGroundedLayerIds: new Set(['remove-text']) }),
    ...(options.secondCall ? { maySendAnotherPaidCall: () => true } : {}),
    ...(options.spent ? { spentPaidRemovals: options.spent } : {}),
    groundQuery: createSceneModelQueryResolver(model),
    // No person in the synthetic photo: the mark-people probe clears, as the detector does live.
    sceneModel: Object.assign(model, { markClearsPeople: async () => true }),
    runSource,
    competitionConfig: { enabledKinds: { removal: false } },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', queries: plan.queries, pre: plan.pre, post: plan.post, reframe: plan.reframe, intent: plan.intent, summary: goal }
      : { kind: 'layer-program-cannot-meet', layerId: 'remove-text', reason: 'Nothing else to try.', deliverBestDraft: true, summary: 'Nothing else to try.' },
    onProgram: program => { programs.push(program); },
    onRepairStarted: () => {
      dispatches++;
      if (options.capacityDropsAtCall || dispatches === options.capacityDropsAtDispatch) dispatched = true;
    },
    onRegionalRepairTrace: event => { trace.push(event); },
    onPaidRescueTrace: event => { if (event.kind === 'eligibility') options.onEligibility?.(event.reports.map(report => report.reason)); },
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

/** `box` padded by `scale` times 2% of the photo's longer side, clipped to the photo. */
function paddedBox(box: PixelRect, scale: number): PixelRect {
  const pad = Math.round(0.02 * scale * Math.max(W, H));
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
  return { x, y, width: Math.min(W, box.x + box.width + pad) - x, height: Math.min(H, box.y + box.height + pad) - y };
}

/** A caption band across the product: most of it, but the product's top and bottom edges stay outside the edit. */
const BAND: PixelRect = { x: 65, y: 150, width: 290, height: 140 };

/** The live-shaped run: the band caption, a small logo on the bottom-right corner, and a LaMa fill that leaves a ghost. */
async function runLiveShaped(provider?: Provider) {
    // A small dark logo on the backdrop's bottom-right corner, which the clean photo does not have.
    const base = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND), logo: PixelRect = { x: W - 40, y: H - 30, width: 32, height: 22 };
    const marked = base.marked.slice();
    for (let y = logo.y + 6; y < logo.y + logo.height - 6; y++) for (let x = logo.x + 6; x < logo.x + logo.width - 6; x++) marked.set([30, 60, 140, 255], (y * W + x) * 4);
    const scene: Scene = { ...base, marked };
    // The local fill leaves the lettering at half its contrast, as LaMa left it live.
    return { scene, run: await runTextRemoval(scene, { liveShaped: true, localFill: 'ghost', extraParts: { 'corner-logo': logo }, ...(provider ? { provider } : {}) }) };
}

/** A light shelf inside the open door of `doorScene`, on the caption's first line: its rows. */
const SHELF_Y = 175, SHELF_ROWS = 6;
const onShelf = (y: number) => y >= SHELF_Y && y < SHELF_Y + SHELF_ROWS;

/**
 * The open door of `doorScene` on row `y`: its dark interior's columns [left, right), slanted with the caption's italic so
 * its edges run in the gaps beside the caption's third letter of each line (cell 12: glyphs every 72 px from x 62, lines
 * every 108 px from y 114, sheared by a fifth of their 84 px height).
 */
function doorColumns(y: number): readonly [number, number] {
  const row = Math.min(84, Math.max(0, (y - 114) % 108));
  const shear = Math.round((84 - row) * 0.2);
  return [200 + shear, 272 + shear];
}

/**
 * Live-shaped (shop photo, 2026-12-19): the band caption printed at half opacity over a product with an open door whose
 * dark interior one whole letter of each line lies over. There the caption is a dark red the overlay strokes do not take,
 * so the grounding misses those letters, and they touch no letter it found.
 */
function doorScene(): Scene {
  const base = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
  const clean = base.clean.slice(), marked = base.clean.slice();
  for (let y = PRODUCT.y0; y < PRODUCT.y1; y++) {
    const [left, right] = doorColumns(y);
    for (let x = left; x < right; x++) {
      const v = onShelf(y) ? 196 : 40 + (x * 7 + y * 3) % 5;
      clean.set([v, v, v + 1, 255], (y * W + x) * 4);
    }
  }
  const red = COLOURS.red!;
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    if (base.ink[i]) { for (let c = 0; c < 3; c++) marked[p + c] = Math.round(0.5 * red[c]! + 0.5 * clean[p + c]!); continue; }
    const k = 1 - 0.35 * base.shade[i]!;
    for (let c = 0; c < 3; c++) marked[p + c] = Math.round(clean[p + c]! * k);
  }
  return { ...base, clean, marked };
}

/** Ink pixels over the open door's interior. */
function inkOverDoor(scene: Scene): number {
  let count = 0;
  for (let y = 0; y < H; y++) {
    const [left, right] = doorColumns(y);
    for (let x = left; x < right; x++) if (scene.ink[y * W + x] && scene.product[y * W + x]) count++;
  }
  return count;
}

describe('large lettering over a product takes the paid regional edit when the local fill is refused', () => {
  it('sends one regional remove over the lettering box, keeps the clean answer, and never runs the strokes retry', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const run = await runTextRemoval(scene);
    expect(run.attempts.some(attempt => attempt.includes(OVERLAY_STROKES_RUNG))).toBe(false);
    expect(run.paid).toHaveLength(1);
    expect(run.paid[0]!.kind).toBe('remove');
    // The crop sent is the padded lettering box (2% of the longer side) clipped to the photo: no larger, no smaller.
    expect(run.paid[0]!.roi).toEqual(paddedBox(run.box, 1));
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
    expect(run.paid).toHaveLength(1);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'comparison', admitted: false }));
    expect(run.journal.some(text => text.startsWith(PRODUCT_COVER_EDIT_COPY.leftover))).toBe(true);
    // The trace names the refusing check and its numbers, for the run diagnostic.
    const refused = run.trace.find(event => event.route === 'product-cover' && event.stage === 'comparison' && !event.admitted);
    expect(refused?.coverCheck?.check).toBe('lettering-left');
    expect(refused?.coverCheck?.numbers).toEqual(expect.objectContaining({ maxKeptShare: PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK }));
    expect(refused!.coverCheck!.numbers.keptShare).toBeGreaterThan(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK);
    expect(run.attempts.some(attempt => attempt.includes(OVERLAY_STROKES_RUNG))).toBe(false);
    // The paid draft is not what the run keeps.
    expect([...run.programs.at(-1)!.pre].some(layer => layer.kind === 'patch' && 'generative' in layer.source)).toBe(false);
  });

  it('a paid answer that repaints the product is not used: what it repainted outside the letters is never written, and inside them a device check refuses it', async () => {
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
    expect(run.paid).toHaveLength(1);
    // The trace names the device check that refused it, with its numbers.
    const refused = run.trace.find(event => event.route === 'product-cover' && event.stage === 'comparison');
    expect(refused?.admitted).toBe(false);
    expect(refused?.coverCheck?.check).toBeDefined();
    expect(Object.keys(refused!.coverCheck!.numbers).length).toBeGreaterThan(0);
    // Development builds keep the run's program, layer kinds and product-cover box on the page for the offline harness.
    const dev = (globalThis as { __giaDevLastRun?: GeneralImageDevLastRun }).__giaDevLastRun;
    expect(dev?.layerKinds).toContain('patch');
    expect(dev?.productCover?.layerId).toBe('remove-text');
    expect(() => JSON.stringify(dev)).not.toThrow();
    expect([...run.programs.at(-1)!.pre].some(layer => layer.kind === 'patch' && 'generative' in layer.source)).toBe(false);
  });
  it('scuffs, dust or a label refused for covering the product keep the free strokes retry: no paid call', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    for (const say of ['Remove the scuffs on the product', 'Remove the dust on the product', 'Remove the label on the product']) {
      const run = await runTextRemoval(scene, { say });
      expect(run.paid).toHaveLength(0);
      expect(run.trace.filter(event => event.route === 'product-cover')).toEqual([]);
      expect(run.attempts).toContain(`remove-text ${OVERLAY_STROKES_RUNG} applied`);
    }
  });

  it('a target the grounding has not confirmed gets no paid call; the strokes retry runs, and main\'s clean-plate judgement of it stands', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const run = await runTextRemoval(scene, { confirmed: false });
    const cover = run.trace.filter(event => event.route === 'product-cover');
    // At the guard's refusal the caption is unconfirmed: no call, and main's strokes retry takes the layer.
    expect(cover[0]).toEqual(expect.objectContaining({ admitted: false, gate: 'target' }));
    const retry = run.attempts.indexOf(`remove-text ${OVERLAY_STROKES_RUNG} applied`);
    expect(retry).toBeGreaterThanOrEqual(0);
    // The retry leaves some of the strokes by measure, but main's clean-plate pass weighed its draft and found no paid
    // call needed: that judgement stands, so the leftover entry sends nothing either.
    expect(run.trace.filter(event => event.route === 'product-cover' && event.admitted)).toEqual([]);
    expect(run.paid).toHaveLength(0);
  });

  it('an edit dispatched but never sent costs nothing: the strokes retry still runs', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const run = await runTextRemoval(scene, { capacityDropsAtCall: true });
    expect(run.paid).toHaveLength(0);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', admitted: true, gate: null }));
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'dropped' }));
    expect(run.attempts).toContain(`remove-text ${OVERLAY_STROKES_RUNG} applied`);
  });

  it('a pale ghost of the lettering counts as lettering left', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    // Half the ink's contrast kept wherever the clean answer differs from the photo: far from the ink, still visible.
    const ghost: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y, at = (gy * W + gx) * 4, to = (y * crop.width + x) * 4;
        if (!inZone(gx, gy)) continue;
        for (let c = 0; c < 3; c++) out[to + c] = Math.round((s.clean[at + c]! + s.marked[at + c]!) / 2);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: ghost });
    expect(run.paid).toHaveLength(1);
    expect(run.journal.some(text => text.startsWith(PRODUCT_COVER_EDIT_COPY.leftover))).toBe(true);
    expect([...run.programs.at(-1)!.pre].some(layer => layer.kind === 'patch' && 'generative' in layer.source)).toBe(false);
  });

  it('a paid answer that erases product detail in the box beyond the lettering delivers the photo\'s detail there', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    // Clean lettering removal, but the door numbers the box reaches are painted over with the surface grey.
    const erased: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y;
        if (inZone(gx, gy) && s.numbers[gy * W + gx]) out.set([212, 212, 214, 255], (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: erased });
    expect(run.paid).toHaveLength(1);
    // Only the lettering and its shadow are written (review 4, M1): every door-number pixel more than two pixels from
    // the ink is the photo's own, though the answer painted all of them over.
    const after = delivered(run)!, roi = run.paid[0]!.roi;
    const nearInk = dilate(scene.ink, 2);
    let checked = 0;
    scene.numbers.forEach((value, i) => {
      const x = i % W, y = Math.floor(i / W);
      if (!value || nearInk[i] || x < roi.x || y < roi.y || x >= roi.x + roi.width || y >= roi.y + roi.height) return;
      checked++;
      expect([...after.subarray(i * 4, i * 4 + 3)]).toEqual([...scene.marked.subarray(i * 4, i * 4 + 3)]);
    });
    expect(checked).toBeGreaterThan(40);
    expect(inkColourGone(scene, after)).toBeGreaterThan(0.98);
  });

  it('an answer that fades product detail in the box away from the lettering is written only over the lettering (review 4, M1)', async () => {
    // A small dark product detail (a door number's stand-in) inside the lettering box, clear of the letters and their shadow.
    const base = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const detail: number[] = [];
    for (let y = 262; y < 268; y++) for (let x = 247; x < 253; x++) detail.push(y * W + x);
    const clean = base.clean.slice(), marked = base.marked.slice();
    for (const i of detail) { clean.set([40, 40, 42, 255], i * 4); marked.set([40, 40, 42, 255], i * 4); }
    const scene: Scene = { ...base, clean, marked };
    // A clean lettering removal that also fades the detail to a light grey: still an edge, but not the product's.
    const faded: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (const i of detail) {
        const x = i % W - roi.x, y = Math.floor(i / W) - roi.y;
        if (inZone(i % W, Math.floor(i / W))) out.set([150, 150, 152, 255], (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: faded });
    expect(run.paid).toHaveLength(1);
    // The detail was inside what the answer could change, and the answer did change it.
    const roi = run.paid[0]!.roi;
    expect(detail.every(i => i % W >= roi.x && i % W < roi.x + roi.width && Math.floor(i / W) >= roi.y && Math.floor(i / W) < roi.y + roi.height)).toBe(true);
    expect(run.outcome.status).toBe('completed');
    const after = delivered(run)!;
    expect(inkColourGone(scene, after)).toBeGreaterThan(0.98);
    // The lettering is gone and the detail is the photo's own pixels, exactly.
    for (const i of detail) expect([...after.subarray(i * 4, i * 4 + 3)]).toEqual([40, 40, 42]);
  });

  it('a clean answer that tints the surface past the lettering area is not used: its write edge would show (review 5, M3)', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    // The lettering removed cleanly, but the surface around the letters (well past their write area) 48 levels darker.
    const halo = dilate(scene.ink, 14);
    const tinted: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y, to = (y * crop.width + x) * 4;
        if (!inZone(gx, gy) || !halo[gy * W + gx]) continue;
        for (let c = 0; c < 3; c++) out[to + c] = Math.max(0, out[to + c]! - 48);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: tinted });
    expect(run.paid).toHaveLength(1);
    const refused = run.trace.find(event => event.route === 'product-cover' && event.stage === 'comparison' && !event.admitted);
    expect(refused?.coverCheck?.check).toBe('seam');
    expect(refused!.coverCheck!.numbers.rimStep).toBeGreaterThan(PRODUCT_COVER_EDIT_MAX_RIM_STEP);
    expect(run.journal.some(text => text.startsWith(PRODUCT_COVER_EDIT_COPY.seam))).toBe(true);
    expect([...run.programs.at(-1)!.pre].some(layer => layer.kind === 'patch' && 'generative' in layer.source)).toBe(false);
  });

  it('the live planner\'s program (overlay strokes, a LaMa patch, a corner-mark patch) makes one paid call and keeps its clean answer', async () => {
    const { scene, run } = await runLiveShaped();
    expect(run.programs[0]!.pre.map(layer => layer.id)).toEqual(['remove-text', 'patch-corner-logo']);
    expect(run.paid).toHaveLength(1);
    expect(run.paid[0]!.kind).toBe('remove');
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', layerId: 'remove-text', stage: 'comparison', admitted: true }));
    expect(run.outcome.status).toBe('completed');
    const after = delivered(run)!;
    expect(inkColourGone(scene, after)).toBeGreaterThan(0.98);
    expect(productRetained(scene, after)).toBeGreaterThan(0.98);
    // The lettering requirement is met on the delivered image.
    const roi = { x: BAND.x - 8, y: BAND.y - 8, width: BAND.width + 16, height: BAND.height + 16 };
    const lettering = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) lettering[y * roi.width + x] = scene.ink[(y + roi.y) * W + x + roi.x]!;
    const left = measureLetteringLeft({ width: W, height: H, data: scene.marked }, { width: W, height: H, data: after }, roi, lettering)!;
    expect(left.kept).toBeLessThanOrEqual(PRODUCT_COVER_EDIT_MAX_RESIDUAL_INK * left.ink);
  });

  it('with the live planner\'s program a paid answer that leaves part of the lettering is not kept', async () => {
    const partial: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y;
        if (inZone(gx, gy) && gx < BAND.x + BAND.width / 5) out.set(s.marked.subarray((gy * W + gx) * 4, (gy * W + gx) * 4 + 4), (y * crop.width + x) * 4);
      }
      return out;
    };
    const { run, scene } = await runLiveShaped(partial);
    expect(run.paid).toHaveLength(1);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', layerId: 'remove-text', stage: 'comparison', admitted: false }));
    // What is delivered is the local draft (the lettering at half contrast), not the paid answer (clean right of its left
    // fifth): no pixel of the rejected answer reaches the photo.
    const after = delivered(run)!;
    let letters = 0, paidPixels = 0;
    scene.ink.forEach((value, i) => {
      if (!value || i % W < BAND.x + BAND.width / 4) return;
      letters++;
      if (after[i * 4] === scene.clean[i * 4] && after[i * 4 + 1] === scene.clean[i * 4 + 1]) paidPixels++;
    });
    expect(letters).toBeGreaterThan(1000);
    expect(paidPixels).toBeLessThan(0.02 * letters);
  });

  it('a clean answer that also lifts a translucent letter the grounding missed over a dark opening is kept (live 2026-12-19)', async () => {
    const scene = doorScene();
    const run = await runTextRemoval(scene, { liveShaped: true, localFill: 'ghost', extraParts: { 'corner-logo': { x: W - 40, y: H - 30, width: 32, height: 22 } } });
    expect(run.paid).toHaveLength(1);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', layerId: 'remove-text', stage: 'comparison', admitted: true }));
    expect(run.outcome.status).toBe('completed');
    const after = delivered(run)!;
    // Every letter is gone, those over the open door too, and the door's interior and shelf edge are the photo's.
    expect(inkOverDoor(scene)).toBeGreaterThan(500);
    let left = 0, total = 0;
    scene.ink.forEach((value, i) => {
      if (!value) return;
      total++;
      if (Math.max(...[0, 1, 2].map(c => Math.abs(after[i * 4 + c]! - scene.clean[i * 4 + c]!))) > 24) left++;
    });
    expect(left).toBeLessThan(0.02 * total);
    expect(productRetained(scene, after)).toBeGreaterThan(0.98);
  });

  it('an answer that fills the open door with the product\'s surface is not used: the letters over it are not lifted by it', async () => {
    const scene = doorScene();
    const filled: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y, [left, right] = doorColumns(gy);
        if (inZone(gx, gy) && gx >= left && gx < right && s.product[gy * W + gx]) out.set([212, 212, 214, 255], (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { liveShaped: true, localFill: 'ghost', provider: filled, extraParts: { 'corner-logo': { x: W - 40, y: H - 30, width: 32, height: 22 } } });
    expect(run.paid).toHaveLength(1);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', layerId: 'remove-text', stage: 'comparison', admitted: false }));
    // No pixel of the rejected answer reaches the photo: the door's interior is still dark where it is delivered.
    const after = delivered(run);
    let lit = 0;
    if (after) for (let y = BAND.y; y < BAND.y + BAND.height; y++) {
      const [left, right] = doorColumns(y);
      for (let x = left; x < right; x++) if (after[(y * W + x) * 4]! >= 200 && after[(y * W + x) * 4 + 1]! >= 200 && !onShelf(y)) lit++;
    }
    expect(lit).toBe(0);
  });

  it('an answer that erases the open door\'s shelf does not deliver that erasure away from the letters', async () => {
    const scene = doorScene();
    const noShelf: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y, [left, right] = doorColumns(gy);
        if (inZone(gx, gy) && onShelf(gy) && gx >= left && gx < right) out.set([42, 42, 43, 255], (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { liveShaped: true, localFill: 'ghost', provider: noShelf, extraParts: { 'corner-logo': { x: W - 40, y: H - 30, width: 32, height: 22 } } });
    expect(run.paid).toHaveLength(1);
    // The shelf is not the caption over the dark interior (its cast is not the caption's), so the answer is not written
    // over it as lifted lettering: away from the letters and their shadow the shelf stays the photo's, but for the few
    // pixels the found letters' own write area (their strokes' soft edges and the feather) reaches.
    const after = delivered(run)!;
    const nearInk = dilate(scene.ink.map((value, i) => value || scene.shade[i]! > 0.01 ? 255 : 0), 6);
    let away = 0, erased = 0;
    for (let y = SHELF_Y; y < SHELF_Y + SHELF_ROWS; y++) {
      const [left, right] = doorColumns(y);
      for (let x = left; x < right; x++) {
        if (nearInk[y * W + x]) continue;
        away++;
        if (after[(y * W + x) * 4]! < 120) erased++;
      }
    }
    expect(away).toBeGreaterThan(100);
    expect(erased).toBeLessThan(0.25 * away);
  });

  it('an answer that erases a caption-coloured product part off the letters on a dark panel is not delivered (review 6)', async () => {
    // The caption on the left of the product only; on its first line's rows, right of it, a dark panel holding a thick
    // part the colour the half-opacity caption takes over that panel (a maroon or brown product part), clear of every
    // letter. Its colour fits the caption over that panel; its stroke and place do not.
    const base = bandScene(makeScene(COLOURS.red!, 12, 212, false), { x: BAND.x, y: BAND.y, width: 135, height: BAND.height });
    const clean = base.clean.slice(), marked = base.marked.slice();
    const panel = { x0: 222, x1: 288, y0: 152, y1: 196 }, part = { x0: 240, x1: 272, y0: 158, y1: 190 };
    const red = COLOURS.red!;
    const inPart = (x: number, y: number) => x >= part.x0 && x < part.x1 && y >= part.y0 && y < part.y1;
    for (let y = panel.y0; y < panel.y1; y++) for (let x = panel.x0; x < panel.x1; x++) {
      const rgb = inPart(x, y) ? [150, 90, 60] : [60, 60, 61];
      clean.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * W + x) * 4);
      marked.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * W + x) * 4);
    }
    // The caption at half opacity, as photographed (`doorScene`).
    for (let i = 0; i < W * H; i++) if (base.ink[i]) for (let c = 0; c < 3; c++) marked[i * 4 + c] = Math.round(0.5 * red[c]! + 0.5 * clean[i * 4 + c]!);
    const scene: Scene = { ...base, clean, marked };
    const erasePart: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        if (inZone(x + roi.x, y + roi.y) && inPart(x + roi.x, y + roi.y)) out.set([60, 60, 61, 255], (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { liveShaped: true, localFill: 'ghost', provider: erasePart, extraParts: { 'corner-logo': { x: W - 40, y: H - 30, width: 32, height: 22 } } });
    expect(run.paid).toHaveLength(1);
    // The part is not lifted as lettering, so the answer's erasure there is not written: the part stays the photo's
    // (before the fix all 1,024 of its pixels were delivered as the answer's surround).
    const after = delivered(run)!;
    let erased = 0;
    for (let y = part.y0; y < part.y1; y++) for (let x = part.x0; x < part.x1; x++) {
      if (Math.max(...[0, 1, 2].map(c => Math.abs(after[(y * W + x) * 4 + c]! - marked[(y * W + x) * 4 + c]!))) > 20) erased++;
    }
    expect(erased).toBe(0);
  });

  it('a second paid try asks for a wider box than the first, as main widens its second halo', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const partial: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y;
        if (inZone(gx, gy) && gx < BAND.x + BAND.width / 5) out.set(s.marked.subarray((gy * W + gx) * 4, (gy * W + gx) * 4 + 4), (y * crop.width + x) * 4);
      }
      return out;
    };
    const run = await runTextRemoval(scene, { provider: partial, secondCall: true });
    expect(run.paid).toHaveLength(2);
    expect(run.paid[0]!.roi).toEqual(paddedBox(run.box, 1));
    expect(run.paid[1]!.roi).toEqual(paddedBox(run.box, 2));
  });
});

/** The bounding box of the scene's lettering ink. */
function inkBox(scene: Scene): PixelRect {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let i = 0; i < W * H; i++) {
    if (!scene.ink[i]) continue;
    const x = i % W, y = Math.floor(i / W);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** A caption strip across the product: lettering over it, too little of the product for the product-cover guard to refuse. */
const STRIP: PixelRect = { x: 60, y: 108, width: 300, height: 108 };

describe('lettering over a product the local fill leaves visible takes the paid regional edit (the leftover entry)', () => {
  it('a local fill that leaves a ghost, with no product-cover refusal, gets exactly one paid call over the lettering box', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), STRIP);
    const run = await runTextRemoval(scene, { area: STRIP, source: { inpaint: 'lama' }, localFill: 'ghost', confirmed: false, findNoun: 'red text' });
    // The guard never refused: this is the live shape, not the refusal entry.
    expect(run.attempts.some(attempt => attempt.includes('product-cover refused'))).toBe(false);
    expect(run.paid).toHaveLength(1);
    expect(run.paid[0]!.kind).toBe('remove');
    // The crop is the grounded lettering's box padded by 2% of the longer side: the ink's box padded by that, give or take
    // the drop shadow the find mask takes in.
    const ink = inkBox(scene), pad = Math.round(0.02 * Math.max(W, H)), roi = run.paid[0]!.roi;
    expect(roi.x).toBeLessThanOrEqual(ink.x - pad);
    expect(roi.y).toBeLessThanOrEqual(ink.y - pad);
    expect(roi.x + roi.width).toBeGreaterThanOrEqual(ink.x + ink.width + pad);
    expect(roi.y + roi.height).toBeGreaterThanOrEqual(ink.y + ink.height + pad);
    expect(roi.width).toBeLessThanOrEqual(ink.width + 2 * (pad + scene.margin));
    expect(roi.height).toBeLessThanOrEqual(ink.height + 2 * (pad + scene.margin));
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', layerId: 'remove-text', admitted: true, gate: null }));
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'comparison', admitted: true }));
    expect(run.outcome.status).toBe('completed');
    expect(inkColourGone(scene, delivered(run)!)).toBeGreaterThan(0.98);
  });

  it('lettering a find query grounds over most of the product is confirmed by the pixel witness, not by eligibility', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const eligibility: string[] = [];
    const run = await runTextRemoval(scene, { area: BAND, confirmed: false, findNoun: 'red text',
      onEligibility: reasons => { eligibility.push(...reasons); } });
    // Too much of the product for main's paid eligibility; every other witness check passes, so it is lettering.
    expect(eligibility).toContain('product-coverage');
    expect(run.trace.find(event => event.route === 'product-cover')).toEqual(expect.objectContaining({ admitted: true, gate: null }));
    expect(run.paid).toHaveLength(1);
  });

  it('lettering the local fill removes cleanly stays on device: no product-cover call, as on main', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), STRIP);
    // The lettering area is the whole strip, and the fill restores the photo under it.
    const run = await runTextRemoval(scene, { area: STRIP, source: { inpaint: 'lama' }, localFill: 'clean' });
    expect(run.trace.filter(event => event.route === 'product-cover')).toEqual([]);
    expect(run.paid).toHaveLength(0);
  });

  it('a corner logo another layer removes outside the box is not the paid answer\'s write', async () => {
    const band = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    // A dark corner logo on the white sweep, well outside the lettering box, that an earlier layer fills away.
    const corner: PixelRect = { x: W - 40, y: H - 30, width: 30, height: 20 }, logo = band.marked.slice();
    for (let y = corner.y + 6; y < corner.y + 14; y++) for (let x = corner.x + 6; x < corner.x + 24; x++) logo.set([30, 30, 30, 255], (y * W + x) * 4);
    const scene: Scene = { ...band, marked: logo };
    const run = await runTextRemoval(scene, {
      extraParts: { corner }, earlier: [{ id: 'remove-logo', kind: 'patch', where: { part: 'corner' }, source: { fill: 'match-ring' }, detail: 'none' }],
    });
    expect(run.paid).toHaveLength(1);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'comparison', admitted: true }));
    expect(run.outcome.status).toBe('completed');
  });

  it('a removal that is not lettering keeps main\'s path when its local fill leaves a ghost', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), STRIP);
    const run = await runTextRemoval(scene, { area: STRIP, source: { inpaint: 'lama' }, localFill: 'ghost', confirmed: false,
      findNoun: 'red text', say: 'Remove the scuffs on the product' });
    expect(run.trace.filter(event => event.route === 'product-cover')).toEqual([]);
  });
});

describe('the product-cover edit\'s spend booking and its earlier-layer check', () => {
  it('a second draft dropped before it is sent keeps the first, sent draft\'s booking: no further paid call, this run or the next', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    // The first answer leaves a fifth of the lettering (rejected); capacity runs out once the second draft is dispatched.
    const partial: Provider = (s, roi, inZone, crop) => {
      const out = cleanProvider(s, roi, inZone, crop);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + roi.x, gy = y + roi.y;
        if (inZone(gx, gy) && gx < BAND.x + BAND.width / 5) out.set(s.marked.subarray((gy * W + gx) * 4, (gy * W + gx) * 4 + 4), (y * crop.width + x) * 4);
      }
      return out;
    };
    const spent = new Set<string>();
    const run = await runTextRemoval(scene, { provider: partial, secondCall: true, capacityDropsAtDispatch: 2, spent });
    expect(run.paid).toHaveLength(1);
    expect(run.trace.filter(event => event.route === 'product-cover' && event.admitted && event.gate === null && !event.stage)).toHaveLength(2);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', stage: 'dropped' }));
    // The removal stays booked as paid: the strokes retry does not run after the paid answer, and nothing is released.
    expect(run.attempts.some(attempt => attempt.includes(OVERLAY_STROKES_RUNG))).toBe(false);
    expect(spent.size).toBe(1);
    // A follow-up run on the same photo with the same session book sends nothing.
    const again = await runTextRemoval(scene, { provider: partial, secondCall: true, spent });
    expect(again.paid).toHaveLength(0);
    expect(again.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', admitted: false, gate: 'spent' }));
  });

  it('an earlier layer writing inside the lettering box refuses the edit: no paid call', async () => {
    const scene = bandScene(makeScene(COLOURS.red!, 12, 212, false), BAND);
    const spot: PixelRect = { x: BAND.x + 120, y: BAND.y + 40, width: 20, height: 20 };
    const run = await runTextRemoval(scene, {
      extraParts: { spot }, earlier: [{ id: 'touch', kind: 'patch', where: { part: 'spot' }, source: { fill: 'match-ring' }, detail: 'none' }],
    });
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'product-cover', admitted: false, gate: 'matte',
      reason: 'The layer depends on an earlier pixel edit.' }));
    // No product-cover edit is admitted at either entry (any paid call is main's own route on the earlier layer).
    expect(run.trace.filter(event => event.route === 'product-cover' && event.admitted)).toEqual([]);
    expect(run.paid.every(call => call.kind === 'remove') && run.attempts.every(attempt => !attempt.startsWith('remove-text source:generative'))).toBe(true);
  });
});
