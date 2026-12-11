import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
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
    ['user mask', { assets: [source, maskAsset()] }],
  ] as const)('%s: planned, with the perspective reframe left off the menu', async (_label, extra) => {
    expect(readPerspectiveStraightenRequest(face)).toBe('unsupported-scope');
    expect(readsPerspectiveFaceGeometry(face)).toBe(true);
    const scenes = await planScenes(face, extra as Partial<GeneralImageTaskInput>);
    console.log(`[perspective-face-area] ${_label} plans=${scenes.length} perspective=${String(scenes[0]?.perspective)}`);
    expect(scenes.length).toBeGreaterThan(0);
    // The runner refuses a perspective reframe under any write fence (layerProgramRunner executeLayerProgram), so the
    // menu must not offer one: the planner would pick it and every draft would be refused.
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });

  it('plans R03 over an area like any face row, since its purpose clause names a face shape (ag-facedeadon)', async () => {
    expect(readsPerspectiveFaceGeometry(r03)).toBe(true);
    const scenes = await planScenes(r03, { areaEdit: true });
    expect(scenes.length).toBeGreaterThan(0);
    for (const scene of scenes) expect(scene).not.toHaveProperty('perspective');
  });

  it('the runner refuses a whole-frame perspective reframe under an area (why the menu stays off)', async () => {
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
    await expect(run).rejects.toBeInstanceOf(SourceUnavailableError);
    await expect(run).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
  });
});
