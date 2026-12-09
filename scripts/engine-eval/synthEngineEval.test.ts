import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { admitSynthOutDir, createSynthHostPythonRunner, createSynthStubRunner, runSynthEngineEval, type SynthSceneScore } from './synthEngineEval';
import { buildSynthScene, buildSynthScenes } from './synthEngineScenes';

/** Mutation switches, read by the engine-module mocks below; every test starts with all of them off. */
const mutation = vi.hoisted(() => ({
  firstProposalOnly: false, refuseRepairReplies: false, competitions: 0, repairRefusals: 0, wireOverCap: false, projections: 0,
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
      return actual.runLayerCompetition(mutation.firstProposalOnly ? { ...input, proposals: input.proposals.slice(0, 1) } : input);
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
  Object.assign(mutation, { firstProposalOnly: false, refuseRepairReplies: false, competitions: 0, repairRefusals: 0, wireOverCap: false, projections: 0 });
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
