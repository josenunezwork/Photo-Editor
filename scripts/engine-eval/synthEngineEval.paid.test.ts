import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatSynthTable, runSynthEngineEval, SYNTH_STAGES, type SynthSceneScore } from './synthEngineEval';
import { buildSynthScene, buildSynthScenes, SYNTH_STAGE_SCENE_IDS, type SynthSceneId } from './synthEngineScenes';

/** Mutation switch read by the paid-comparison mock below; every test starts with it off. */
const mutation = vi.hoisted(() => ({ paidAlwaysWins: false, comparisons: 0 }));

vi.mock('@/lib/automation/generalImage/sources/paidPatchCompetition', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/paidPatchCompetition')>();
  return {
    ...actual,
    paidPatchWins: async (input: Parameters<typeof actual.paidPatchWins>[0]) => {
      mutation.comparisons += 1;
      return mutation.paidAlwaysWins ? { winner: 'paid' as const, rankCalls: 0, reason: 'mutated: paid always wins' } : actual.paidPatchWins(input);
    },
  };
});

afterEach(() => {
  Object.assign(mutation, { paidAlwaysWins: false, comparisons: 0 });
});

const SEED = 1010;
const only = (...ids: SynthSceneId[]) => ids.map(id => buildSynthScene(id, SEED));
const sceneOf = (scenes: readonly SynthSceneScore[], id: SynthSceneId) => scenes.find(scene => scene.scene === id)!;

describe('synthetic suite stage scenes (paid escalation, repair, native Keep)', () => {
  it('escalates the long shadow to exactly one stubbed paid call, offline, and reaches every named stage', async () => {
    const card = await runSynthEngineEval({ seed: SEED, scenes: buildSynthScenes(SEED, SYNTH_STAGE_SCENE_IDS) });
    console.info(formatSynthTable(card));
    expect(card.totals.outsideFetches).toBe(0);
    const shadow = sceneOf(card.scenes, 'long-shadow');
    expect(shadow.paid).toMatchObject({ calls: 1, posts: 1, refusals: [], targetNamed: true, winner: 'paid' });
    expect(shadow.paid!.reason).toMatch(/^Paid vs local: paid/u);
    expect(shadow.paid!.shadowLeft).toBe(0);
    expect(shadow.protectedMaxChange).toBe(0);
    expect(shadow.reached).toEqual(expect.arrayContaining(['witness-read', 'paid-call', 'paid-comparison']));
    // Recorded baseline (seed 1010, Nano Banana 3 carriers since 2026-12-08; 2.1 carriers gave 1.329 and 160): the paid
    // draft wins and takes the shadow (truth error 1.251 against 48.078 for the source), but 155 delivered pixels moved
    // outside the cable-and-shadow zone plus its 4 px allowance (the paid zone's relight band). A lane that tightens the
    // paid footprint flips this pin.
    expect(shadow.truthError).toBe(1.251);
    expect(shadow.changedOutsideZone).toBe(155);
    expect(card.totals.stagesReached).toBe(`${SYNTH_STAGES.length}/${SYNTH_STAGES.length}`);
  }, 240_000);

  it('refuses a paid reply that also erases the kept bowl, keeps the local draft and leaves the bowl untouched', async () => {
    const [scene] = (await runSynthEngineEval({ seed: SEED, scenes: only('erase-neighbour') })).scenes;
    console.info(`[synth-engine] erase-neighbour: ${JSON.stringify(scene!.paid)}`);
    expect(scene!.paid).toMatchObject({ calls: 1, posts: 1, refusals: ['service'], targetNamed: true, winner: null });
    expect(scene!.paid!.reason).toMatch(/alignment-outside-mask/u);
    expect(scene!.reached).not.toContain('paid-comparison');
    expect(scene!.delivery).toMatchObject({ phase: 'ready', keep: 'published' });
    expect(scene!.sources).toEqual(['layer:inpaint:donor']);
    expect(scene!.protectedMaxChange).toBe(0);
    // Recorded baseline: with the paid reply refused, the local draft keeps the whole cast shadow (shadowLeft 1).
    expect(scene!.paid!.shadowLeft).toBe(1);
  }, 120_000);

  it('records what a reframed paid reply does on the long shadow (a defect baseline)', async () => {
    const base = buildSynthScene('long-shadow', SEED);
    const reframed = { ...base, paid: { ...base.paid!, reply: 'reframed' as const } };
    const [scene] = (await runSynthEngineEval({ seed: SEED, scenes: [reframed] })).scenes;
    console.info(`[synth-engine] long-shadow reframed: ${JSON.stringify({ ...scene!.paid, truthError: scene!.truthError, outside: scene!.changedOutsideZone })}`);
    expect(scene!.paid).toMatchObject({ calls: 1, posts: 1, targetNamed: true });
    expect(scene!.protectedMaxChange).toBe(0);
    // Recorded defect (seed 1010): the reply zoomed 12% about its centre is NOT refused here (the dry run's cable scene
    // refuses it): it is accepted and wins the comparison, with truth error 2.406 (clean reply 1.251) and 518 pixels
    // moved outside the zone (clean reply 155), on Nano Banana 3 carriers (2.1 carriers: 2.442 and 475). The lane that
    // makes alignment catch it flips these pins to a refusal.
    expect(scene!.paid).toMatchObject({ refusals: [], winner: 'paid' });
    expect(scene!.truthError).toBe(2.406);
    expect(scene!.changedOutsideZone).toBe(518);
  }, 120_000);

  it('records one repair turn with its failure brief and finding strip, and one review after it', async () => {
    const [scene] = (await runSynthEngineEval({ seed: SEED, scenes: only('repair') })).scenes;
    console.info(`[synth-engine] repair: ${JSON.stringify(scene!.repair)}`);
    expect(scene!.repair).toMatchObject({ repairTurns: 1, reviewsAfterRepair: 1 });
    expect(scene!.reached).toEqual(expect.arrayContaining(['repair', 'delta-review']));
    // Recorded facts on main, not pass bars: the brief and strip travel; the review after the repair has no dossier.
    expect(scene!.repair).toMatchObject({ failureBrief: true, findingStrip: true, dossierAfterRepair: false, turnsUsed: 7 });
    // Recorded fact (tl11-synthhonest): the planner's donor refill raises the truth error inside the finding's box
    // (0.605 -> 0.754), so the honest critic reports the finding worsened instead of resolved.
    expect(scene!.repair).toMatchObject({ findingStatus: 'worsened', steps: [{ regionErrorBefore: 0.605, regionErrorAfter: 0.754 }] });
  }, 120_000);

  it('measures the draft against the native Keep for blur, sharpen and a crop then post blur, the same on two runs', async () => {
    const ids = ['keep-blur', 'keep-sharpen', 'crop-post-blur'] as const;
    const first = await runSynthEngineEval({ seed: SEED, scenes: only(...ids) });
    const second = await runSynthEngineEval({ seed: SEED, scenes: only(...ids) });
    expect(second).toEqual(first);
    for (const id of ids) {
      const scene = sceneOf(first.scenes, id);
      console.info(`[synth-engine] ${id} keep: ${JSON.stringify(scene.keep)}`);
      expect(scene.reached, id).toContain('native-keep');
      expect(Number.isFinite(scene.keep?.zoneDifference), id).toBe(true);
    }
    expect(sceneOf(first.scenes, 'keep-blur').keep).toMatchObject({ keptSize: { width: 768, height: 512 } });
    expect(sceneOf(first.scenes, 'crop-post-blur').keep).toMatchObject({ keptSize: { width: 512, height: 384 } });
    // The blur's edge in the draft is within 0.2 px of the kept one (tl9-blurscale and tl10-sectionscale).
    for (const id of ['keep-blur', 'crop-post-blur'] as const) {
      const { draftEdgeWidth, keptEdgeWidth } = sceneOf(first.scenes, id).keep!;
      expect(Math.abs(draftEdgeWidth! - keptEdgeWidth!), id).toBeLessThan(0.2);
    }
  }, 240_000);

  it('mutation: a paid comparison that always answers "paid wins" never sees the erased-neighbour reply', async () => {
    mutation.paidAlwaysWins = true;
    const [scene] = (await runSynthEngineEval({ seed: SEED, scenes: only('erase-neighbour') })).scenes;
    console.info(`[synth-engine] paid-always-wins: comparisons ${mutation.comparisons}, ${JSON.stringify(scene!.paid)}`);
    // Finding: the service's alignment check refuses the erasing reply before any paid-against-local comparison, so
    // the mutated comparison never runs and the outcome is unchanged (the bowl stays untouched).
    expect(mutation.comparisons).toBe(0);
    expect(scene!.paid).toMatchObject({ calls: 1, refusals: ['service'], winner: null });
    expect(scene!.protectedMaxChange).toBe(0);
    // On the long shadow the comparison is reached, so the mock is live and its answer shows in the stated reason.
    const [shadow] = (await runSynthEngineEval({ seed: SEED, scenes: only('long-shadow') })).scenes;
    expect(mutation.comparisons).toBeGreaterThan(0);
    expect(shadow!.paid!.reason).toContain('mutated: paid always wins');
  }, 240_000);
});
