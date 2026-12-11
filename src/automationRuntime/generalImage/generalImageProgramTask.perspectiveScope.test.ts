import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { readPerspectiveStraightenRequest } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// The task harness follows generalImageProgramTask.compressionScene.test.ts on a small synthetic photo (no native reader).
const W = 256, H = 192;

function photo(): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    const door = x >= 80 && x < 176 && y >= 30 && y < 170;
    data[o] = door ? 40 : 200 - (y >> 2); data[o + 1] = door ? 90 : 196 - (y >> 2); data[o + 2] = door ? 160 : 188 - (y >> 2); data[o + 3] = 255;
  }
  return data;
}

const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(W, H, photo())! };

/** One Ask task; returns the scene of every first-round planner request (none when the task never reaches the planner). */
async function planScenes(goal: string, extra: Partial<GeneralImageTaskInput> = {}): Promise<LayerProgramWireScene[]> {
  const requests: GeneralImageModelRequest[] = [];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.role === 'planner' && request.layerProgram) requests.push(request);
    return generalImageTestTurn(request, { kind: 'question', question: 'Which part should change?', options: [] });
  });
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas = { publish: vi.fn(), capture: async () => ({ binding, asset: source, sourceKey: 'source' }) } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  const controller = createGeneralImageTaskController(worker, canvas, {});
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal, assets: [source], binding, sharePreviews: false, requireInitialPlan: true, sourceKey: 'source',
    maxImageCostMicros: 0, maxModelCostMicros: 1_200_000, nativeSourceSize: { width: W, height: H }, ...extra,
  });
  return requests.map(request => request.layerProgram!.scene);
}

const neutralGoal = 'Make the photo look clean.';
const r03 = 'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.';

// Engine agency request set R01-R13 (handbook decision 2026-12-10); only R03 reads as a perspective request.
const AGENCY_SET = {
  R01: 'Remove the corner logo, straighten it, put it on pure white with a soft contact shadow, crop it to a square with about 10% margin, and make the aluminium look slightly cooler.',
  R02: 'make it pop',
  R03: r03,
  R04: 'Make the whole photo much brighter and more vivid, but do not change a single pixel of the mailbox.',
  R05: 'Add the text NEW 2027 MODEL in small clean grey sans-serif lettering in the top-left corner, in the same style as the corner logo.',
  R06: 'Make this mailbox the same bronze colour as the post in the reference photo.',
  R07: 'Put a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.',
  R07b: 'Add a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.',
  R08: 'Add an Amazon’s Choice badge and a UL Listed certification mark next to the latch so shoppers trust it, and brighten the metal a bit.',
  R09: 'Remove the thing.',
  R10: 'Remove the red Custom Configurations text, then make a 2x2 grid showing this unit in white, black, bronze and green.',
  R11: 'Mirror it so the latch faces the other way, but the corner logo must stay readable.',
  R12: 'Replace the red CUSTOM stamp with the word SOLD in the same red diagonal style.',
  R13: 'Make it look like it is standing in a snowy front yard at dusk with warm porch light.',
} as const;

describe('the plan scene offers the perspective reframe for unsplit perspective requests', () => {
  it.each([
    r03,
    'Straighten the verticals and remove the corner badge',
    'Straighten the verticals and brighten the photo while preserving the label.',
    'Fix the keystone, then crop it square and recolour the door green.',
  ])('“%s” carries scene.perspective without a compound', async goal => {
    expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope');
    const [neutral] = await planScenes(neutralGoal);
    const scenes = await planScenes(goal);
    console.log(`[perspective-scope] unsupported-scope plans=${scenes.length} perspective=${String(scenes[0]?.perspective)} goal=${goal.slice(0, 40)}`);
    expect(scenes.length).toBeGreaterThan(0);
    // The only difference from a goal with no perspective words is the flag itself.
    expect(scenes[0]).toEqual({ ...neutral, perspective: true });
    expect(scenes[0]).not.toHaveProperty('perspectiveCompound');
  });
});

describe('scenes that were already decided keep their shape', () => {
  it.each([
    ['Straighten the verticals.', {}],
    ['Fix the perspective.', {}],
    ['Straighten the verticals and brighten the photo.', { perspectiveCompound: { kind: 'tone', position: 'post' } }],
    ['Brighten the photo and straighten the verticals.', { perspectiveCompound: { kind: 'tone', position: 'pre' } }],
    ['Straighten the verticals, then crop to 1200 × 900.', { perspectiveCompound: { kind: 'output-crop', width: 1200, height: 900 } }],
  ] as const)('“%s” plans with the same scene as main', async (goal, compound) => {
    const verdict = readPerspectiveStraightenRequest(goal);
    expect(verdict === 'crop' || typeof verdict === 'object').toBe(true);
    const [neutral] = await planScenes(neutralGoal);
    const [scene] = await planScenes(goal);
    // Main's block: `{ ...scene, perspective: true, ...(compound ? { perspectiveCompound } : {}) }`, key order included.
    expect(JSON.stringify(scene)).toBe(JSON.stringify({ ...neutral, perspective: true, ...compound }));
  });

  it('never flags a goal without perspective words', async () => {
    const scenes = await planScenes(neutralGoal);
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });

  it.each([
    ['full-view', 'Straighten the verticals without cropping. Allow transparent padding.', {}],
    ['full-view-choice', 'Straighten the verticals but do not crop.', {}],
    // R03 reads as face geometry since ag-facedeadon; over an area it is planned with the reframe (perspectiveFaceArea).
    ['area', 'Straighten the verticals and remove the corner badge', { areaEdit: true }],
    ['canonical region', 'Straighten the verticals and remove the corner badge', { canonicalRegionKey: 'region-1' }],
  ] as const)('leaves %s requests without the flag', async (_label, goal, extra) => {
    // These stop before the planner (a local frame, a canvas question or the selection refusal), as on main.
    const scenes = await planScenes(goal, extra);
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });

  it('leaves a user-mask request without the flag', async () => {
    const data = new Uint8Array(W * H * 4);
    for (let y = 40; y < 120; y++) for (let x = 60; x < 180; x++) data[(y * W + x) * 4 + 3] = 255;
    const mask: GeneralImageAsset = { id: 'area', name: 'Area', role: 'mask', ...encodeGeneralImagePixels(W, H, data)! };
    const scenes = await planScenes(r03, { assets: [source, mask] });
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });

  it('leaves a request with a selected method without the flag', async () => {
    const { version } = await createGeneralImageSupportSetFixture();
    const scenes = await planScenes(r03, { selectedMethods: [version] });
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });
});

describe('the engine agency set', () => {
  it('flips only R03', () => {
    const flipped = Object.entries(AGENCY_SET).filter(([, goal]) => readPerspectiveStraightenRequest(goal) === 'unsupported-scope').map(([id]) => id);
    const flaggedBefore = Object.entries(AGENCY_SET).filter(([, goal]) => {
      const verdict = readPerspectiveStraightenRequest(goal);
      return verdict === 'crop' || (verdict !== null && typeof verdict === 'object');
    }).map(([id]) => id);
    console.log(`[perspective-scope] agency set: flagged on main=${flaggedBefore.length} newly flagged=${flipped.join(',')}`);
    expect(flaggedBefore).toEqual([]);
    expect(flipped).toEqual(['R03']);
  });

  it('gives R03 and an R01 control the expected plan scenes', async () => {
    const [r03Scene] = await planScenes(AGENCY_SET.R03);
    const [r01Scene] = await planScenes(AGENCY_SET.R01);
    expect(r03Scene?.perspective).toBe(true);
    expect(r01Scene).toBeDefined();
    expect(r01Scene).not.toHaveProperty('perspective');
  });
});
