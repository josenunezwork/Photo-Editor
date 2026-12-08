import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSynthEngineEval } from './synthEngineEval';
import { buildSynthScene, synthMissedDropMasks, SYNTH_SCENE_HEIGHT, SYNTH_SCENE_WIDTH } from './synthEngineScenes';

/** Counts the flow's calls for the protected frame: proof that the scene reaches the wired read (or does not). */
const mutation = vi.hoisted(() => ({ protectionCalls: 0 }));

vi.mock('@/lib/automation/generalImage/sources/missedSiblingProtection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/sources/missedSiblingProtection')>();
  return {
    ...actual,
    missedSiblingProtectedFrame: (...args: Parameters<typeof actual.missedSiblingProtectedFrame>) => {
      mutation.protectionCalls += 1;
      return actual.missedSiblingProtectedFrame(...args);
    },
  };
});

afterEach(() => { mutation.protectionCalls = 0; });

const SEED = 1010;
type Box = readonly [number, number, number, number];
/** Whether a 0..10000 box holds any set pixel of a source-grid mask. */
function boxHits(box: Box, mask: Uint8Array): boolean {
  const x0 = Math.floor(box[0] * SYNTH_SCENE_WIDTH / 10_000), x1 = Math.ceil(box[2] * SYNTH_SCENE_WIDTH / 10_000);
  const y0 = Math.floor(box[1] * SYNTH_SCENE_HEIGHT / 10_000), y1 = Math.ceil(box[3] * SYNTH_SCENE_HEIGHT / 10_000);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (mask[y * SYNTH_SCENE_WIDTH + x]) return true;
  return false;
}
const run = async (scene = buildSynthScene('missed-siblings', SEED)) =>
  (await runSynthEngineEval({ seed: SEED, scenes: [scene] })).scenes[0]!;

describe('synthetic suite: leftover instances reach the review', () => {
  it('points the review at drops the segmenter left out, and at nothing on the kept tag', async () => {
    const scene = buildSynthScene('missed-siblings', SEED);
    const card = await run(scene);
    const missed = synthMissedDropMasks(SEED);
    // The draft really does leave them: the error sits between a full clean-up and the untouched source.
    expect(card.truthError!).toBeGreaterThan(3);
    expect(card.truthError!).toBeLessThan(card.sourceTruthError);
    expect(mutation.protectionCalls).toBeGreaterThan(0);
    expect(card.missedSiblingBoxes.length).toBeGreaterThan(0);
    for (const box of card.missedSiblingBoxes) {
      expect(missed.some(mask => boxHits(box, mask))).toBe(true);
      expect(boxHits(box, scene.protectedMask)).toBe(false);
    }
    expect(card.dossierReviews).toBe(1);
  }, 60_000);

  it('gives the review no such box when the segmenter found every drop', async () => {
    const scene = buildSynthScene('missed-siblings', SEED);
    const all = new Uint8Array(scene.editZone.length);
    const { rgba } = scene.source, truth = scene.truth.rgba;
    // Every pixel the source paints over the truth is a drop.
    for (let i = 0; i < all.length; i += 1) if (rgba[i * 4] !== truth[i * 4] || rgba[i * 4 + 1] !== truth[i * 4 + 1]) all[i] = 255;
    const card = await run({ ...scene, truthMasks: { ...scene.truthMasks, 'paint drops': all } });
    expect(card.missedSiblingBoxes).toEqual([]);
    expect(card.truthError!).toBeLessThan(3);
  }, 60_000);

  it('leaves a single-object removal review without the read', async () => {
    const card = await run(buildSynthScene('removal', SEED));
    expect(card.missedSiblingBoxes).toEqual([]);
    expect(mutation.protectionCalls).toBe(0);
  }, 60_000);
});
