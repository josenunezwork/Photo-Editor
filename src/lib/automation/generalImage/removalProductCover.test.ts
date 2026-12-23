import { describe, expect, it } from 'vitest';
import {
  PRODUCT_COVER_RUNG, collectRefusedRungs, guardReframedPostRemovals, refuseProductCoveringRemoval,
} from '@/automationRuntime/generalImage/layerProgramFlow';
import { triedRungsForLayer } from './layerProgramRepair';
import { describeSourceKind } from './sources/types';
import { classifyFailureReason } from './failureBrief';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { LayerSourceRefusedError } from './layerProgramRunner';
import { proposeLayerCandidates, runLayerCompetition } from './sources';
import type { Attempt, Layer, LayerProgram, MatteExpr, PartAtlas, PartAtlasPartMeta, ResolveMatteFn, RunSourceFn } from './layerProgramTypes';
import {
  LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE,
  intentRemovesLettering,
  intentRemovesLogo,
  intentRemovesMark,
  isLocalProductRemovalRefusal,
  removalTargetHead,
  localProductRemovalRefusal,
  localRemovalProductCover,
  namesProductAsRemovalTarget,
  plainFillMayReplace,
} from './removalProductCover';

import {
  COLOURS, H, W, boxAlpha, fullMatte, glyphMatte, inkColourGone, inkRemoved, makeScene, numbersKept, productRetained, surroundFill,
} from './overlayCaption.fixture';

function atlasFor(product: Uint8Array, extra: readonly PartAtlasPartMeta[] = [], masks: Record<string, Uint8Array> = {}): PartAtlas {
  const meta: PartAtlasPartMeta[] = [
    { id: 'product', pick: 1, kind: 'product', label: 'primary product', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.2, dominantRgb: [212, 212, 214], reliable: true },
    ...extra,
  ];
  const all: Record<string, Uint8Array> = { product, ...masks };
  return {
    workingSize: { width: W, height: H },
    nativeSize: { width: W, height: H },
    getMask: ref => ('part' in ref ? all[ref.part] : meta.find(m => m.pick === ref.pick) && all[meta.find(m => m.pick === ref.pick)!.id]) ?? null,
    isReliable: ref => meta.some(m => ('part' in ref ? m.id === ref.part : m.pick === ref.pick) && m.reliable),
    listPicks: () => meta.flatMap(m => m.pick === undefined ? [] : [m.pick]),
    listParts: () => meta.map(m => m.id),
    listPartMeta: () => meta,
    getPartMeta: ref => meta.find(m => ('part' in ref ? m.id === ref.part : m.pick === ref.pick)) ?? null,
  };
}

const TEXT: MatteExpr = { part: 'overlay-text' };
const INTENT = 'Remove the text printed over the product';

describe('local removal product cover', () => {
  const cases = Object.entries(COLOURS).flatMap(([name, colour]) => [6, 12].map(cell => ({ name, colour, cell })));

  it.each(cases)('refuses the caption extent and admits the glyph matte ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    const atlas = atlasFor(scene.product);
    const extent = localRemovalProductCover(atlas, 'working', { width: W, height: H }, fullMatte(boxAlpha(scene.extent)), TEXT, INTENT);
    expect(extent).not.toBeNull();
    expect(extent!.solidShare).toBeGreaterThan(0.75);
    const glyph = glyphMatte(scene, scene.margin);
    // Dense lettering with its shadow margin covers more than half the product by area, yet none of it solidly.
    expect(localRemovalProductCover(atlas, 'working', { width: W, height: H }, fullMatte(glyph), TEXT, INTENT)).toBeNull();
  });

  it.each(cases)('the extent fill erases the product; the glyph fill removes the ink and keeps it ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    // Old path: nothing refused the extent matte, so the fill ran on it.
    const erased = surroundFill(scene.marked, boxAlpha(scene.extent));
    // New path: the extent is refused (no write), and the retry's glyph matte is admitted and filled.
    const glyph = glyphMatte(scene, scene.margin);
    const filled = surroundFill(scene.marked, glyph);
    const metrics = { erasedKept: productRetained(scene, erased), filledKept: productRetained(scene, filled),
      inkGone: inkRemoved(scene, filled), inkColourGone: inkColourGone(scene, filled), numbers: numbersKept(scene, filled, glyph) };
    expect(metrics.erasedKept).toBeLessThan(0.35);
    expect(metrics.filledKept).toBeGreaterThan(0.88);
    // The stand-in fill does not continue seams, so a few ink pixels on a seam land off the clean value.
    expect(metrics.inkGone).toBeGreaterThan(0.85);
    expect(metrics.inkColourGone).toBeGreaterThan(0.99);
    expect(metrics.numbers).toBeGreaterThan(0.99);
  });

  it.each(cases)('keeps printed product detail: the glyph core never selects a door number ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    const core = glyphMatte(scene, 0);
    let selected = 0, ink = 0, inkSelected = 0;
    for (let i = 0; i < W * H; i++) {
      if (scene.numbers[i] && !scene.ink[i] && core[i]) selected++;
      if (scene.ink[i]) { ink++; if (core[i]) inkSelected++; }
    }
    expect(selected).toBe(0);
    expect(inkSelected / ink).toBeGreaterThan(0.99);
  });

  it('does not fire on ordinary removals: a door-number box, an off-product corner logo, a sticker', () => {
    const scene = makeScene(COLOURS.red!, 6);
    const atlas = atlasFor(scene.product);
    const size = { width: W, height: H };
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha({ x0: 126, y0: 136, x1: 250, y1: 158 })), TEXT, 'Remove the door numbers')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha({ x0: 320, y0: 360, x1: 395, y1: 395 })), TEXT, 'Remove the corner logo')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha({ x0: 150, y0: 180, x1: 230, y1: 240 })), TEXT, 'Remove the sticker')).toBeNull();
  });

  it('lets a layer remove the product it names, unless its intent is the lettering', () => {
    const scene = makeScene(COLOURS.blue!, 12);
    const second = new Uint8Array(W * H);
    const atlas = atlasFor(scene.product, [{ id: 'product:1', pick: 2, kind: 'product', label: 'product 2',
      box: { left: 0, top: 0, right: 1000, bottom: 1000 }, coverage: 0.01, dominantRgb: [90, 90, 90], reliable: true }], { 'product:1': second });
    const whole = fullMatte(scene.product);
    const size = { width: W, height: H };
    expect(localRemovalProductCover(atlas, 'working', size, whole, { part: 'product' }, 'Remove the mailbox')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, whole, { pick: 1 }, 'Remove the mailbox')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, whole, { pick: 1 }, INTENT)?.partId).toBe('product');
    expect(localRemovalProductCover(atlas, 'working', size, whole, { part: 'product:1' }, 'Remove the second unit')?.partId).toBe('product');
    expect(namesProductAsRemovalTarget({ minus: [{ part: 'product' }, { part: 'numbers' }] }, { id: 'product' })).toBe(true);
    expect(namesProductAsRemovalTarget({ intersect: [{ part: 'product' }, TEXT] }, { id: 'product' })).toBe(false);
  });

  it('ignores an unreliable product and pixels the write limit forbids', () => {
    const scene = makeScene(COLOURS.green!, 6);
    const size = { width: W, height: H };
    const unreliable = atlasFor(new Uint8Array(W * H), [], {});
    expect(localRemovalProductCover({ ...unreliable, isReliable: () => false }, 'working', size, fullMatte(scene.product), TEXT, INTENT)).toBeNull();
    const atlas = atlasFor(scene.product);
    const limit = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (scene.ink[i]) limit[i] = 255;
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha(scene.extent)), TEXT, INTENT, limit)).toBeNull();
  });

  it('reports the measured share and classifies as a matte to tighten', () => {
    const reason = localProductRemovalRefusal({ share: 0.974, solidShare: 0.895 });
    expect(reason.startsWith(COPY.localProductRemovalRefused)).toBe(true);
    expect(reason).toContain('97% of the product, 90% as one solid area');
    expect(reason).toContain(`at most ${LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE * 100}% may be solid`);
    expect(isLocalProductRemovalRefusal(reason)).toBe(true);
    expect(classifyFailureReason(reason)).toBe('outside-matte-drift');
  });
});

describe('refuseProductCoveringRemoval (Ask flow, before rendering)', () => {
  const scene = makeScene(COLOURS.red!, 12);
  const atlas = atlasFor(scene.product, [{ id: 'overlay-text', kind: 'text', label: 'text', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.3, dominantRgb: [222, 62, 52], reliable: true }],
    { 'overlay-text': boxAlpha(scene.extent) });
  const resolveWith = (alpha: Uint8Array): ResolveMatteFn => () => fullMatte(alpha);
  const program = (source: object, say = INTENT) => ({
    pre: [{ id: 'remove-text', kind: 'patch', where: TEXT, source, detail: 'none' }], post: [], reframe: null,
    intent: [{ layerId: 'remove-text', say }], queries: [], attempts: [],
  }) as unknown as LayerProgram;

  it('throws a layer refusal with the measured share for every local removal source on the extent', () => {
    for (const source of [{ inpaint: 'lama' }, { inpaint: 'donor' }, { fill: 'match-ring' }, { op: 'remove-mark', params: {} },
      { fill: [255, 255, 255] }]) {
      let caught: unknown = null;
      try { refuseProductCoveringRemoval(program(source), atlas, resolveWith(boxAlpha(scene.extent))); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(LayerSourceRefusedError);
      expect((caught as LayerSourceRefusedError).layerId).toBe('remove-text');
      expect(isLocalProductRemovalRefusal((caught as Error).message)).toBe(true);
    }
  });

  it('passes the glyph matte, a colour fill that is not a removal, and a resolve error', () => {
    expect(() => refuseProductCoveringRemoval(program({ inpaint: 'lama' }), atlas, resolveWith(glyphMatte(scene, scene.margin)))).not.toThrow();
    expect(() => refuseProductCoveringRemoval(program({ fill: [40, 90, 200] }, 'Paint the front panel blue'), atlas,
      resolveWith(boxAlpha(scene.extent)))).not.toThrow();
    expect(() => refuseProductCoveringRemoval(program({ inpaint: 'lama' }), atlas, () => { throw new Error('unresolved'); })).not.toThrow();
  });
});

/** The caption's extent cut into one box per line, with `gap` unwritten rows between them. */
function lineBoxes(scene: ReturnType<typeof makeScene>, lines: number, gap: number): Uint8Array[] {
  const { x0, y0, x1, y1 } = scene.extent;
  const step = (y1 - y0) / lines;
  return Array.from({ length: lines }, (_, line) => boxAlpha({ x0, x1, y0: Math.round(y0 + line * step),
    y1: Math.round(y0 + (line + 1) * step) - (line < lines - 1 ? gap : 0) }));
}

describe('product cover across layers and gaps (review of the first guard)', () => {
  const scene = makeScene(COLOURS.red!, 6);
  const atlas = atlasFor(scene.product);
  const size = { width: W, height: H };
  const programOf = (wheres: readonly MatteExpr[], says: readonly string[], queries: LayerProgram['queries'] = []) => ({
    pre: wheres.map((where, index) => ({ id: `remove-${index}`, kind: 'patch', where, source: { inpaint: 'lama' }, detail: 'none' })),
    post: [], reframe: null, queries, attempts: [],
    intent: says.map((say, index) => ({ id: `i${index}`, layerId: `remove-${index}`, say })),
  }) as unknown as LayerProgram;

  it.each([4, 6])('refuses a caption split into 4 per-line layers with %i px gaps, each of which passes alone', gap => {
    const boxes = lineBoxes(scene, 4, gap);
    for (const box of boxes) expect(localRemovalProductCover(atlas, 'working', size, fullMatte(box), TEXT, INTENT)).toBeNull();
    const masks = Object.fromEntries(boxes.map((box, index) => [`line-${index}`, box]));
    const resolve: ResolveMatteFn = where => fullMatte('part' in where ? masks[where.part]! : new Uint8Array(W * H));
    let caught: unknown = null;
    try {
      refuseProductCoveringRemoval(programOf(boxes.map((_, index) => ({ part: `line-${index}` })), boxes.map(() => INTENT)), atlas, resolve);
    } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(LayerSourceRefusedError);
    expect(isLocalProductRemovalRefusal((caught as Error).message)).toBe(true);
    // The glyph matte split the same way still passes.
    const glyph = glyphMatte(scene, scene.margin);
    const glyphLines = boxes.map(box => Uint8Array.from(box, (value, i) => value && glyph[i] ? 255 : 0));
    const glyphMasks = Object.fromEntries(glyphLines.map((box, index) => [`line-${index}`, box]));
    expect(() => refuseProductCoveringRemoval(programOf(glyphLines.map((_, index) => ({ part: `line-${index}` })), glyphLines.map(() => INTENT)),
      atlas, where => fullMatte(glyphMasks['part' in where ? where.part : '']!))).not.toThrow();
  });

  it('refuses one matte striped by thin unwritten gaps (density, not depth)', () => {
    const striped = boxAlpha(scene.extent);
    for (let y = scene.extent.y0 + 4; y < scene.extent.y1; y += 24) striped.fill(0, y * W, (y + 1) * W);
    const cover = localRemovalProductCover(atlas, 'working', size, fullMatte(striped), TEXT, INTENT);
    expect(cover?.solidShare).toBeGreaterThan(0.75);
  });

  it('reads the head noun of the layer\'s own intent, not every mark word in it', () => {
    expect(removalTargetHead('Remove the extra mailbox and its logo')).toBe('mailbox');
    expect(removalTargetHead('Remove the dust bin')).toBe('bin');
    expect(removalTargetHead('Remove the red text printed over the unit')).toBe('text');
    expect(removalTargetHead('erase all the lettering on the product')).toBe('lettering');
    // A participle after the noun ends the phrase as "printed" does (a planner's wording seen live).
    for (const verb of ['overlaid', 'overlayed', 'superimposed', 'stamped']) {
      expect(removalTargetHead(`Remove the red 'Sale Today' text ${verb} on the unit.`)).toBe('text');
      expect(intentRemovesLettering(`Remove the red 'Sale Today' text ${verb} on the unit.`)).toBe(true);
    }
    // Before the noun the same participle is an adjective, and the phrase runs on to the noun (review 5, M2): main read
    // "the red stamped logo" as a logo, and the lettering route reads "the big overlaid text" as text.
    expect(removalTargetHead('Remove the red stamped logo')).toBe('logo');
    expect(intentRemovesLogo('Remove the red stamped logo')).toBe(true);
    expect(intentRemovesMark('Remove the red stamped logo')).toBe(true);
    expect(intentRemovesLettering('Remove the red stamped logo')).toBe(true);
    expect(removalTargetHead('Remove the big overlaid text')).toBe('text');
    expect(intentRemovesLettering('Remove the big overlaid text')).toBe(true);
    expect(removalTargetHead('Remove the red overlaid SALE text on the unit')).toBe('text');
    expect(removalTargetHead('Remove the red printed caption across the door')).toBe('caption');
    expect(removalTargetHead('Remove the logo stamped on the door')).toBe('logo');
    expect(removalTargetHead('Remove the scuff stamped into the door')).toBe('scuff');
    expect(intentRemovesLettering('Remove the scuff stamped into the door')).toBe(false);
    for (const say of ['Remove the extra mailbox and its logo', 'Remove the extra mailbox and its door numbers', 'Remove the dust bin',
      'Remove the label printer', 'Remove the badge reader']) {
      expect(intentRemovesMark(say)).toBe(false);
      expect(localRemovalProductCover(atlas, 'working', size, fullMatte(scene.product), { pick: 1 }, say)).toBeNull();
    }
    for (const say of [INTENT, 'Remove the corner logo', 'Erase the caption across the unit']) expect(intentRemovesMark(say)).toBe(true);
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(scene.product), { pick: 1 }, INTENT)?.partId).toBe('product');
  });

  it('exempts a find query\'s object on the product, but not a find for lettering', () => {
    const left = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (scene.product[i] && i % W < 240) left[i] = 255;
    const withLeft = atlasFor(scene.product, [], { unit: left });
    const resolve: ResolveMatteFn = () => fullMatte(left);
    const find = (noun: string) => [{ id: 'unit', query: { kind: 'find', noun, count: 'one' } }] as unknown as LayerProgram['queries'];
    expect(() => refuseProductCoveringRemoval(programOf([{ part: 'unit' }], ['Remove the left unit'], find('left unit')), withLeft, resolve)).not.toThrow();
    expect(() => refuseProductCoveringRemoval(programOf([{ part: 'unit' }], [INTENT], find('red text')), withLeft, resolve))
      .toThrow(LayerSourceRefusedError);
  });

  it('applies the runner\'s write limits: a remove-mark whose grounded mark is the letters is admitted on a wider matte', () => {
    const meta: PartAtlasPartMeta = { id: 'overlay-text', kind: 'mark', label: 'text', box: { left: 0, top: 0, right: 10000, bottom: 10000 },
      coverage: 0.2, dominantRgb: [222, 62, 52], reliable: true };
    // The grounded mark is the extent in one atlas and the letters in the other; the resolved matte is the extent in both.
    const marked = atlasFor(scene.product, [meta], { 'overlay-text': boxAlpha(scene.extent) });
    const withCore = atlasFor(scene.product, [meta], { 'overlay-text': glyphMatte(scene, 1) });
    const program = (source: object) => ({
      pre: [{ id: 'remove-text', kind: 'patch', where: TEXT, source, detail: 'none' }], post: [], reframe: null, queries: [], attempts: [],
      intent: [{ id: 'i', layerId: 'remove-text', say: INTENT }],
    }) as unknown as LayerProgram;
    const resolve: ResolveMatteFn = () => fullMatte(boxAlpha(scene.extent));
    // The runner writes only inside the grounded mark (its exact write scope), so the letters' mark is admitted.
    expect(() => refuseProductCoveringRemoval(program({ op: 'remove-mark', params: {} }), marked, resolve)).toThrow(LayerSourceRefusedError);
    expect(() => refuseProductCoveringRemoval(program({ op: 'remove-mark', params: {} }), withCore, resolve)).not.toThrow();
  });

  it('compete refuses every local candidate on the extent and runs them on the glyph matte', async () => {
    const layer: Extract<Layer, { kind: 'patch' }> = { id: 'remove-text', kind: 'patch', where: TEXT, source: { inpaint: 'lama' }, detail: 'none' };
    const baseRaster = { width: W, height: H, data: scene.marked };
    const run = async (alpha: Uint8Array) => {
      const calls: string[] = [];
      const runSource = Object.assign((async (source, crop) => { calls.push(JSON.stringify(source)); return crop; }) as RunSourceFn,
        { forCompetition: () => runSource });
      const result = await runLayerCompetition({
        layer, intent: INTENT, baseRaster, matte: fullMatte(alpha), runSource, sharePreviews: false,
        proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true }),
        stage: { atlas, grid: 'working', frame: null },
      }).catch((error: unknown) => error);
      return { calls, result };
    };
    // Every candidate is refused before its Source runs, so the competition has no winner.
    const extent = await run(boxAlpha(scene.extent));
    expect(extent.calls).toEqual([]);
    expect(extent.result).toBeNull();
    const glyph = await run(glyphMatte(scene, scene.margin));
    expect(glyph.calls.length).toBeGreaterThan(0);
  });
});

describe('post-reframe removals and the matte-fault record (review items 2 and 4)', () => {
  const scene = makeScene(COLOURS.red!, 6);
  const preAtlas = atlasFor(scene.product);
  // The reframed grid is its own atlas; here it holds the same product so the measure is comparable.
  const reframed = atlasFor(scene.product);
  const boxes = lineBoxes(scene, 4, 4);
  const masks: Record<string, Uint8Array> = { 'overlay-text': boxAlpha(scene.extent), glyph: glyphMatte(scene, scene.margin),
    ...Object.fromEntries(boxes.map((box, index) => [`line-${index}`, box])) };
  const resolve: ResolveMatteFn = where => fullMatte(masks['part' in where ? where.part : '']!);
  const reframedProgram = (wheres: readonly MatteExpr[]) => ({
    pre: [], reframe: { kind: 'canvas' },
    post: wheres.map((where, index) => ({ id: `post-${index}`, kind: 'patch', where, source: { inpaint: 'lama' }, detail: 'none' })),
    intent: wheres.map((_, index) => ({ id: `i${index}`, layerId: `post-${index}`, say: INTENT })), queries: [], attempts: [],
  }) as unknown as LayerProgram;
  const refusal = (call: () => unknown): LayerSourceRefusedError | null => {
    try { call(); } catch (error) { if (error instanceof LayerSourceRefusedError) return error; throw error; }
    return null;
  };

  it('the pre-render check skips post layers under a reframe; the guarded resolver refuses them on the reframed grid', () => {
    const program = reframedProgram([TEXT]);
    // Before rendering, the post layer's matte lives on a grid that does not exist yet, so the flow check leaves it.
    expect(refusal(() => refuseProductCoveringRemoval(program, preAtlas, resolve))).toBeNull();
    const guarded = guardReframedPostRemovals(program, preAtlas, resolve);
    // Resolving on the pre-reframe atlas, or on the native grid, is not the post write.
    expect(refusal(() => guarded(TEXT, undefined, preAtlas, 'working'))).toBeNull();
    expect(refusal(() => guarded(TEXT, undefined, reframed, 'native-roi'))).toBeNull();
    const refused = refusal(() => guarded(TEXT, undefined, reframed, 'working'));
    expect(refused?.layerId).toBe('post-0');
    expect(isLocalProductRemovalRefusal(refused?.message)).toBe(true);
  });

  it('admits the glyph matte after a reframe, and refuses per-line post layers by their union', () => {
    const glyph = guardReframedPostRemovals(reframedProgram([{ part: 'glyph' }]), preAtlas, resolve);
    expect(refusal(() => glyph({ part: 'glyph' }, undefined, reframed, 'working'))).toBeNull();
    const wheres = boxes.map((_, index) => ({ part: `line-${index}` }));
    const guarded = guardReframedPostRemovals(reframedProgram(wheres), preAtlas, resolve);
    const caught = wheres.map(where => refusal(() => guarded(where, undefined, reframed, 'working')));
    // Each line passes when it is first resolved; the union refuses once enough of the product is solidly written.
    expect(caught[0]).toBeNull();
    expect(caught.some(error => error !== null && isLocalProductRemovalRefusal(error.message))).toBe(true);
    // A program without a reframe gets the resolver back unchanged.
    expect(guardReframedPostRemovals({ ...reframedProgram(wheres), reframe: null }, preAtlas, resolve)).toBe(resolve);
  });

  it('a cover refusal faults the matte: the layer\'s Source stays available to the repair and the ladder', () => {
    const source = { op: 'remove-mark', params: { left: 1000, top: 2700, right: 9000, bottom: 7800 } } as const;
    const kind = describeSourceKind(source);
    const base = {
      pre: [{ id: 'remove-text', kind: 'patch', where: TEXT, source, detail: 'none' }], post: [], reframe: null,
      intent: [{ id: 'i0', layerId: 'remove-text', say: INTENT }], queries: [],
    };
    const cover: Attempt = { attemptId: 'a1', layerId: 'remove-text', rung: PRODUCT_COVER_RUNG, sourceKind: PRODUCT_COVER_RUNG,
      outcome: 'refused', reason: localProductRemovalRefusal({ share: 1, solidShare: 0.75 }), costMicros: 0 } as Attempt;
    const program = { ...base, attempts: [cover] } as unknown as LayerProgram;
    expect(collectRefusedRungs(program, true, 'remove-text')).not.toContain(kind);
    expect(collectRefusedRungs(program, true)).not.toContain(kind);
    expect(triedRungsForLayer(program, 'remove-text').has(kind)).toBe(false);
    // An ordinary Source refusal on the same layer still excludes that Source.
    const sourceFault = { ...base, attempts: [{ ...cover, rung: kind, sourceKind: kind, reason: 'The worker could not run that Source.' }] } as unknown as LayerProgram;
    expect(collectRefusedRungs(sourceFault, true, 'remove-text')).toContain(kind);
    expect(triedRungsForLayer(sourceFault, 'remove-text').has(kind)).toBe(true);
  });
});

describe('a plain fill in place of an inpaint', () => {
  const working = { width: 80, height: 60 }, box = { part: 's1' };
  const area = (size: { width: number; height: number }, left: number, top: number, right: number, bottom: number) => Uint8Array.from({ length: size.width * size.height },
    (_, i) => i % size.width >= left && i % size.width < right && Math.floor(i / size.width) >= top && Math.floor(i / size.width) < bottom ? 255 : 0);
  // The product fills the lower part of the picture; the box stands on its top edge.
  const atlas: PartAtlas = { ...atlasFor(area(working, 20, 30, 60, 55), [{ id: 's1', kind: 'custom', label: 'white box', objectFind: true, reliable: true,
    box: { left: 3700, top: 1600, right: 6300, bottom: 5000 }, coverage: 0.1, dominantRgb: [200, 200, 200] }], { s1: area(working, 30, 10, 50, 30) }),
    workingSize: working, nativeSize: working, getFoundMask: ref => 'part' in ref && ref.part === 's1' ? area(working, 30, 10, 50, 30) : null };
  const layer = { id: 's1', kind: 'patch', where: box, detail: 'none', source: { inpaint: 'lama' } } as Layer;
  const program = { pre: [layer], post: [], queries: [], intent: [{ id: 'i', layerId: 's1', say: 'Remove the white box.' }], reframe: null, summary: '' } as unknown as LayerProgram;
  const allowed = (times: number, bottom: number, edgeOf?: MatteExpr) => {
    const size = { width: working.width * times, height: working.height * times }, alpha = area(size, 25 * times, 8 * times, 55 * times, bottom * times);
    return plainFillMayReplace(program, layer, atlas, { size, grid: 'working' }, { roi: { x: 0, y: 0, ...size }, alpha, band: new Uint8Array(alpha.length), reliable: true }, edgeOf);
  };

  it.each([1, 2, 12])('is refused where it cuts into the product past the object\u2019s rim (stage %i times the working grid)', times => {
    expect([allowed(times, 34, box), allowed(times, 42, box)]).toEqual([true, false]);
    // With nothing at all to write, the inpaint could not run, so only the solid limit holds.
    expect(allowed(times, 42)).toBe(true);
  });
});
