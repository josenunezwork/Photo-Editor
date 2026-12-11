import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { generalImageLayerProgramSchema, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest, readsPerspectiveFaceGeometry } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// Harness as in generalImageProgramTask.perspectiveScope.test.ts: a small synthetic photo with a door.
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

async function planScenes(goal: string, extra: Partial<GeneralImageTaskInput> = {}): Promise<LayerProgramWireScene[]> {
  return (await planRequests(goal, extra)).map(request => request.layerProgram!.scene);
}

async function planRequests(goal: string, extra: Partial<GeneralImageTaskInput> = {}): Promise<GeneralImageModelRequest[]> {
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
  return requests;
}

const maskAsset = (): GeneralImageAsset => {
  const data = new Uint8Array(W * H * 4);
  for (let y = 30; y < 170; y++) for (let x = 80; x < 176; x++) data[(y * W + x) * 4 + 3] = 255;
  return { id: 'area', name: 'Area', role: 'mask', ...encodeGeneralImagePixels(W, H, data)! };
};
const face = 'make the front face perfectly rectangular';
const r03 = 'Correct the perspective so the front face is dead-on and perfectly rectangular, like a flat orthographic product drawing.';

describe('a face-geometry request over a marked area reaches the planner', () => {
  it.each([
    ['area', { areaEdit: true }],
    ['canonical region', { canonicalRegionKey: 'region-1' }],
  ] as const)('%s: planned, with the perspective reframe on the menu', async (_label, extra) => {
    expect(readPerspectiveStraightenRequest(face)).toBe('unsupported-scope');
    expect(readsPerspectiveFaceGeometry(face)).toBe(true);
    const requests = await planRequests(face, extra as Partial<GeneralImageTaskInput>);
    const scenes = requests.map(request => request.layerProgram!.scene);
    console.log(`[perspective-face-area] ${_label} plans=${scenes.length} perspective=${String(scenes[0]?.perspective)}`);
    expect(scenes).toHaveLength(1);
    // The runner runs a reframe-only perspective program under a write fence, so the menu offers it.
    expect(scenes[0]!.perspective).toBe(true);
    expect(scenes[0]).not.toHaveProperty('perspectiveCompound');
    // The contract really offers it: the planner schema carries the perspective reframe.
    expect(JSON.stringify(generalImageLayerProgramSchema(requests[0]!.layerProgram!, false))).toContain('"enum":["perspective"]');
  });

  it('user mask: the scene never claims a perspective reframe the contract would hide (scene stays as on main)', async () => {
    // The contract hides and refuses the perspective reframe whenever scene.hasUserMask is set
    // (layerProgramContract.test.ts pins it), so a user-mask face row keeps today's scene.
    const requests = await planRequests(face, { assets: [source, maskAsset()] });
    const scenes = requests.map(request => request.layerProgram!.scene);
    console.log(`[perspective-face-area] user mask plans=${scenes.length} perspective=${String(scenes[0]?.perspective)}`);
    expect(scenes.length).toBeGreaterThan(0);
    for (const [index, scene] of scenes.entries()) {
      expect(scene.hasUserMask).toBe(true);
      expect(scene).not.toHaveProperty('perspective');
      expect(JSON.stringify(generalImageLayerProgramSchema(requests[index]!.layerProgram!, false))).not.toContain('"enum":["perspective"]');
    }
  });

  it('the R03 goal reworded as a face row reaches the planner with the reframe offered', async () => {
    const scenes = await planScenes('Make the front face perfectly rectangular', { areaEdit: true });
    expect(scenes.map(scene => scene.perspective)).toEqual([true]);
  });

  it('keeps a non-face unsupported-scope row over an area off the perspective menu', async () => {
    const goal = 'Straighten the perspective and remove the price tag';
    expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope');
    expect(readsPerspectiveFaceGeometry(goal)).toBe(false);
    // Unchanged: local geometry refuses it before the planner, so no scene is built.
    expect(await planScenes(goal, { assets: [source, maskAsset()] })).toEqual([]);
    // A non-perspective row over the same mask reaches the planner without the reframe on the menu.
    const plain = 'Remove the price tag';
    expect(readPerspectiveStraightenRequest(plain)).toBeNull();
    const scenes = await planScenes(plain, { assets: [source, maskAsset()] });
    console.log(`[perspective-face-area] non-perspective mask plans=${scenes.length}`);
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });

  it('keeps an unscoped face row on today\'s menu (planner-bound, perspective offered as before)', async () => {
    const scenes = await planScenes(face);
    console.log(`[perspective-face-area] unscoped face plans=${scenes.length}`);
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) expect(scene.perspective).toBe(true);
  });

  it('plans R03 over an area like any face row, with the reframe offered (ag-facedeadon)', async () => {
    expect(readsPerspectiveFaceGeometry(r03)).toBe(true);
    const scenes = await planScenes(r03, { areaEdit: true });
    expect(scenes.map(scene => scene.perspective)).toEqual([true]);
  });

  it('the runner runs a whole-frame reframe-only perspective program under an area (why the menu offers it)', async () => {
    const data = photo();
    const program: LayerProgram = Object.freeze({
      programId: 'p', sourceSha256: '0'.repeat(64), steerEpoch: 0, intent: [], queries: [], pre: [],
      reframe: { kind: 'perspective', width: 0, height: 0 }, post: [], attempts: [],
    }) as unknown as LayerProgram;
    const alpha = new Uint8Array(W * H).fill(255);
    const run = executeLayerProgram({
      program, workingSource: { width: W, height: H, data }, target: 'preview', cache: createLayerRenderCache(),
      atlas: { workingSize: { width: W, height: H }, nativeSize: { width: W, height: H }, getMask: () => null, isReliable: () => false, listPicks: () => [], listParts: () => [] },
      resolveMatte: () => { throw new Error('unused'); }, runSource: () => { throw new Error('unused'); },
      writePermissionMask: { alpha, size: { width: W, height: H } }, signal: new AbortController().signal,
    });
    // Was: rejects with PERSPECTIVE_STRAIGHTEN_COPY.scope. Now the scope check passes; a flat synthetic door may still
    // meet the reframe's own line-search refusal, which is not the scope refusal.
    const outcome = await run.then(() => 'ran', (error: unknown) => error);
    if (outcome !== 'ran') {
      expect(outcome).toBeInstanceOf(SourceUnavailableError);
      expect((outcome as Error).message).not.toBe(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    }
    // One post layer under the same area keeps the scope refusal.
    const withLayer = executeLayerProgram({
      program: { ...program, post: [{ id: 'tone', kind: 'adjust', where: { part: 'whole-photo' },
        node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } }] } as unknown as LayerProgram,
      workingSource: { width: W, height: H, data }, target: 'preview', cache: createLayerRenderCache(),
      atlas: { workingSize: { width: W, height: H }, nativeSize: { width: W, height: H }, getMask: () => null, isReliable: () => false, listPicks: () => [], listParts: () => [] },
      resolveMatte: () => { throw new Error('unused'); }, runSource: () => { throw new Error('unused'); },
      writePermissionMask: { alpha, size: { width: W, height: H } }, signal: new AbortController().signal,
    });
    await expect(withLayer).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
  });
});
