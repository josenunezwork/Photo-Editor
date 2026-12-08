import { afterEach, describe, expect, it, vi } from 'vitest';
import { admitSynthOutDir, runSynthEngineEval, type SynthSceneScore } from './synthEngineEval';
import { buildSynthScene, buildSynthScenes } from './synthEngineScenes';

/** Mutation switches, read by the engine-module mocks below; every test starts with all of them off. */
const mutation = vi.hoisted(() => ({ firstProposalOnly: false, refuseRepairReplies: false, competitions: 0, repairRefusals: 0 }));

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
  Object.assign(mutation, { firstProposalOnly: false, refuseRepairReplies: false, competitions: 0, repairRefusals: 0 });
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

  it('catches an admission that refuses every repair reply: reached and the delivery state change', async () => {
    const baseline = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    expect(baseline.reached).toContain('repair');
    mutation.refuseRepairReplies = true;
    const mutated = sceneOf((await runSynthEngineEval({ seed: SEED, scenes: removalOnly() })).scenes, 'removal');
    console.info(`[synth-engine] repair refused: reached ${baseline.reached.join(',')} -> ${mutated.reached.join(',')}, delivery ${JSON.stringify(baseline.delivery)} -> ${JSON.stringify(mutated.delivery)}`);
    expect(mutation.repairRefusals).toBeGreaterThan(0);
    expect(mutated.reached).not.toEqual(baseline.reached);
    expect(mutated.delivery).not.toEqual(baseline.delivery);
  }, 120_000);

  it('refuses an output folder inside the repository or on a held-out path', () => {
    expect(() => admitSynthOutDir('scripts/engine-eval/out')).toThrow(/inside the repository/u);
    expect(() => admitSynthOutDir('/private/tmp/synth/heldout-run')).toThrow(/held-out/u);
    expect(() => admitSynthOutDir('/private/tmp/synth/engine-baselines/x')).toThrow(/held-out/u);
    expect(admitSynthOutDir('/private/tmp/synth-engine-out')).toBe('/private/tmp/synth-engine-out');
  });
});
