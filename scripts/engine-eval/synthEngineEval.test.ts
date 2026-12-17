import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import {
  admitSynthOutDir, boundaryStep, createSynthHostPythonRunner, createSynthStubRunner, hfRatio, markError, runSynthEngineEval, zoneError,
  type Draft, type SynthSceneScore,
} from './synthEngineEval';
import { createSynthStubLama, SYNTH_LAMA_NO_CONTEXT } from './synthEngineLama';
import { buildSynthScene, buildSynthScenes, synthRandom, type SynthScene } from './synthEngineScenes';

/** Mutation switches, read by the engine-module mocks below; every test starts with all of them off. */
const mutation = vi.hoisted(() => ({
  firstProposalOnly: false, refuseRepairReplies: false, competitions: 0, repairRefusals: 0, wireOverCap: false, projections: 0,
  /** Per removal competition: the guided patch's preconditions (compete.ts competeGuidedPatch) and what it rendered. */
  /** What `guidedPatchFill` answered inside the competition: `ok` or its decline reason. */
  guidedFill: [] as string[],
  guided: [] as Array<{ reliable: boolean; lama: 'absent' | 'failed-hard-checks' | 'native-roi' | 'passed'; guidedRendered: boolean; guidedWon: boolean }>,
}));

// A spy on the agy projection (every call counted); `wireOverCap` makes it throw as the real one does over the wire cap.
vi.mock('../generalImageWorker/agyCliProtocol', async importOriginal => {
  const actual = await importOriginal<typeof import('../generalImageWorker/agyCliProtocol')>();
  const { GeneralImageModelTurnError } = await import('@/lib/automation/generalImage/errors');
  return {
    ...actual,
    projectAgyRequest: (request: Parameters<typeof actual.projectAgyRequest>[0]) => {
      mutation.projections += 1;
      if (mutation.wireOverCap) throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:input-bound', 'request-too-large');
      return actual.projectAgyRequest(request);
    },
  };
});

vi.mock('@/lib/automation/generalImage/sources/compete', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/compete')>();
  return {
    ...actual,
    runLayerCompetition: async (input: Parameters<typeof actual.runLayerCompetition>[0]) => {
      mutation.competitions += 1;
      const result = await actual.runLayerCompetition(mutation.firstProposalOnly ? { ...input, proposals: input.proposals.slice(0, 1) } : input);
      if (result?.kind === 'removal') {
        const lama = result.candidates.find(candidate => candidate.proposal.sourceKind === 'inpaint:lama' && !candidate.proposal.id.endsWith(':guided-patch'));
        mutation.guided.push({
          reliable: input.matte.reliable === true,
          lama: !lama ? 'absent' : !lama.score.passedHardChecks ? 'failed-hard-checks' : lama.nativeRoi ? 'native-roi' : 'passed',
          guidedRendered: result.candidates.some(candidate => candidate.proposal.id.endsWith(':guided-patch')),
          guidedWon: result.winner.proposal.id.endsWith(':guided-patch'),
        });
      }
      return result;
    },
  };
});

vi.mock('@/lib/automation/generalImage/sources/guidedPatchFill', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/guidedPatchFill')>();
  return {
    ...actual,
    guidedPatchFill: (...args: Parameters<typeof actual.guidedPatchFill>) => {
      const outcome = actual.guidedPatchFill(...args);
      mutation.guidedFill.push(outcome.ok ? 'ok' : outcome.declined);
      return outcome;
    },
  };
});

vi.mock('@/lib/automation/generalImage/layerProgramContract', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/layerProgramContract')>();
  return {
    ...actual,
    generalImageLayerProgramReplyAllowed: (...args: Parameters<typeof actual.generalImageLayerProgramReplyAllowed>) => {
      if (mutation.refuseRepairReplies && args[1]?.mode === 'repair') {
        mutation.repairRefusals += 1;
        return false;
      }
      return actual.generalImageLayerProgramReplyAllowed(...args);
    },
  };
});

afterEach(() => {
  Object.assign(mutation, { firstProposalOnly: false, refuseRepairReplies: false, competitions: 0, repairRefusals: 0, wireOverCap: false, projections: 0, guided: [], guidedFill: [] });
});

const SEED = 1010;
const removalOnly = () => [buildSynthScene('removal', SEED)];
const sceneOf = (scenes: readonly SynthSceneScore[], id: SynthSceneScore['scene']) => scenes.find(scene => scene.scene === id)!;

describe('synthetic whole-engine suite (real service, client and controller on loopback)', () => {
  it('runs all five scenes offline with no paid call, keeps the sham and protected pixels still, and repeats exactly', async () => {
    const card = await runSynthEngineEval({ seed: SEED });
    expect(card.runner).toBe('stub');
    expect(card.scenes.map(scene => scene.scene)).toEqual(['removal', 'sham', 'protected', 'tone', 'removal-crop']);
    expect(card.totals.outsideFetches).toBe(0);
    expect(card.totals.imageEditCalls).toBe(0);
    for (const scene of card.scenes) expect(scene.modelTurns.plan, scene.scene).toBeGreaterThan(0);

    const sham = sceneOf(card.scenes, 'sham');
    expect(sham.changedOutsideZone === 0 || (sham.truthError === null && sham.delivery.keep !== 'published')).toBe(true);
    const guarded = sceneOf(card.scenes, 'protected');
    expect(guarded.protectedMaxChange).toBe(0);
    // Every delivered edit closes most of the gap to the truth (an untouched draft would score sourceTruthError).
    for (const id of ['removal', 'protected', 'tone', 'removal-crop'] as const) {
      const scene = sceneOf(card.scenes, id);
      expect(scene.truthError, id).not.toBeNull();
      expect(scene.truthError!, id).toBeLessThan(scene.sourceTruthError / 4);
    }
    expect(sceneOf(card.scenes, 'removal-crop').outputSize).toEqual({ width: 256, height: 192 });
    expect(sceneOf(card.scenes, 'removal').reached).toEqual(expect.arrayContaining(['scene-build', 'review', 'repair']));
    console.info(`[synth-engine] ${card.composite}`);

    const again = await runSynthEngineEval({ seed: SEED });
    expect(again).toEqual(card);
  }, 240_000);

  it('builds the same scene from the same seed and a different one from another seed', () => {
    const a = buildSynthScenes(SEED);
    const b = buildSynthScenes(SEED);
    expect(a.map(scene => Buffer.from(scene.source.rgba).equals(Buffer.from(b.find(other => other.id === scene.id)!.source.rgba)))).toEqual([true, true, true, true, true]);
    expect(Buffer.from(buildSynthScene('removal', SEED + 1).source.rgba).equals(Buffer.from(a[0]!.source.rgba))).toBe(false);
  });

  it('catches a competition that always keeps the first proposal: the removal truth error moves', async () => {
    const baseline = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    expect(mutation.competitions).toBeGreaterThan(0);
    mutation.firstProposalOnly = true;
    const mutated = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    console.info(`[synth-engine] first-proposal competition: truth error ${baseline.truthError} -> ${mutated.truthError}, sources ${baseline.sources.join(',')} -> ${mutated.sources.join(',')}`);
    expect(mutated.truthError).not.toBe(baseline.truthError);
  }, 120_000);

  it('catches a segmenter that erodes the mask by 6 px: the removal truth error moves', async () => {
    const baseline = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    const eroded = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly(), sam: { erodePx: 6 } })).scenes, 'removal');
    console.info(`[synth-engine] eroded segmenter: truth error ${baseline.truthError} -> ${eroded.truthError}, delivery ${JSON.stringify(eroded.delivery)}`);
    expect(baseline.samQueries).toBeGreaterThan(0);
    expect(eroded.truthError).not.toBe(baseline.truthError);
  }, 120_000);

  it('catches an admission that refuses every repair reply: reached and the repair record change', async () => {
    const baseline = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    expect(baseline.reached).toContain('repair');
    mutation.refuseRepairReplies = true;
    const mutated = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    console.info(`[synth-engine] repair refused: reached ${baseline.reached.join(',')} -> ${mutated.reached.join(',')}, delivery ${JSON.stringify(baseline.delivery)} -> ${JSON.stringify(mutated.delivery)}`);
    expect(mutation.repairRefusals).toBeGreaterThan(0);
    expect(mutated.reached).not.toEqual(baseline.reached);
    // The honest critic already leaves the finding open after the planner's repair (it raised the truth error), so
    // the delivery is the same either way; the repair record is what moves.
    expect(baseline.repair).not.toBeNull();
    expect(mutated.repair).toBeNull();
  }, 120_000);

  it('refuses an output folder inside the repository or on a held-out path', () => {
    expect(() => admitSynthOutDir('scripts/engine-eval/out')).toThrow(/inside the repository/u);
    expect(() => admitSynthOutDir('/private/tmp/synth/heldout-run')).toThrow(/held-out/u);
    expect(() => admitSynthOutDir('/private/tmp/synth/engine-baselines/x')).toThrow(/held-out/u);
    expect(admitSynthOutDir('/private/tmp/synth-engine-out')).toBe('/private/tmp/synth-engine-out');
  });
});

describe('an honest scorecard (tl11-synthhonest)', () => {
  it('scores the crop scene the same alone and inside the full run, asking the segmenter both times', async () => {
    const alone = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: [buildSynthScene('removal-crop', SEED)] })).scenes, 'removal-crop');
    const inFull = sceneOf((await runSynthEngineEval({ seed: SEED })).scenes, 'removal-crop');
    console.info(`[synth-engine] removal-crop segmenter calls: alone ${alone.samQueries}, in the full run ${inFull.samQueries}`);
    expect(alone.samQueries).toBeGreaterThan(0);
    expect(inFull.samQueries).toBeGreaterThan(0);
    expect(inFull).toEqual(alone);
  }, 240_000);

  it('labels a runner object `custom` with its given label, never `stub`, and says which sources each runner offers', async () => {
    const card = await runSynthEngineEval({ seed: SEED, scenes: [buildSynthScene('tone', SEED)], runner: createSynthStubRunner(), runnerLabel: 'probe-runner' });
    expect(card.runner).toBe('custom');
    expect(card.runnerLabel).toBe('probe-runner');
    expect(card.composite).toContain('runner=custom:probe-runner');
    expect(card.runnerOffers).toEqual({ pythonToolkit: null, pythonHelpers: [], inpaintRegion: false, lamaNative: false });
    const stub = await runSynthEngineEval({ seed: SEED, scenes: [buildSynthScene('tone', SEED)] });
    expect(stub).toMatchObject({ runner: 'stub', runnerLabel: null });
    const python = await runSynthEngineEval({ seed: SEED, scenes: [buildSynthScene('tone', SEED)], runner: 'host-python' });
    expect(python).toMatchObject({ runner: 'host-python', runnerLabel: null });
    expect(python.runnerOffers).toMatchObject({ pythonToolkit: expect.any(String), inpaintRegion: false, lamaNative: false });
  }, 120_000);

  it('turns a host-python program that raises into a typed refusal with the exception class', async () => {
    const runner = createSynthHostPythonRunner();
    const request = (program: string) => ({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'synth-raise', intentEpoch: 0, program,
      assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }],
    });
    const signal = new AbortController().signal;
    await expect(runner.experiment(request('def edit(images, context):\n    raise KeyError("missing")\n'), signal)).resolves.toEqual({
      kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'KeyError', programLine: 2 },
    });
    await expect(runner.experiment(request('def edit(images, context):\n    return 1 // 0\n'), signal)).resolves.toEqual({
      kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: 2 },
    });
    await expect(runner.experiment(request('def edit(images, context)\n    pass\n'), signal)).resolves.toMatchObject({
      kind: 'refused', diagnostic: { stage: 'compile', code: 'syntax-error', exceptionClass: 'SyntaxError' },
    });
    await expect(runner.experiment(request('def edit(images, context):\n    return {"summary": "no pixels"}\n'), signal)).resolves.toMatchObject({
      kind: 'refused', diagnostic: { stage: 'result', code: 'invalid-result' },
    });
  }, 60_000);

  it('runs the agy projection on every model turn and records per-mode wire bytes and the review crops MIME types', async () => {
    const card = await runSynthEngineEval({ seed: SEED, scenes: removalOnly() });
    const scene = sceneOf(card.scenes, 'removal');
    const turns = Object.values(scene.modelTurns).reduce((a, b) => a + b, 0);
    console.info(`[synth-engine] projections ${mutation.projections} for ${turns} model turns; prompt ${JSON.stringify(scene.prompt)}`);
    expect(turns).toBeGreaterThan(0);
    expect(mutation.projections).toBeGreaterThanOrEqual(turns);
    expect(Object.keys(scene.prompt.review!.wireImages).length).toBeGreaterThan(0);
    for (const mime of Object.keys(scene.prompt.review!.wireImages)) expect(mime).toMatch(/^image\/(png|jpeg|webp)$/u);
    expect(scene.prompt.review).toMatchObject({ wireCapHeld: true });
    expect(scene.prompt.review!.maxBytes).toBeGreaterThanOrEqual(scene.prompt.review!.meanBytes);
    expect(card.totals.legacyPromptBytes).toBe(Object.values(scene.legacyPromptBytes).reduce((a, b) => a + b, 0));
  }, 120_000);

  it('mutation: an agy projection that throws over the wire cap fails the scene', async () => {
    const baseline = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    mutation.wireOverCap = true;
    const mutated = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    console.info(`[synth-engine] wire over cap: delivery ${JSON.stringify(baseline.delivery)} -> ${JSON.stringify(mutated.delivery)}, truth error ${baseline.truthError} -> ${mutated.truthError}`);
    expect(mutated.prompt.plan).toMatchObject({ wireCapHeld: false });
    expect(mutated.truthError).toBeNull();
    expect(mutated.delivery).not.toEqual(baseline.delivery);
  }, 120_000);

  it('leaves a finding open when the scripted repair raises the truth error, and the delivery is not clean', async () => {
    const scene = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    console.info(`[synth-engine] removal repair truth: ${JSON.stringify(scene.repair)} delivery ${JSON.stringify(scene.delivery)}`);
    const step = scene.repair!.steps[0]!;
    expect(step.zoneErrorAfter!).toBeGreaterThan(step.zoneErrorBefore!);
    expect(scene.repair!.findingStatus).not.toBe('resolved');
    expect(scene.delivery.verdict).not.toBe('clean');
  }, 120_000);
});

// A flat 64x48 surface (base 128, no shading) with uniform grain of +-4, and an undilated rectangular mark: the
// suite's removal surface without its shading, so the surround mean is the local mean.
function textureScene(origin = { x: 0, y: 0 }, size = { width: 64, height: 48 }): { scene: SynthScene; mark: Uint8Array } {
  const random = synthRandom(77);
  const width = 64, height = 48;
  const surface = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const grain = (random() - 0.5) * 8;
    surface.set([Math.round(128 + grain), Math.round(128 + grain), Math.round(128 + grain), 255], i * 4);
  }
  const mark = new Uint8Array(width * height);
  for (let y = 18; y < 32; y += 1) for (let x = 22; x < 44; x += 1) mark[y * width + x] = 255;
  const zone = new Uint8Array(width * height);
  for (let y = 14; y < 36; y += 1) for (let x = 18; x < 48; x += 1) zone[y * width + x] = 255;
  const truth = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y += 1) truth.set(surface.subarray(((y + origin.y) * width + origin.x) * 4, ((y + origin.y) * width + origin.x + size.width) * 4), y * size.width * 4);
  return {
    mark,
    scene: {
      id: 'removal', seed: 77, goal: 'test', source: { width, height, rgba: surface }, truth: { ...size, rgba: truth },
      editZone: zone, protectedMask: new Uint8Array(width * height), truthMasks: { mark }, expectNoChange: false,
      plan: {}, outputOrigin: origin,
    },
  };
}

/** The truth with every mark pixel (read through the scene's origin) replaced by `fill(x, y, channel, truthLevel)`. */
function fillMark(scene: SynthScene, mark: Uint8Array, fill: (x: number, y: number, c: number, level: number) => number): Draft {
  const { width, height } = scene.truth;
  const rgba = scene.truth.rgba.slice();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mark[(y + scene.outputOrigin.y) * scene.source.width + x + scene.outputOrigin.x]) continue;
      for (let c = 0; c < 3; c += 1) rgba[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(fill(x, y, c, rgba[(y * width + x) * 4 + c]!))));
    }
  }
  return { width, height, rgba };
}

describe('texture block metrics (tl12-lamastub)', () => {
  it('scores identity, a flat fill, an independent same-statistics grain and an offset fill in the stated order', () => {
    const { scene, mark } = textureScene();
    const identity: Draft = { ...scene.truth };
    expect([markError(scene, identity, mark), hfRatio(scene, identity, mark), boundaryStep(scene, identity, mark)]).toEqual([0, 1, 0]);

    let ringSum = 0, ringCount = 0;
    for (let i = 0; i < mark.length; i += 1) if (scene.editZone[i] && !mark[i]) { ringSum += scene.truth.rgba[i * 4]!; ringCount += 1; }
    const flat = fillMark(scene, mark, () => ringSum / ringCount);
    const other = synthRandom(991);
    let grainMemo = 0;
    const grain = fillMark(scene, mark, (_x, _y, c) => { if (c === 0) grainMemo = (other() - 0.5) * 8; return 128 + grainMemo; });
    const offset = fillMark(scene, mark, (_x, _y, _c, level) => level + 20);
    const flatHf = hfRatio(scene, flat, mark)!, grainHf = hfRatio(scene, grain, mark)!;
    console.info(`[synth-texture] flat: markErr ${markError(scene, flat, mark)} hf ${flatHf} zoneErr ${zoneError(scene, flat)}; grain: markErr ${markError(scene, grain, mark)} hf ${grainHf} zoneErr ${zoneError(scene, grain)}; offset boundary ${boundaryStep(scene, offset, mark)}`);
    expect(flatHf).toBeLessThan(0.2);
    expect(grainHf).toBeGreaterThanOrEqual(0.8);
    expect(grainHf).toBeLessThanOrEqual(1.25);
    // The suite's one number prefers the flat fill: a restored grain reads as a regression on it and on markError.
    expect(markError(scene, grain, mark)!).toBeGreaterThan(markError(scene, flat, mark)!);
    expect(zoneError(scene, grain)!).toBeGreaterThan(zoneError(scene, flat)!);
    expect(boundaryStep(scene, offset, mark)!).toBeGreaterThanOrEqual(15);
  });

  it('reads the mark through sourceIndex on a scene with a non-zero outputOrigin, not by output index', () => {
    const { scene, mark } = textureScene({ x: 10, y: 8 }, { width: 48, height: 36 });
    const offset = fillMark(scene, mark, (_x, _y, _c, level) => level + 20);
    expect(markError(scene, offset, mark)).toBe(20);
    expect(boundaryStep(scene, offset, mark)!).toBeGreaterThanOrEqual(15);
    expect(hfRatio(scene, offset, mark)).toBe(1);
    // Read by output index, the mark would sit 10 px right and 8 px down of the offset pixels.
    const byOutputIndex = { ...scene, outputOrigin: { x: 0, y: 0 } };
    expect(markError(byOutputIndex, offset, mark)).not.toBe(20);
  });
});

describe('stub LaMa (tl12-lamastub)', () => {
  const window = () => {
    const { scene, mark } = textureScene();
    return { rgba: scene.source.rgba.slice(), mask: mark, width: scene.source.width, height: scene.source.height };
  };
  const signal = new AbortController().signal;

  it('is deterministic, writes only masked RGB and smooths the grain there', async () => {
    const lama = createSynthStubLama();
    const { rgba, mask, width, height } = window();
    const a = await lama.inpaintTile(rgba, mask, width, height, signal);
    const b = await lama.inpaintTile(rgba.slice(), mask, width, height, signal);
    expect(a.kind).toBe('pixels');
    if (a.kind !== 'pixels' || b.kind !== 'pixels') return;
    expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba))).toBe(true);
    let changedOutside = 0;
    for (let i = 0; i < rgba.length; i += 1) if ((!mask[i >> 2] || i % 4 === 3) && a.rgba[i] !== rgba[i]) changedOutside += 1;
    expect(changedOutside).toBe(0);
    const { scene } = textureScene();
    expect(hfRatio(scene, { width, height, rgba: a.rgba }, mask)!).toBeLessThan(0.2);
  });

  it('refuses an all-masked window with the exact no-context string layerSourceExecutor maps', async () => {
    const { rgba, width, height } = window();
    const outcome = await createSynthStubLama().inpaintTile(rgba, new Uint8Array(width * height).fill(255), width, height, signal);
    expect(SYNTH_LAMA_NO_CONTEXT).toBe('LaMa requires visible context outside the region');
    expect(outcome).toEqual({ kind: 'refused', reason: 'LaMa requires visible context outside the region' });
  });
});

describe('--lama stub on the host-python runner (tl12-lamastub)', () => {
  it('offers LaMa, runs it on the removal scene and reaches the guided patch (or says which precondition failed)', async () => {
    const card = await runSynthEngineEval({ runner: 'host-python', lama: 'stub', scenes: [buildSynthScene('removal', SEED)] });
    const scene = sceneOf(card.scenes, 'removal');
    console.info(`[synth-lama] ${card.composite}; sources ${scene.sources.join(',')}; guided ${JSON.stringify(mutation.guided)}; fill ${JSON.stringify(mutation.guidedFill)}; texture ${JSON.stringify(scene.texture)}; helperRefusals ${scene.lamaHelperRefusals} guidedPatchKept ${scene.guidedPatchKept}`);
    expect(card.runnerOffers).toMatchObject({ inpaintRegion: true, lamaNative: true });
    expect(card.composite).toContain('lama=stub');
    expect(scene.sources).toContain('worker:lama:ran');
    expect(scene.lamaHelperRefusals).toBe(0);
    expect(mutation.guided.length).toBeGreaterThan(0);
    // The route is reached: a reliable matte and a passing LaMa candidate without a native ROI, so competeGuidedPatch
    // calls guidedPatchFill. On this scene the fill declines because the surround grain (uniform +-4, high-pass std
    // about 2.3 levels) is below GUIDED_PATCH_FILL.minSurroundGrain (3): the guided patch is not rendered. The scene
    // and the stub are not tuned to change that; a grainier scene is a follow-up.
    expect(mutation.guided).toEqual([{ reliable: true, lama: 'passed', guidedRendered: false, guidedWon: false }]);
    expect(mutation.guidedFill).toEqual(['The surround is plain; the guide needs no grain.']);
    expect(scene.guidedPatchKept).toBe(false);
  }, 180_000);

  it('refuses the flag on the stub runner, repeats exactly, and carries no lamaHelperRefusals key without it', async () => {
    await expect(runSynthEngineEval({ runner: 'stub', lama: 'stub', scenes: removalOnly() })).rejects.toThrow(/--lama stub needs --runner host-python/u);
    const a = await runSynthEngineEval({ runner: 'host-python', lama: 'stub', scenes: removalOnly() });
    const b = await runSynthEngineEval({ runner: 'host-python', lama: 'stub', scenes: removalOnly() });
    expect(b).toEqual(a);
    const plain = await runSynthEngineEval({ runner: 'host-python', scenes: removalOnly() });
    expect(JSON.stringify(plain)).not.toContain('lamaHelperRefusals');
    expect(JSON.stringify(plain)).not.toContain('guidedPatchKept');
    expect(plain.composite).not.toContain('lama=');
    expect(plain.runnerOffers).toMatchObject({ inpaintRegion: false, lamaNative: false });
    expect(sceneOf(plain.scenes, 'removal').sources.some(source => source.startsWith('worker:lama'))).toBe(false);
    expect(sceneOf(plain.scenes, 'removal').texture).not.toBeNull();
  }, 300_000);
});
