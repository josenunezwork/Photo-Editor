import { describe, expect, it } from 'vitest';
import type { LayerProgram, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { IH, IW, makeItalicScene, restoredShare, visibleFootprint, type ItalicScene } from '@/lib/automation/generalImage/overlayCaptionItalic.fixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { OVERLAY_STROKES_RUNG, createSceneModelQueryResolver, overlayStrokesRetry, runLayerProgramFlow } from './layerProgramFlow';

// Live (photo 03, 2026-12-18): after the host moved the caption to its overlay-strokes area, the removal left a pale,
// shadowed ghost of every glyph. Reproduced offline with the real fill (Big LaMa through the worker's own tiling): two
// host steps made it, neither the fill. (1) The write scope admitted the product under the strokes only for
// `remove-mark`, so LaMa, donor and seam fills wrote only the strokes on the backdrop. (2) The device's witness repair
// counted the lettering's outline and shadow (and ink its core missed) as photographed detail and copied them back.
// Here the fill is the truth itself (an oracle), so whatever the delivered draft still differs by is the host's doing.

const size = { width: IW, height: IH };

function setup(scene: ItalicScene) {
  const model = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(IW, IH, scene.marked)!, nativeSize: size, documentRevision: 'overlay-italic',
  })!;
  const near = pixelBoxToNormalizedBox(scene.extent, size);
  return { model, near };
}

async function runStrokesRemoval(scene: ItalicScene) {
  const { model, near } = setup(scene);
  const plan: LayerProgram = {
    programId: 'overlay-italic', sourceSha256: 'b'.repeat(64), steerEpoch: 0, post: [], reframe: null, attempts: [],
    queries: [{ id: 'strokes', query: { kind: 'overlay-strokes', near } }],
    pre: [{ id: 'remove-text', kind: 'patch', where: { part: 'strokes' }, source: { inpaint: 'lama' }, detail: 'none' }],
    intent: [{ id: 'text', layerId: 'remove-text', say: 'Remove the text printed over the product' }],
  };
  let written: { onProduct: number; bodyOnProduct: number } | null = null;
  // The truth as the fill: every written pixel becomes the clean photo, so only the host's scoping and checks can differ.
  const oracle: RunSourceFn = (_source, crop, alpha) => {
    const out = crop.data.slice();
    let onProduct = 0, bodyOnProduct = 0;
    for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
      const i = y * crop.width + x;
      if (!alpha[i]) continue;
      const f = (crop.roi.y + y) * IW + crop.roi.x + x;
      out.set(scene.clean.subarray(f * 4, f * 4 + 3), i * 4);
      if (scene.product[f]) { onProduct++; if (scene.body[f]! >= 128) bodyOnProduct++; }
    }
    written = { onProduct, bodyOnProduct };
    return { ...crop, data: out };
  };
  const raster: Raster = { width: IW, height: IH, data: scene.marked };
  const outcome = await runLayerProgramFlow({
    programId: plan.programId, sourceSha256: plan.sourceSha256, goal: 'Remove the text printed over the product.', workingSource: raster,
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false,
      upscale: false, inpaintLamaAvailable: true, inpaintDonorAvailable: true, markRemoval: true, parts: [] },
    atlas: model.toPartAtlas(raster), pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    groundQuery: createSceneModelQueryResolver(model), sceneModel: model,
    runSource: oracle,
    competitionConfig: { enabledKinds: { removal: false } },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', queries: plan.queries, pre: plan.pre, post: [], reframe: null, intent: plan.intent, summary: 'x' }
      : { kind: 'layer-program-cannot-meet', layerId: 'remove-text', reason: 'Nothing else to try.', deliverBestDraft: true, summary: 'x' },
    review: async () => ({ state: 'clean', doubts: [] }),
  });
  const execution = 'execution' in outcome ? outcome.execution : null;
  return { outcome, written: written as { onProduct: number; bodyOnProduct: number } | null, after: execution?.raster.data ?? null };
}

function countOf(mask: Uint8Array, within: Uint8Array, threshold = 1): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]! >= threshold && within[i]) n++;
  return n;
}

describe('italic caption with a light outline and a drop shadow, over a product with a dark recess, seams and numbers', () => {
  it('a local fill on the overlay-strokes area writes the strokes on the product', async () => {
    const scene = makeItalicScene();
    const run = await runStrokesRemoval(scene);
    expect(run.written).not.toBeNull();
    const bodyOnProduct = countOf(scene.body, scene.product, 128);
    expect(run.written!.bodyOnProduct / bodyOnProduct).toBeGreaterThan(0.9);
  });

  it('the delivered draft keeps no outline or shadow ghost, and keeps the numbers', async () => {
    const scene = makeItalicScene();
    const run = await runStrokesRemoval(scene);
    expect(run.after).not.toBeNull();
    const footprint = visibleFootprint(scene);
    const onProduct = footprint.map((value, i) => value && scene.product[i] ? 1 : 0);
    const recess = footprint.map((value, i) => value && scene.recess[i] ? 1 : 0);
    const share = restoredShare(scene, run.after!, onProduct);
    const recessShare = restoredShare(scene, run.after!, recess);
    console.info('[overlayItalic] restored on product', share.toFixed(3), 'over the recess', recessShare.toFixed(3));
    // Measured: 0.834 on the product and 0.600 over the recess; with the witness counting outline and shadow as detail
    // (the live path before this fix) 0.450 and 0.267. What is left is ink the strokes core missed over the recess.
    expect(share).toBeGreaterThan(0.75);
    expect(recessShare).toBeGreaterThan(0.5);
    expect(restoredShare(scene, run.after!, scene.numbers)).toBeGreaterThan(0.98);
  });
});

describe('overlayStrokesRetry across runs', () => {
  const scene = makeItalicScene();
  const { model, near } = setup(scene);
  const raster: Raster = { width: IW, height: IH, data: scene.marked };
  const atlas = model.toPartAtlas(raster);
  // Any reliable scene part stands in for the planner's extent: the retry only reads its bounds.
  const extent = { part: atlas.listParts().find(part => atlas.isReliable({ part }) && atlas.getMask({ part }, 'working')?.some(Boolean))! };
  const layer = { id: 'remove-text', kind: 'patch' as const, where: extent, source: { inpaint: 'lama' as const }, detail: 'none' as const };
  const program = (attempts: LayerProgram['attempts']): LayerProgram => ({
    programId: 'p', sourceSha256: 'c'.repeat(64), steerEpoch: 1, queries: [], pre: [layer], post: [], reframe: null, attempts,
    intent: [{ id: 'text', layerId: 'remove-text', say: 'Remove the text printed over the product' }],
  });
  const earlier = [{ attemptId: 'att-1', layerId: 'remove-text', rung: OVERLAY_STROKES_RUNG, sourceKind: 'source:inpaint:lama', outcome: 'applied', costMicros: 0 }] as const;
  let n = 0;
  const id = () => `att-${++n + 10}`;

  it('a follow-up run retries the same layer id again: only this run’s retries count', () => {
    const next = overlayStrokesRetry(program(earlier), layer, atlas, resolveMatte, id, new Set());
    expect(next?.pre[0]?.where).toEqual({ part: expect.stringMatching(/^remove-text_strokes_/u) });
  });

  it('once per layer within a run, and never from an overlay-strokes area', () => {
    expect(overlayStrokesRetry(program([]), layer, atlas, resolveMatte, id, new Set(['remove-text']))).toBeNull();
    const moved = overlayStrokesRetry(program([]), layer, atlas, resolveMatte, id, new Set())!;
    const retargeted = moved.pre[0]!;
    expect(retargeted.kind === 'patch' && overlayStrokesRetry(moved, retargeted, atlas, resolveMatte, id, new Set())).toBeNull();
    // Without the run's set the earlier rule holds: an attempt already on record stops it.
    expect(overlayStrokesRetry(program(earlier), layer, atlas, resolveMatte, id)).toBeNull();
  });
});
