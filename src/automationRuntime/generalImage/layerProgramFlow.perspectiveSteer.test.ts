import { describe, expect, it } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { runLayerProgramFlow, steeredPerspectiveScene } from './layerProgramFlow';

const scene: LayerProgramWireScene = {
  native: { width: 32, height: 32 },
  working: { width: 32, height: 32 },
  backdrop: 'plain',
  subject: { x: 4, y: 4, width: 20, height: 20 },
  tilt: null,
  corners: [],
  logoReference: false,
  upscale: false,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [],
  perspective: true,
  perspectiveCompound: { kind: 'tone', position: 'post' },
};
const { perspective: _p, perspectiveCompound: _c, ...flatScene } = scene;

const program = (reframe: LayerProgram['reframe']): LayerProgram => ({
  programId: 'persp-steer', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], intent: [], pre: [], reframe, post: [], attempts: [],
});
const withPerspective = program({ kind: 'perspective' } as unknown as LayerProgram['reframe']);
const withoutReframe = program(null);

/** main's steer block at 52fdacfa86, verbatim, as the reference for every row the change must not move. */
function mainScene(input: LayerProgramWireScene, steerDirection: string, existingProgram: LayerProgram | null): LayerProgramWireScene {
  let out = input;
  if (steerDirection && out.perspective) {
    const { perspective: _perspective, perspectiveCompound: _compound, ...facts } = out;
    const requested = readPerspectiveStraightenRequest(steerDirection);
    const keepsPerspectiveAvailable = requested === null && existingProgram?.reframe?.kind === 'perspective';
    const compound = requested && typeof requested === 'object' ? requested : null;
    out = Object.freeze({ ...facts,
      ...(keepsPerspectiveAvailable || requested === 'crop' || compound ? { perspective: true as const } : {}),
      ...(compound ? { perspectiveCompound: compound } : {}),
    });
  }
  return out;
}

const verdictName = (text: string) => {
  const verdict = readPerspectiveStraightenRequest(text);
  return verdict && typeof verdict === 'object' ? 'compound' : verdict;
};

// [direction, expected reader verdict]
const ROWS: readonly (readonly [string, string | null])[] = [
  ['Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing', 'unsupported-scope'],
  ['Fix the perspective and make the front face perfectly rectangular too', 'unsupported-scope'],
  ['Straighten the verticals, and make the front face rectangular', 'unsupported-scope'],
  ['Straighten the verticals and remove the corner badge', 'unsupported-scope'],
  ['Straighten the verticals and brighten the photo while preserving the label.', 'unsupported-scope'],
  ['Straighten the verticals.', 'crop'],
  ['Fix the perspective.', 'crop'],
  // A face-shape purpose clause reads 'unsupported-scope' since ag-facedeadon ('crop' before).
  ['Correct the perspective so the front face is perfectly rectangular too', 'unsupported-scope'],
  ['Straighten the verticals and brighten the photo.', 'compound'],
  ['Straighten the verticals, then crop to 1200 × 900.', 'compound'],
  ['Straighten the verticals without cropping. Allow transparent padding.', 'full-view'],
  ['Straighten the verticals but do not crop.', 'full-view-choice'],
  ['Slightly brighter.', null],
  // Face-geometry wording reads 'unsupported-scope' since ag-perspreader (null before).
  ['also make the front face perfectly rectangular', 'unsupported-scope'],
  ['make the front face perfectly rectangular too', 'unsupported-scope'],
];

describe('steeredPerspectiveScene', () => {
  it('reads every row as the table says', () => {
    for (const [direction, verdict] of ROWS) expect(verdictName(direction), direction).toBe(verdict);
  });

  it("keeps the perspective reframe (no compound) for 'unsupported-scope' and matches main on every other row", () => {
    let changedRows = 0;
    let unsupportedRows = 0;
    for (const [direction, verdict] of ROWS) {
      for (const existing of [withPerspective, withoutReframe, null]) {
        const next = steeredPerspectiveScene(scene, direction, existing);
        const before = mainScene(scene, direction, existing);
        if (verdict === 'unsupported-scope') {
          unsupportedRows += 1;
          expect(next, direction).toEqual({ ...flatScene, perspective: true });
          expect('perspectiveCompound' in next).toBe(false);
          expect(Object.isFrozen(next)).toBe(true);
        } else {
          expect(JSON.stringify(next), direction).toBe(JSON.stringify(before));
        }
        if (JSON.stringify(next) !== JSON.stringify(before)) changedRows += 1;
      }
    }
    // Rule 12 counter: the new branch moves output only on 'unsupported-scope' rows, and on every one of them
    // where main dropped the reframe (all three existing-program variants: main only kept it for null verdicts).
    expect(unsupportedRows).toBe(24);
    expect(changedRows).toBe(unsupportedRows);
  });

  it('never adds perspective to a scene without it, and leaves a turn with no steer untouched', () => {
    for (const [direction] of ROWS) {
      for (const existing of [withPerspective, withoutReframe, null]) {
        expect(steeredPerspectiveScene(flatScene, direction, existing), direction).toBe(flatScene);
      }
    }
    for (const direction of [undefined, null, '']) expect(steeredPerspectiveScene(scene, direction, withPerspective)).toBe(scene);
  });
});

describe('runLayerProgramFlow steer turn', () => {
  const raster: Raster = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(128) };
  const atlas = {
    workingSize: { width: 32, height: 32 }, nativeSize: { width: 32, height: 32 },
    getMask: () => null, isReliable: () => true, listPicks: () => [],
    getPartMeta: () => null, listPartMeta: () => [],
  } as unknown as PartAtlas;

  const steerScene = async (steerDirection: string) => {
    const seen: LayerProgramWireScene[] = [];
    await runLayerProgramFlow({
      programId: withoutReframe.programId, sourceSha256: withoutReframe.sourceSha256, existingProgram: withoutReframe,
      workingSource: raster, scene, atlas, goal: 'Correct the perspective.', steerDirection,
      pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 1,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: entry => Object.freeze({ kind: 'resolved' as const, id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } }),
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async context => {
        seen.push(context.scene);
        return { kind: 'question', question: 'Which face?', options: [] };
      },
    } as Parameters<typeof runLayerProgramFlow>[0]).catch(() => null);
    expect(seen.length).toBeGreaterThan(0);
    return seen[0]!;
  };

  it("offers the planner the perspective reframe on an 'unsupported-scope' follow-up", async () => {
    const planned = await steerScene('Fix the perspective and make the front face perfectly rectangular too');
    expect(planned.perspective).toBe(true);
    expect(planned.perspectiveCompound).toBeUndefined();
  });

  it('still drops it for a full-view follow-up, as main does', async () => {
    const planned = await steerScene('Straighten the verticals but do not crop.');
    expect(planned.perspective).toBeUndefined();
  });
});
