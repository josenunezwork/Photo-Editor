import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { saveProject } from '@/lib/library/libraryDb';
import { listProjectMethods, saveProjectRecipeMethod } from '@/lib/automation/generalImage/methodLibrary';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createProgramMemoryStore } from '@/lib/automation/generalImage/roleProgramMemory';
import type { GeneralImageCanvasPort, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';

const goal = 'Brighten the product by +0.3 EV';
const size = { width: 64, height: 64 };
const part = { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 2500, top: 2500, right: 7500, bottom: 7500 }, reliable: true } as const;
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: { x: 16, y: 16, width: 32, height: 32 },
  tilt: null, corners: [], logoReference: false, upscale: false, parts: [part],
};
const mask = new Uint8Array(64 * 64);
for (let y = 16; y < 48; y++) mask.fill(255, y * 64 + 16, y * 64 + 48);
const atlas: PartAtlas = {
  nativeSize: size, workingSize: size, listParts: () => ['product', 'backdrop', 'whole-photo'], listPicks: () => [1],
  getMask: ref => {
    if ('pick' in ref) return ref.pick === 1 ? mask : null;
    if (ref.part === 'whole-photo') return new Uint8Array(mask.length).fill(255);
    if (ref.part === 'backdrop') return mask.map(value => 255 - value);
    if (ref.part === 'remembered-part-1' || ref.part === 'person') return new Uint8Array(mask.length);
    return ref.part === 'product' ? mask : null;
  },
  isReliable: () => true,
  getPartMeta: ref => 'pick' in ref || ref.part === 'product' ? { ...part, coverage: 0.25, dominantRgb: [75, 75, 75] } : null,
};
const seededProgram = (whole = false): LayerProgram => ({
  sourceSha256: 'a'.repeat(64), programId: 'previous', steerEpoch: 0,
  pre: [{ id: 'exposure', kind: 'adjust', where: { part: whole ? 'whole-photo' : 'product' }, node: { type: 'exposure', params: { exposure: 0.3 } } }],
  reframe: null, post: [], queries: [], attempts: [],
  intent: [{ id: 'i', layerId: 'exposure', say: 'Private serial from Photo 1: W71-GR.' }],
});
const binding = { documentId: 'doc', revision: 1, generation: 1 };

afterEach(() => vi.unstubAllGlobals());

async function setup({
  wrapped = false, seed = true, whole = false, contextOnly = false,
}: { wrapped?: boolean; seed?: boolean; whole?: boolean; contextOnly?: boolean } = {}) {
  const memory = createProgramMemoryStore();
  const taskGoal = whole ? 'Brighten the photo by +0.3 EV' : goal;
  const seedRecipe = async () => memory.admitKeptProgram({
    goal: taskGoal, scene, program: seededProgram(whole), keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean',
    sharePreviews: whole, replayChecks: ['pre-0:outside-matte-exact', 'pre-0:effect-present'],
  });
  if (seed) expect((await seedRecipe()).status).toBe('admitted');
  const raw = new Uint8Array(64 * 64 * 4).fill(255);
  for (let i = 0; i < mask.length; i++) raw.fill(mask[i] ? 75 : 228, i * 4, i * 4 + 3);
  const asset = { ...encodeGeneralImagePixels(64, 64, raw)!, id: 'source', name: 'Photo', role: 'source' as const };
  const startInput: GeneralImageTaskInput = {
    goal: taskGoal, assets: [asset], binding, sharePreviews: false, requireInitialPlan: true,
    sourceKey: 'source', programMemoryProjectId: 'test-project', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000,
  };
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
    kind: 'layer-program-plan', queries: [], pre: seededProgram(whole).pre, reframe: null,
    post: [], intent: seededProgram(whole).intent, summary: 'Adjust exposure.',
  }));
  const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
    status: 'published', layerId: 'layer', historyEntryId: 'history', form: 'replacement', binding, sourceKey: 'kept',
  }));
  const canvas = { publish, capture: async () => ({ binding: { ...binding, revision: 2 }, asset, sourceKey: 'kept' }) };
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  const create = () => createGeneralImageTaskController(worker, canvas, {
    programMemory: memory,
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene: contextOnly ? { ...scene, backdrop: 'uncertain' } : scene, atlas }),
      groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: part.box }),
      review: async () => ({ state: 'clean', doubts: [] }),
    },
  });
  const controller = wrapped ? createGeneralImageFollowupController(create, canvas) : create();
  onTestFinished(() => controller.dispose());
  return { controller, memory, propose, publish, startInput };
}

it('does not reinforce a Ready replay and demotes it when the draft is discarded', async () => {
  const { controller, memory, startInput, propose } = await setup({ wrapped: true });
  await controller.start(startInput);
  expect(controller.getSnapshot().phase, JSON.stringify({ error: controller.getSnapshot().error, summary: controller.getSnapshot().summary })).toBe('ready');
  expect(propose.mock.calls.length, memory.list({ includeRetired: true })[0]?.lastFailureReason).toBe(0);
  expect.soft(memory.list()[0]?.successCount).toBe(1);
  generalImageFollowups(controller)!.discard();
  expect(memory.list({ includeRetired: true })[0]).toMatchObject({ consecutiveFailures: 1, successCount: 1 });
});

it('demotes the replay when the person steers the saved exposure', async () => {
  const { controller, memory, startInput, propose } = await setup();
  await controller.start(startInput);
  expect(controller.getSnapshot().phase).toBe('ready');
  expect(propose).not.toHaveBeenCalled();
  const layerId = controller.getSnapshot().layerProgram?.pre[0]?.id;
  if (!layerId) throw new Error('Missing replayed exposure');
  expect(await controller.steerLayerProgram?.({ kind: 'adjust-param', layerId, paramName: 'exposure', value: 0.2 })).toBe(true);
  expect(memory.list({ includeRetired: true })[0]?.consecutiveFailures).toBe(1);
  expect(propose).not.toHaveBeenCalled();
});

it.each([false, true])('demotes a recipe when its Keep is undone (preexisting recipe: %s)', async seed => {
  const { controller, memory, startInput, publish } = await setup({ seed });
  await controller.start(startInput);
  expect(controller.getSnapshot().phase, controller.getSnapshot().error ?? undefined).toBe('ready');
  expect((await controller.keep()).status).toBe('published');
  const kept = memory.list()[0]!;
  expect(kept.consecutiveFailures).toBe(0);
  const onUndo = publish.mock.calls[0]?.[0].onUndo;
  expect(onUndo).toBeDefined();
  onUndo?.();
  onUndo?.();
  expect(memory.get(kept.entryId)?.consecutiveFailures).toBe(1);
});

it('plans a Try Again after a rejected replay and demotes the old recipe', async () => {
  const { controller, memory, startInput, propose } = await setup({ wrapped: true });
  await controller.start(startInput);
  expect(propose.mock.calls.length, memory.list({ includeRetired: true })[0]?.lastFailureReason).toBe(0);
  await generalImageFollowups(controller)!.send('try again');
  expect(propose.mock.calls.some(([request]) => request.layerProgram?.mode === 'plan')).toBe(true);
  expect(memory.list({ includeRetired: true })[0]?.consecutiveFailures).toBe(1);
});

it('sends Let It See through a fresh plan with current consent', async () => {
  const { controller, startInput, propose } = await setup();
  await controller.start({ ...startInput, sharePreviews: true });
  expect(propose.mock.calls.some(([request]) => request.layerProgram?.mode === 'plan')).toBe(true);
});

it('plans a negating continuation using the new direction instead of applying the prior exposure again', async () => {
  const { controller, startInput, propose } = await setup();
  await controller.start(startInput);
  expect((await controller.keep()).status).toBe('published');
  expect(propose).not.toHaveBeenCalled();
  const direction = 'Actually darken the product by -0.3 EV, do not brighten';
  await controller.continueAssignment(direction);
  expect(propose.mock.calls.find(([request]) => request.layerProgram?.mode === 'plan')?.[0].userDirections).toContain(direction);
});

it('keeps prior vision text out of a no-preview plan even when a saved recipe is offered as context', async () => {
  const { controller, startInput, propose } = await setup({ contextOnly: true });
  await controller.start(startInput);
  const request = propose.mock.calls.find(([request]) => request.layerProgram?.mode === 'plan')?.[0];
  expect(request?.layerProgram?.startingProgramInfo).toBeDefined();
  expect(JSON.stringify(request)).not.toContain('W71-GR');
});

it('keeps a sample-proven catalogue Look on the ordinary open-program path', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'test-project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  const { context, proof } = await sampleTestProof(await sampleTestVersion(128), 3, undefined, 4);
  const initial = await listProjectMethods('test-project');
  if (initial.status !== 'ready') throw new Error('Missing project methods');
  expect(await saveProjectRecipeMethod('test-project', initial.fence, context, proof, () => true)).toEqual({ status: 'saved' });
  const saved = await listProjectMethods('test-project');
  if (saved.status !== 'ready') throw new Error('Missing saved Look');
  expect(saved.evidence[0]?.summary.sampleProof).toEqual(proof);
  const { controller, startInput, propose } = await setup({ seed: false });
  await controller.start({ ...startInput, goal: context.version.definition.name, selectedMethods: saved.methods, selectedMethodEvidence: saved.selectedEvidence });
  expect(propose).not.toHaveBeenCalled();
});

it('does not qualify whole-photo exposure for checked recipe routing after one Keep', async () => {
  const { memory } = await setup({ whole: true });
  expect(memory.list()[0]?.replayChecks).toBeUndefined();
});
