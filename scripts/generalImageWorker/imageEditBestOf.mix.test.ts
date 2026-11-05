import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageImageServiceDescriptor, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';
import { IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR, IMAGE_EDIT_BEST_OF_ARM_EMPHASES, IMAGE_EDIT_BEST_OF_COLLATERAL, classifyImageEditRoute, imageEditArmCollateral, imageEditBestOfDescriptor, imageEditBestOfEffectiveMix, imageEditBestOfMixPrompts, imageEditBestOfRankSlate, IMAGE_EDIT_BEST_OF_STRAGGLER_REASON, imageEditBestOfRoutingId, routeImageEdit, runImageEditBestOf, type ImageEditBestOfArmGroup, type ImageEditBestOfRanker, type ImageEditBestOfReport, type ImageEditBestOfRouting } from './imageEditBestOf';

const FULL: GeneralImageImageServiceDescriptor = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-v4' };
const LITE: GeneralImageImageServiceDescriptor = { provider: 'gemini', model: 'gemini-3.1-flash-lite-image', maxCostMicrosPerCall: 300_000, executionRevision: 'gemini-image-jpeg-full-frame-v4-lite-v1' };
const LITE_HEAVY: ImageEditBestOfArmGroup[] = [{ arm: FULL, count: 1 }, { arm: LITE, count: 4 }];
const FULL_HEAVY: ImageEditBestOfArmGroup[] = [{ arm: FULL, count: 2 }, { arm: LITE, count: 1 }];
const ROUTING: ImageEditBestOfRouting = { routes: { 'full-object': FULL_HEAVY, 'edge-defect': LITE_HEAVY, default: [{ arm: FULL, count: 3 }] } };
const W = 32, H = 32;
const TARGET = { x: 4, y: 4, width: 8, height: 8 };
function image(paint: (x: number, y: number) => number): GeneralImagePixels {
  const bytes = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = paint(x, y), o = (y * W + x) * 4; bytes[o] = bytes[o + 1] = bytes[o + 2] = v; bytes[o + 3] = 255; }
  return { width: W, height: H, rgbaBase64: bytes.toString('base64') };
}
const inside = (x: number, y: number) => x >= TARGET.x && x < TARGET.x + TARGET.width && y >= TARGET.y && y < TARGET.y + TARGET.height;
/** A valid edit inside the target, optionally with a repainted block well outside it (collateral, not drift). */
const edited = (tone: number, collateral = 0) => image((x, y) => inside(x, y) ? tone : collateral && x >= 32 - collateral && y >= 32 - collateral ? 200 : 100);
const source = { id: 'source', name: 'source', role: 'source' as const, ...image(() => 100) };
const signal = new AbortController().signal;
const result = (pixels: GeneralImagePixels, charged: number): GeneralImageServiceResult => ({ pixels, summary: 'External image-edit candidate received.', measurements: {}, chargedMicros: charged, costStatus: 'reported' });
function requestFor(bundle: GeneralImageImageServiceDescriptor, prompt: string, targetRects?: object[]): GeneralImageServiceRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt, source, mask: null, maxCostMicros: bundle.maxCostMicrosPerCall, imageService: bundle, ...(targetRects ? { targetRects } : {}) } as GeneralImageServiceRequest;
}
const ranker = (): ImageEditBestOfRanker & { rank: ReturnType<typeof vi.fn> } => ({ ceilingMicros: 20_000, rank: vi.fn(async input => ({ order: input.candidates.map((_: unknown, index: number) => index), chargedMicros: 5_000, costStatus: 'reported' as const })) });

describe('mixed best-of descriptors', () => {
  it('encodes the mix and sums each arm model hold plus ranking', () => {
    expect(imageEditBestOfDescriptor(FULL, { mix: LITE_HEAVY, rankCeilingMicros: 20_000 })).toEqual({ provider: 'gemini', model: FULL.model, maxCostMicrosPerCall: 1_500_000 + 4 * 300_000 + 20_000, executionRevision: 'gemini-image-jpeg-full-frame-v4-best-of-mix-1x21-4xlite-ranked-v1' });
    expect(imageEditBestOfDescriptor(FULL, { mix: FULL_HEAVY, rankCeilingMicros: 0 })).toEqual({ provider: 'gemini', model: FULL.model, maxCostMicrosPerCall: 3_300_000, executionRevision: 'gemini-image-jpeg-full-frame-v4-best-of-mix-2x21-1xlite-v1' });
  });
  it('leaves the uniform descriptor byte-identical', () => {
    expect(JSON.stringify(imageEditBestOfDescriptor(FULL, { arms: 3, rankCeilingMicros: 20_000 }))).toBe('{"provider":"gemini","model":"gemini-nano-banana-2.1","maxCostMicrosPerCall":4520000,"executionRevision":"gemini-image-jpeg-full-frame-v4-best-of-3-ranked-v1"}');
  });
  it('refuses invalid mixes', () => {
    for (const mix of [[{ arm: FULL, count: 1 }], [{ arm: FULL, count: 1 }, { arm: FULL, count: 1 }], [{ arm: FULL, count: 2 }, { arm: LITE, count: 5 }], [{ arm: { ...LITE, provider: 'openai' }, count: 2 }], [{ arm: LITE, count: 0 }, { arm: FULL, count: 2 }], []]) expect(() => imageEditBestOfDescriptor(FULL, { mix, rankCeilingMicros: 0 })).toThrow();
    expect(() => imageEditBestOfDescriptor(FULL, { mix: LITE_HEAVY, routing: ROUTING, rankCeilingMicros: 0 })).toThrow();
    expect(() => imageEditBestOfDescriptor(FULL, { routing: { routes: { 'full-object': FULL_HEAVY, 'edge-defect': LITE_HEAVY } } as unknown as ImageEditBestOfRouting, rankCeilingMicros: 0 })).toThrow();
  });
  it('bounds a routed bundle by its most expensive route and pins the table', () => {
    const routed = imageEditBestOfDescriptor(FULL, { routing: ROUTING, rankCeilingMicros: 20_000 });
    expect(routed.maxCostMicrosPerCall).toBe(3 * 1_500_000 + 20_000);
    expect(routed.executionRevision).toBe(`gemini-image-jpeg-full-frame-v4-best-of-routed-${imageEditBestOfRoutingId(ROUTING)}-ranked-v1`);
    expect(imageEditBestOfRoutingId(ROUTING)).toMatch(/^[a-f0-9]{8}$/);
    expect(imageEditBestOfRoutingId({ ...ROUTING, routes: { ...ROUTING.routes, 'edge-defect': [{ arm: FULL, count: 1 }, { arm: LITE, count: 3 }] } })).not.toBe(imageEditBestOfRoutingId(ROUTING));
    expect(imageEditBestOfRoutingId({ ...ROUTING, smallTargetFraction: 0.1 })).not.toBe(imageEditBestOfRoutingId(ROUTING));
  });
  it('differentiates prompts within each model group', () => {
    const plan = imageEditBestOfMixPrompts('Fix the halo.', LITE_HEAVY);
    expect(plan.map(entry => entry.arm.model)).toEqual([FULL.model, LITE.model, LITE.model, LITE.model, LITE.model]);
    expect(plan.map(entry => entry.prompt)).toEqual(['Fix the halo.', 'Fix the halo.', 'Fix the halo.' + IMAGE_EDIT_BEST_OF_ARM_EMPHASES[1], 'Fix the halo.' + IMAGE_EDIT_BEST_OF_ARM_EMPHASES[2], 'Fix the halo.']);
  });
});

describe('job routing classifier', () => {
  const request = (prompt: string, targetRects?: object[]) => ({ prompt, source, mask: null, ...(targetRects ? { targetRects } : {}) }) as unknown as GeneralImageServiceRequest;
  it.each([
    ['Recolor all painted body panels of this pickup truck a convincing deep blue. Leave no pale fringes at panel edges or around trim.', 'full-object'],
    ['Change the color of the sofa fabric to a dark blue weave.', 'full-object'],
    ['Add a soft contact shadow where the boot meets the ground.', 'full-object'],
    ['Relight the product to match the warm window light.', 'full-object'],
    ['Remove the pale halo around the clerk.', 'edge-defect'],
    ['Fix the stair-stepped matte edge and the smear along the rim of the box.', 'edge-defect'],
    ['Clean up the blob artifact near the hem.', 'edge-defect'],
    ['Make the product look natural in the scene.', 'default'],
  ] as const)('%s -> %s', (prompt, expected) => expect(classifyImageEditRoute(request(prompt))).toBe(expected));
  it('lets the instruction sentence outvote preservation boilerplate', () => {
    expect(classifyImageEditRoute(request('Recolor the sofa dark blue. Keep the edges, rims and the matte trim free of halos and fringes.'))).toBe('full-object');
    expect(classifyImageEditRoute(request('Make it consistent. Remove the halo and the fringe at the edge; keep the shadow.'))).toBe('edge-defect');
  });
  it('uses small targets only to break a keyword tie', () => {
    expect(classifyImageEditRoute(request('Make the product look natural in the scene.', [{ x: 0, y: 0, width: 4, height: 4 }]))).toBe('edge-defect');
    expect(classifyImageEditRoute(request('Make the product look natural in the scene.', [{ x: 0, y: 0, width: 16, height: 16 }]))).toBe('default');
    expect(classifyImageEditRoute(request('Recolor the mug red.', [{ x: 0, y: 0, width: 4, height: 4 }]))).toBe('full-object');
  });
  it('returns the configured mix for the class', () => {
    expect(routeImageEdit(request('Remove the halo.'), ROUTING)).toEqual({ route: 'edge-defect', mix: LITE_HEAVY });
    expect(routeImageEdit(request('Repaint the truck.'), ROUTING)).toEqual({ route: 'full-object', mix: FULL_HEAVY });
  });
});

describe('model reassignment', () => {
  it('moves an unavailable model\'s arms to the other model within the arm budget', () => {
    expect(imageEditBestOfEffectiveMix(LITE_HEAVY, ['gemini-3.1-flash-lite-image'], 4_500_000)).toEqual({ mix: [{ arm: FULL, count: 3 }], reassigned: [{ from: LITE.model, to: FULL.model, removedArms: 4, addedArms: 2 }] });
    expect(imageEditBestOfEffectiveMix(FULL_HEAVY, new Set(['gemini-nano-banana-2.1']), 4_500_000)).toEqual({ mix: [{ arm: LITE, count: 3 }], reassigned: [{ from: FULL.model, to: LITE.model, removedArms: 2, addedArms: 2 }] });
    expect(imageEditBestOfEffectiveMix(LITE_HEAVY, [], 2_700_000).mix).toBe(LITE_HEAVY);
    expect(imageEditBestOfEffectiveMix(LITE_HEAVY, [FULL.model, LITE.model], 2_700_000).mix).toEqual([]);
  });
});

describe('collateral pre-filter', () => {
  it('scores blurred change outside the targets', () => {
    const clean = imageEditArmCollateral({ source, mask: null, candidate: edited(160), targets: [TARGET], requestedTargets: true })!;
    const dirty = imageEditArmCollateral({ source, mask: null, candidate: edited(160, 10), targets: [TARGET], requestedTargets: true })!;
    expect(clean).toMatchObject({ score: 0, pass: true, outsidePixels: W * H - 18 * 18 });
    expect(dirty.pass).toBe(false);
    expect(dirty.changedOutside).toBeGreaterThanOrEqual(81);
    expect(imageEditArmCollateral({ source, mask: null, candidate: edited(160, 10), targets: [{ x: 0, y: 0, width: W, height: H }], requestedTargets: false })).toMatchObject({ score: 0, pass: true, outsidePixels: 0 });
  });
});

describe('mixed best-of run', () => {
  const bundle = imageEditBestOfDescriptor(FULL, { mix: LITE_HEAVY, rankCeilingMicros: 20_000 });
  const configuration = { mix: LITE_HEAVY, rankCeilingMicros: 20_000 };
  it('sends each arm under its own model descriptor and hold', async () => {
    const calls: GeneralImageServiceRequest[] = [];
    let report: ImageEditBestOfReport | null = null;
    const tones = [130, 140, 150, 160, 170];
    await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: ranker(), onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => { calls.push(armRequest); return result(edited(tones[index]!), armRequest.maxCostMicros - 1); } });
    expect(calls.map(call => [call.imageService?.model, call.maxCostMicros, call.imageService?.maxCostMicrosPerCall])).toEqual([[FULL.model, 1_500_000, 1_500_000], ...Array(4).fill([LITE.model, 300_000, 300_000])]);
    expect(report!.mix).toEqual([{ model: FULL.model, count: 1 }, { model: LITE.model, count: 4 }]);
    expect(report!.arms.map(entry => entry.model)).toEqual([FULL.model, LITE.model, LITE.model, LITE.model, LITE.model]);
  });
  it('charges a failed arm its own model hold', async () => {
    let report: ImageEditBestOfReport | null = null;
    await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: null, onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => { if (index === 0 || index === 1) throw new ImageServiceFailure('unknown', 'sent'); return result(edited(150 + index), armRequest.maxCostMicros); } });
    expect(report!.arms.slice(0, 2).map(entry => [entry.status, entry.chargedMicros])).toEqual([['failed', 1_500_000], ['failed', 300_000]]);
  });
  it('drops collateral arms and ranks at most three survivors, least collateral first', async () => {
    const rank = ranker();
    let report: ImageEditBestOfReport | null = null;
    const outputs = [edited(130, 10), edited(140), edited(150, 12), edited(160), edited(170)];
    const out = await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: rank, onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => result(outputs[index]!, armRequest.maxCostMicros) });
    expect(report!.collateral!.map(entry => [entry.arm, entry.pass])).toEqual([[0, false], [1, true], [2, false], [3, true], [4, true]]);
    expect(rank.rank).toHaveBeenCalledTimes(1);
    expect(rank.rank.mock.calls[0]![0].candidates).toHaveLength(3);
    expect(new Set(report!.ranking!.order)).toEqual(new Set([1, 3, 4]));
    expect(report!.collateralFallbackArm).toBeUndefined();
    expect(out.measurements).toMatchObject({ bestOfArms: 5, bestOfValidArms: 5, bestOfCollateralSurvivors: 3 });
  });
  it('presents at most three clean arms to the ranker, one of them the only 2.1 arm', async () => {
    const rank = ranker();
    let report: ImageEditBestOfReport | null = null;
    await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: rank, onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => result(edited(130 + index * 10), armRequest.maxCostMicros) });
    expect(report!.collateral!.every(entry => entry.pass)).toBe(true);
    expect(rank.rank.mock.calls[0]![0].candidates).toHaveLength(3);
    expect(report!.ranking!.order).toHaveLength(3);
    expect(report!.ranking!.order).toContain(0);
    expect(report!.collateralVacuous).toBeUndefined();
  });
  it('presents a Lite arm beyond index 2 and the 2.1 arm when five identical clean arms tie at score 0', async () => {
    for (const targetRects of [[TARGET], undefined]) {
      const rank = ranker();
      let report: ImageEditBestOfReport | null = null;
      await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', targetRects), bundle, arm: FULL, configuration, signal, ranker: rank, onReport: value => { report = value; },
        armImageEdit: async armRequest => result(edited(160), armRequest.maxCostMicros) });
      expect(report!.collateral!.every(entry => entry.pass && entry.score === 0)).toBe(true);
      const presented = report!.ranking!.presentedOrder;
      expect(presented).toHaveLength(3);
      expect(presented).toContain(0);
      expect(presented.some(arm => arm > 2)).toBe(true);
      expect(report!.collateralVacuous).toBe(targetRects ? undefined : true);
    }
  });
  it('gives every Lite arm a seat over varied renderings and always seats each model with a survivor', () => {
    const seen = new Set<number>();
    for (let trial = 0; trial < 40; trial++) {
      const survivors = [0, 1, 2, 3, 4].map(arm => ({ arm, score: 0, model: arm === 0 ? FULL.model : LITE.model, pixels: edited(120 + trial * 2 + (arm === 0 ? 1 : 0)) }));
      const slate = imageEditBestOfRankSlate(survivors);
      expect(slate).toHaveLength(3);
      expect(slate).toContain(0);
      slate.forEach(arm => seen.add(arm));
    }
    expect(seen).toEqual(new Set([0, 1, 2, 3, 4]));
    // Score still leads: a cleaner 2.1 arm sorts first, and a dirtier 2.1 arm keeps its seat behind the cleaner Lite arms.
    const pixels = edited(150);
    expect(imageEditBestOfRankSlate([{ arm: 0, score: 0.01, model: FULL.model, pixels }, ...[1, 2, 3, 4].map(arm => ({ arm, score: 0, model: LITE.model, pixels }))])[2]).toBe(0);
    expect(imageEditBestOfRankSlate([{ arm: 0, score: 0, model: FULL.model, pixels }, ...[1, 2, 3, 4].map(arm => ({ arm, score: 0.001 * arm, model: LITE.model, pixels }))])).toEqual([0, 1, 2]);
    // Without the 2.1 arm the three Lite seats go by score.
    expect(imageEditBestOfRankSlate([1, 2, 3, 4].map(arm => ({ arm, score: 0.001 * (5 - arm), model: LITE.model, pixels })))).toEqual([4, 3, 2]);
  });
  it('marks the collateral screen vacuous when the targets cover the whole frame', async () => {
    let report: ImageEditBestOfReport | null = null;
    await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [{ x: 0, y: 0, width: W, height: H }]), bundle, arm: FULL, configuration, signal, ranker: null, onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => result(edited(130 + index * 10), armRequest.maxCostMicros) });
    expect(report!.collateralVacuous).toBe(true);
  });
  it('returns the input pixels as gate-all-fail when every arm fails over the all-fail limit', async () => {
    let report: ImageEditBestOfReport | null = null;
    const rank = ranker();
    const outputs = [edited(130, 12), edited(140, 9), edited(150, 14), edited(160, 13), edited(170, 15)];
    const out = await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: rank, onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => result(outputs[index]!, armRequest.maxCostMicros) });
    expect(report!.collateral![1]!.score).toBeGreaterThan(IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR * IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction);
    expect(report!.collateralFallbackArm).toBe(1);
    expect(report!).toMatchObject({ selection: 'gate-all-fail', chosenArm: -1, ranking: null });
    expect(rank.rank).not.toHaveBeenCalled();
    expect(out.pixels).toEqual({ width: W, height: H, rgbaBase64: source.rgbaBase64 });
    expect(out.chargedMicros).toBe(1_500_000 + 4 * 300_000);
    expect(out.summary).toContain('all 5 renderings failed the collateral screen');
    expect(out.summary).toContain(`rendering 2, changed ${(report!.collateral![1]!.score * 100).toFixed(1)}% outside the target (over 10.0%), so the input`);
    expect(out.measurements).toMatchObject({ bestOfChosenArm: 0, bestOfCollateralSurvivors: 0 });
  });
  it('keeps the least-collateral arm at exactly the all-fail limit and returns the input just above it', async () => {
    const limit = IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR * IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction;
    expect(limit).toBe(0.1);
    const outputs = [130, 140, 150, 160, 170].map(tone => edited(tone));
    const runWith = async (best: number) => {
      let report: ImageEditBestOfReport | null = null;
      const out = await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: ranker(), onReport: value => { report = value; },
        collateralFilter: input => ({ score: input.candidate === outputs[2] ? best : 0.5, pass: false }),
        armImageEdit: async (armRequest, _signal, index) => result(outputs[index]!, armRequest.maxCostMicros) });
      return { report: report!, out };
    };
    const kept = await runWith(0.1);
    expect(kept.report).toMatchObject({ selection: 'gate-all-fail-kept', chosenArm: 2, collateralFallbackArm: 2, ranking: null });
    expect(kept.out.pixels.rgbaBase64).toBe(outputs[2]!.rgbaBase64);
    // A collateralFilter score is not an area fraction, so it is printed as a score against the limit.
    expect(kept.out.summary).toContain('All 5 renderings failed the collateral screen; rendering 3 was kept and had collateral score 0.1 (limit 0.1).');
    expect(kept.out.summary).not.toContain('outside the target');
    const returned = await runWith(0.1 + 1e-9);
    expect(returned.report).toMatchObject({ selection: 'gate-all-fail', chosenArm: -1, collateralFallbackArm: 2 });
    expect(returned.out.pixels.rgbaBase64).toBe(source.rgbaBase64);
    expect(returned.out.summary).toContain('the least affected, rendering 3, had collateral score 0.1 (limit 0.1), so the input');
    expect(returned.out.summary).not.toContain('outside the target');
  });
  it('prints the built-in scorer\'s kept all-fail score as the area changed outside the target', async () => {
    let report: ImageEditBestOfReport | null = null;
    const outputs = [130, 140, 150, 160, 170].map(tone => edited(tone, 4));
    const out = await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: ranker(), onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => result(outputs[index]!, armRequest.maxCostMicros) });
    const score = report!.collateral![0]!.score;
    expect(score).toBeGreaterThan(IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction);
    expect(score).toBeLessThanOrEqual(IMAGE_EDIT_BEST_OF_ALL_FAIL_FACTOR * IMAGE_EDIT_BEST_OF_COLLATERAL.maxFraction);
    expect(report!).toMatchObject({ selection: 'gate-all-fail-kept', chosenArm: 0 });
    expect(out.summary).toContain(`rendering 1 was kept and changed ${(score * 100).toFixed(1)}% outside the target.`);
  });
  it('uses a supplied collateral filter and falls back when it throws', async () => {
    const reports: ImageEditBestOfReport[] = [];
    const filter = vi.fn(input => ({ score: input.candidate === undefined ? 1 : 0.5, pass: false }));
    await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: null, collateralFilter: filter, onReport: value => { reports.push(value); },
      armImageEdit: async (armRequest, _signal, index) => result(edited(130 + index * 10), armRequest.maxCostMicros) });
    expect(filter).toHaveBeenCalledTimes(5);
    expect(reports[0]!.collateralFallbackArm).toBe(0);
    await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: null, collateralFilter: () => { throw new Error('gate offline'); }, onReport: value => { reports.push(value); },
      armImageEdit: async (armRequest, _signal, index) => result(edited(130 + index * 10), armRequest.maxCostMicros) });
    expect(reports[1]!.collateral!.every(entry => entry.pass && entry.score === 0)).toBe(true);
  });
  it('routes per request and reassigns an unavailable model', async () => {
    const routed = imageEditBestOfDescriptor(FULL, { routing: ROUTING, rankCeilingMicros: 20_000 });
    const models: string[][] = [];
    const reports: ImageEditBestOfReport[] = [];
    for (const [prompt, unavailableModels] of [['Recolor the truck deep blue.', []], ['Remove the halo.', []], ['Remove the halo.', [LITE.model]]] as const) {
      const seen: string[] = [];
      await runImageEditBestOf({ request: requestFor(routed, prompt, [TARGET]), bundle: routed, arm: FULL, configuration: { routing: ROUTING, rankCeilingMicros: 20_000 }, signal, ranker: null, unavailableModels, onReport: value => { reports.push(value); },
        armImageEdit: async (armRequest, _signal, index) => { seen.push(armRequest.imageService!.model); return result(edited(130 + index * 10), armRequest.maxCostMicros); } });
      models.push(seen);
    }
    expect(models).toEqual([[FULL.model, FULL.model, LITE.model], [FULL.model, LITE.model, LITE.model, LITE.model, LITE.model], [FULL.model, FULL.model, FULL.model]]);
    expect(reports.map(report => report.route)).toEqual(['full-object', 'edge-defect', 'edge-defect']);
    expect(reports[2]!.reassigned).toEqual([{ from: LITE.model, to: FULL.model, removedArms: 4, addedArms: 2 }]);
  });
  it('refuses before dispatch when every model is unavailable', async () => {
    const armImageEdit = vi.fn();
    await expect(runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.'), bundle, arm: FULL, configuration, signal, ranker: null, unavailableModels: [FULL.model, LITE.model], armImageEdit })).rejects.toMatchObject({ kind: 'model-unavailable', dispatch: 'notSent' });
    expect(armImageEdit).not.toHaveBeenCalled();
  });
  it('adds no mix fields to a uniform bundle report', async () => {
    const uniform = imageEditBestOfDescriptor(FULL, { arms: 3, rankCeilingMicros: 0 });
    let report: ImageEditBestOfReport | null = null;
    const out = await runImageEditBestOf({ request: requestFor(uniform, 'Remove the halo.', [TARGET]), bundle: uniform, arm: FULL, configuration: { arms: 3, rankCeilingMicros: 0 }, signal, onReport: value => { report = value; },
      armImageEdit: async (armRequest, _signal, index) => result(edited(130 + index * 10, index === 0 ? 10 : 0), armRequest.maxCostMicros) });
    expect(Object.keys(report!).sort()).toEqual(['arms', 'chargedMicros', 'chosenArm', 'ranking', 'rankingFailure', 'selection']);
    expect(report!.arms.every(entry => !('model' in entry))).toBe(true);
    expect(report!.chosenArm).toBe(0);
    expect(Object.keys(out.measurements).sort()).toEqual(['bestOfArms', 'bestOfChosenArm', 'bestOfValidArms', 'bestOfVisionRanked']);
  });
});

describe('best-of ranking passes and edge defects', () => {
  const THREE: ImageEditBestOfArmGroup[] = [{ arm: FULL, count: 1 }, { arm: LITE, count: 2 }];
  const configuration = { mix: THREE, rankCeilingMicros: 40_000 };
  const bundle = imageEditBestOfDescriptor(FULL, configuration);
  const ARMS = 1_500_000 + 2 * 300_000;
  /** Fake rankers: one always ranks the first-shown candidate first; one always prefers the darker edit wherever it is shown. */
  const firstShown = (flags: { edgeDefects?: (shown: number) => boolean } = {}) => ({ ceilingMicros: 20_000, rank: vi.fn(async (input: { candidates: readonly GeneralImagePixels[] }) => ({ order: input.candidates.map((_, index) => index), chargedMicros: 5_000, costStatus: 'reported' as const, ...(flags.edgeDefects ? { edgeDefects: input.candidates.map((_, index) => flags.edgeDefects!(index)) } : {}) })) });
  const tone = (pixels: GeneralImagePixels) => Buffer.from(pixels.rgbaBase64, 'base64')[(TARGET.y * W + TARGET.x) * 4]!;
  const darkest = () => ({ ceilingMicros: 20_000, rank: vi.fn(async (input: { candidates: readonly GeneralImagePixels[] }) => ({ order: input.candidates.map((candidate, index) => ({ index, value: tone(candidate) })).sort((a, b) => a.value - b.value).map(entry => entry.index), chargedMicros: 5_000, costStatus: 'reported' as const })) });
  async function runRanked(outputs: readonly GeneralImagePixels[], options: { ranker: ImageEditBestOfRanker; rankOrders?: 1 | 2; scores?: readonly number[] }) {
    let report: ImageEditBestOfReport | null = null;
    const out = await runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: options.ranker, onReport: value => { report = value; },
      ...(options.rankOrders ? { rankOrders: options.rankOrders } : {}),
      ...(options.scores ? { collateralFilter: (input: { candidate: GeneralImagePixels }) => ({ score: options.scores![outputs.indexOf(input.candidate)]!, pass: true }) } : {}),
      armImageEdit: async (armRequest, _signal, index) => result(outputs[index]!, armRequest.maxCostMicros) });
    return { report: report!, out };
  }
  const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const LEVELS = [0.001, 0.005, 0.009];

  // The presentation is a content-seeded shuffle, so over many slates the first-shown arm has the lower collateral score
  // than the last-shown one about half the time; the finite sample here is reported, not tuned (expectation 0.5).
  it('with a first-shown ranker, two passes break the tie by collateral and the first-shown arm wins about half the time', async () => {
    const wins = { 1: 0, 2: 0 }, runs = { 1: 0, 2: 0 };
    for (let base = 0; base < 30; base++) for (const permutation of permutations) {
      const outputs = [0, 1, 2].map(index => edited(120 + base * 3 + index * 20));
      const scores = permutation.map(rank => LEVELS[rank]!);
      for (const rankOrders of [1, 2] as const) {
        const ranker = firstShown();
        const { report, out } = await runRanked(outputs, { ranker, rankOrders, scores });
        const presented = report.ranking!.presentedOrder;
        runs[rankOrders]++; if (report.chosenArm === presented[0]) wins[rankOrders]++;
        expect(ranker.rank).toHaveBeenCalledTimes(rankOrders);
        expect(out.chargedMicros).toBe(ARMS + rankOrders * 5_000);
        expect(out.chargedMicros).toBeLessThanOrEqual(bundle.maxCostMicrosPerCall);
        if (rankOrders === 1) { expect(report.ranking!.orders).toBeUndefined(); continue; }
        // The second pass saw the presented order reversed; its first-shown arm is the first pass's last.
        expect(ranker.rank.mock.calls[1]![0].candidates).toEqual([...ranker.rank.mock.calls[0]![0].candidates].reverse());
        expect(report.ranking!.orders).toEqual([presented, [...presented].reverse()]);
        expect(report.ranking!.tieBroken).toBe(true);
        const [first, last] = [presented[0]!, presented[2]!];
        expect(report.chosenArm).toBe(scores[first]! < scores[last]! ? first : last);
        expect(report.ranking!.chargedMicros).toBe(10_000);
      }
    }
    expect(runs[2]).toBe(180);
    expect(wins[1] / runs[1]).toBe(1);
    console.info(`first-shown win rate: rankOrders 1 ${wins[1]}/${runs[1]}, rankOrders 2 ${wins[2]}/${runs[2]}`);
    expect(Math.abs(wins[2] / runs[2] - 0.5)).toBeLessThan(0.1);
  });
  it('picks the same arm whichever end of the slate a position-biased ranker favours', async () => {
    const lastShown = () => ({ ceilingMicros: 20_000, rank: vi.fn(async (input: { candidates: readonly GeneralImagePixels[] }) => ({ order: input.candidates.map((_, index) => input.candidates.length - 1 - index), chargedMicros: 5_000, costStatus: 'reported' as const })) });
    for (let base = 0; base < 6; base++) for (const permutation of permutations) {
      const outputs = [0, 1, 2].map(index => edited(120 + base * 3 + index * 20)), scores = permutation.map(rank => LEVELS[rank]!);
      const [first, last] = await Promise.all([runRanked(outputs, { ranker: firstShown(), rankOrders: 2, scores }), runRanked(outputs, { ranker: lastShown(), rankOrders: 2, scores })]);
      expect(last.report.chosenArm).toBe(first.report.chosenArm);
    }
  });
  it('agrees with itself when the ranker is order-consistent', async () => {
    for (let base = 0; base < 6; base++) {
      const outputs = [0, 1, 2].map(index => edited(170 - base * 3 - index * 20));
      const { report } = await runRanked(outputs, { ranker: darkest(), rankOrders: 2, scores: [0.009, 0.005, 0.001] });
      expect(report.chosenArm).toBe(2);
      expect(report.ranking!.tieBroken).toBe(false);
      expect(report.ranking!.order[0]).toBe(2);
      expect(report.ranking!.orders![0]![0]).toBe(2);
      expect(report.ranking!.orders![1]![0]).toBe(2);
    }
  });
  it('falls back to the first pass when the second ranking call fails, charging both', async () => {
    const outputs = [0, 1, 2].map(index => edited(130 + index * 20));
    let calls = 0;
    const ranker = { ceilingMicros: 20_000, rank: vi.fn(async (input: { candidates: readonly GeneralImagePixels[] }) => { if (++calls === 2) throw Object.assign(new Error('x'), { chargedMicros: 3_000, reason: 'http-429' }); return { order: input.candidates.map((_, index) => index), chargedMicros: 5_000, costStatus: 'reported' as const }; }) };
    const { report, out } = await runRanked(outputs, { ranker, rankOrders: 2, scores: [0.001, 0.005, 0.009] });
    expect(report).toMatchObject({ selection: 'vision-ranking', rankingFailure: 'second-order-failed' });
    expect(report.chosenArm).toBe(report.ranking!.presentedOrder[0]);
    expect(report.ranking!.orders).toBeUndefined();
    expect(report.presentedOrder).toEqual(report.ranking!.presentedOrder);
    expect(out.chargedMicros).toBe(ARMS + 5_000 + 3_000);
    expect(out.costStatus).toBe('upper-bound');
  });
  it('refuses two passes the rank ceiling cannot cover, and any other pass count, before dispatch', async () => {
    const armImageEdit = vi.fn();
    const single = { mix: THREE, rankCeilingMicros: 20_000 }, singleBundle = imageEditBestOfDescriptor(FULL, single);
    await expect(runImageEditBestOf({ request: requestFor(singleBundle, 'Remove the halo.', [TARGET]), bundle: singleBundle, arm: FULL, configuration: single, signal, ranker: firstShown(), rankOrders: 2, armImageEdit })).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    await expect(runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: firstShown(), rankOrders: 3 as unknown as 2, armImageEdit })).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(armImageEdit).not.toHaveBeenCalled();
  });
  it('passes over an applied arm with edge defects while a clean applied arm remains, and keeps the top arm when all are defective', async () => {
    const outputs = [0, 1, 2].map(index => edited(130 + index * 20));
    const dirtyTop = await runRanked(outputs, { ranker: firstShown({ edgeDefects: shown => shown === 0 }) });
    const presented = dirtyTop.report.ranking!.presentedOrder;
    expect(dirtyTop.report.chosenArm).toBe(presented[1]);
    expect(dirtyTop.report.ranking!.edgeDefectsDropped).toEqual([presented[0]]);
    const allDirty = await runRanked(outputs, { ranker: firstShown({ edgeDefects: () => true }) });
    expect(allDirty.report.chosenArm).toBe(allDirty.report.ranking!.presentedOrder[0]);
    expect(allDirty.report.ranking!.edgeDefectsDropped).toBeUndefined();
    // Two passes: an arm flagged in either pass is defective (here the reversed pass flags its first-shown arm).
    const second = await runRanked(outputs, { ranker: firstShown({ edgeDefects: shown => shown === 0 }), rankOrders: 2, scores: [0.001, 0.005, 0.009] });
    const shown = second.report.ranking!.presentedOrder;
    expect(new Set(second.report.ranking!.edgeDefectsDropped)).toEqual(new Set([shown[0], shown[2]]));
    expect(second.report.chosenArm).toBe(shown[1]);
  });
  it('never passes over an edge-defective arm for one the ranker judged not to apply the request', async () => {
    const outputs = [0, 1, 2].map(index => edited(130 + index * 20));
    const ranker = { ceilingMicros: 20_000, rank: vi.fn(async () => ({ order: [0, 1, 2], chargedMicros: 5_000, costStatus: 'reported' as const, edgeDefects: [true, false, false], appliedRequestedChange: [true, false, false] })) };
    const { report } = await runRanked(outputs, { ranker });
    expect(report.chosenArm).toBe(report.ranking!.presentedOrder[0]);
    expect(report.ranking!.edgeDefectsDropped).toBeUndefined();
  });
});

describe('mixed best-of straggler cutoff', () => {
  afterEach(() => vi.useRealTimers());
  const bundle = imageEditBestOfDescriptor(FULL, { mix: LITE_HEAVY, rankCeilingMicros: 20_000 });
  const configuration = { mix: LITE_HEAVY, rankCeilingMicros: 20_000 };
  const later = (ms: number, value: GeneralImageServiceResult) => new Promise<GeneralImageServiceResult>(resolve => setTimeout(() => resolve(value), ms));
  it('waits for the slower 2.1 arm when the Lite arms are valid first, in both straggler modes', async () => {
    for (const stragglers of ['abort', 'detach'] as const) {
      vi.useFakeTimers();
      const signals: AbortSignal[] = [], detached: number[] = [];
      let report: ImageEditBestOfReport | null = null;
      const running = runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: null, stragglers, onDetach: index => { detached.push(index); }, onReport: value => { report = value; },
        armImageEdit: (armRequest, armSignal, index) => { signals[index] = armSignal; return later(index === 0 ? 13_000 : 7_000, result(edited(130 + index * 10), armRequest.maxCostMicros)); } });
      await vi.advanceTimersByTimeAsync(13_000);
      await running;
      expect(signals[0]!.aborted).toBe(false);
      expect(detached).toEqual([]);
      expect(report!.arms.map(entry => entry.status)).toEqual(['valid', 'valid', 'valid', 'valid', 'valid']);
      expect(report!.arms[0]!.measurement).not.toBeNull();
      vi.useRealTimers();
    }
  });
  it('still cuts a hung Lite arm at 1.5x the slowest valid arm once every model has returned', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    let report: ImageEditBestOfReport | null = null, settled = false;
    const running = runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: null, onReport: value => { report = value; },
      armImageEdit: (armRequest, armSignal, index) => { signals[index] = armSignal; return index === 4 ? new Promise(() => undefined) : later(index === 0 ? 13_000 : 7_000, result(edited(130 + index * 10), armRequest.maxCostMicros)); } }).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(19_499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect((signals[4]!.reason as DOMException).message).toBe(IMAGE_EDIT_BEST_OF_STRAGGLER_REASON);
    expect(report!.arms.map(entry => entry.status)).toEqual(['valid', 'valid', 'valid', 'valid', 'failed']);
    expect(report!.arms[4]).toMatchObject({ chargedMicros: 300_000, failure: { kind: 'straggler-cutoff' } });
  });
  it('arms the cutoff when the last model to report failed, from the slowest valid arm', async () => {
    vi.useFakeTimers();
    let report: ImageEditBestOfReport | null = null, settled = false;
    const running = runImageEditBestOf({ request: requestFor(bundle, 'Remove the halo.', [TARGET]), bundle, arm: FULL, configuration, signal, ranker: null, onReport: value => { report = value; },
      armImageEdit: (armRequest, _signal, index) => {
        if (index === 0) return new Promise((_resolve, reject) => setTimeout(() => reject(new ImageServiceFailure('unknown', 'sent')), 9_000));
        return index >= 3 ? new Promise(() => undefined) : later(7_000, result(edited(130 + index * 10), armRequest.maxCostMicros));
      } }).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(10_499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(report!.arms.map(entry => entry.status)).toEqual(['failed', 'valid', 'valid', 'failed', 'failed']);
    expect(report!.arms.slice(3).every(entry => entry.failure?.kind === 'straggler-cutoff')).toBe(true);
  });
});
