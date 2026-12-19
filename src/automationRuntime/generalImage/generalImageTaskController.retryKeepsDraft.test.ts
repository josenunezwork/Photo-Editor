import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { useEditorStore } from '@/state/editorStore';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

// Live run (photo 03): the first run removed the corner logo and one caption line and stopped there; "Try: Remove the
// text…" then ended with nothing of its own, and the person was left with the original photo and every step "Not
// checked". A try that ends with no draft keeps the best draft the task already made, with that draft's own steps.
it('a try that ends with no draft keeps the earlier draft and its steps', async () => {
  const size = { width: 64, height: 64 };
  const data = new Uint8Array(size.width * size.height * 4);
  const protectedMask = new Uint8Array(size.width * size.height);
  for (let i = 0; i < protectedMask.length; i++) {
    data.set([80 + i % 31, 90, 100, 255], i * 4);
    protectedMask[i] = i % size.width < 32 ? 255 : 0;
  }
  const full = new Uint8Array(protectedMask.length).fill(255);
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [
      { pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
      { pick: 2, id: 'protected', kind: 'product-subpart', label: 'Protected panel', reliable: true, box: { left: 0, top: 0, right: 5000, bottom: 10000 } },
    ] };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listPicks: () => [1, 2], listParts: () => ['photo', 'protected'],
    getMask: ref => ('pick' in ref ? ref.pick === 1 : ref.part === 'photo') ? full : protectedMask };
  const lighten = { id: 'lighten', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.5 } } } as const;
  // Written only where it is also protected: an empty edit area, so this step never renders.
  const panel = { id: 'panel', kind: 'adjust', where: { pick: 2 }, protect: { pick: 2 },
    node: { type: 'exposure', params: { exposure: -0.5 } } } as const;
  let plans = 0, diffs = 0;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'plan') {
      plans++;
      return generalImageTestTurn(request, plans === 1 ? {
        kind: 'layer-program-plan', queries: [], pre: [lighten, panel], reframe: null, post: [],
        intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo.' },
          { id: 'panel-intent', layerId: 'panel', say: 'Darken the left panel.' }],
        summary: 'Lighten the photo and darken the left panel.',
      } : {
        kind: 'layer-program-plan', queries: [], pre: [panel], reframe: null, post: [],
        intent: [{ id: 'panel-intent', layerId: 'panel', say: 'Darken the left panel.' }],
        summary: 'Darken the left panel.',
      });
    }
    // The follow-up's own planner turn (a diff of the current program) ends with nothing to show.
    if (request.layerProgram?.mode === 'diff') diffs++;
    return generalImageTestTurn(request, {
      kind: 'layer-program-cannot-meet', layerId: 'panel', reason: COPY.emptyEditArea,
      deliverBestDraft: diffs === 0, summary: COPY.emptyEditArea,
    });
  });
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const { port } = createLargeDocumentHost(size.width, size.height, data);
  const capture = (await port.capture(new AbortController().signal))!;
  const controller = createGeneralImageTaskController(worker, port, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
  await controller.start({ goal: 'Lighten the photo and darken the left panel.', requireInitialPlan: true,
    assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
    sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 800_000 });
  const first = controller.getSnapshot();
  const describe = (view: typeof first) => JSON.stringify({ phase: view.phase, summary: view.summary, selected: view.selectedCandidateId,
    candidates: view.candidates.map(candidate => candidate.id), requirements: view.requirements.map(item => `${item.id}:${item.status}`),
    intent: view.layerProgram?.intent.map(item => item.layerId) });
  console.info('[retryKeepsDraft] first', describe(first));
  expect(['ready', 'partial']).toContain(first.phase);
  expect(first.selectedCandidateId).not.toBeNull();
  const earlier = first.selectedCandidateId!;

  // "Try: Darken the left panel" sends that step's words; this run ends with nothing of its own.
  expect(controller.steer('Darken the left panel.')).toBe('started');
  await vi.waitFor(() => expect(controller.getSnapshot().phase).not.toMatch(/planning|experimenting|reviewing/), { timeout: 20_000 });
  await vi.waitFor(() => expect(diffs).toBeGreaterThan(0));
  await vi.waitFor(() => expect(controller.getSnapshot().summary.startsWith(COPY.retryKeptEarlierDraft(''))).toBe(true), { timeout: 20_000 });
  const after = controller.getSnapshot();
  console.info('[retryKeepsDraft] after', describe(after));
  // The draft the person was on comes back as it was delivered, and the failed request stays open.
  expect(after.phase).toBe(first.phase);
  expect(after.selectedCandidateId).toBe(earlier);
  expect(after.unmet).toContain(COPY.retryUnmetRequest('Darken the left panel.'));
  // The earlier draft's own program and steps are back: both of its layers, not the failed try's one.
  expect(after.layerProgram?.intent.map(item => item.layerId)).toEqual(['lighten', 'panel']);
  expect(after.requirements.map(item => item.id)).toEqual(first.requirements.map(item => item.id));
}, 60_000);

// Review 2 (finding 2): the note went only with the first draft in review order. When that draft failed delivery and
// an older one was delivered instead, the summary fell back to the partial-draft note, and the old draft read as this
// request's result. The note now goes with whichever draft is delivered, and `unmet` names the request that failed.
// The first draft is a partial one (its review found a fault), so the draft the person was on cannot simply come back
// as accepted (`restoreFollowupBase`), and the best-draft path decides.
it('the kept-draft note goes with the draft actually delivered, and unmet names the failed request', async () => {
  const size = { width: 64, height: 64 };
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < size.width * size.height; i++) data.set([80 + i % 31, 90, 100, 255], i * 4);
  const full = new Uint8Array(size.width * size.height).fill(255);
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [{ pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listPicks: () => [1], listParts: () => ['photo'], getMask: () => full };
  let diffs = 0;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'review') {
      return generalImageTestTurn(request, { kind: 'layer-program-review', summary: diffs ? 'Done.' : 'Too dark at the top.',
        findings: diffs ? [] : [{ layerId: 'lighten', primitive: 'surface', about: 'what', result: 'fail', box: null,
          preExisting: false, matchesControl: false, note: 'The top is still too dark.' }] });
    }
    if (request.layerProgram?.mode === 'repair') {
      return generalImageTestTurn(request, {
        kind: 'layer-program-cannot-meet', layerId: 'lighten', reason: 'Nothing else to try.', deliverBestDraft: true, summary: 'Nothing else to try.',
      });
    }
    if (request.layerProgram?.mode === 'plan') {
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [], reframe: null, post: [],
        pre: [{ id: 'lighten', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.5 } } }],
        intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo.' }],
        summary: 'Lighten the photo.',
      });
    }
    if (request.layerProgram?.mode === 'diff' && ++diffs === 1) {
      return generalImageTestTurn(request, {
        kind: 'layer-program-diff', queries: [], removeLayerIds: [], reframe: null, keepReframe: true, upsertPost: [],
        upsertPre: [{ id: 'warm', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: -0.3 } } }],
        intent: [...request.layerProgram.currentProgram?.intent ?? [], { id: 'warm-intent', layerId: 'warm', say: 'Tone it down.' }],
        summary: 'Tone it down.',
      });
    }
    return generalImageTestTurn(request, {
      kind: 'layer-program-cannot-meet', layerId: 'lighten', reason: COPY.emptyEditArea, deliverBestDraft: false, summary: COPY.emptyEditArea,
    });
  });
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const { port } = createLargeDocumentHost(size.width, size.height, data);
  const capture = (await port.capture(new AbortController().signal))!;
  // The delivery gate passes only the first draft: the second run's draft is newer (first in order) but never delivers.
  let firstDraft: string | null = null;
  const controller = createGeneralImageTaskController(worker, port, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    deliveryPolicy: { gate: candidate => {
      firstDraft ??= candidate.id;
      return candidate.id === firstDraft ? { pass: true, failures: [], measured: [] } : { pass: false, failures: ['drift'], measured: ['drift'] };
    } },
  });
  onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
  await controller.start({ goal: 'Lighten the photo.', requireInitialPlan: true,
    assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 800_000 });
  const describe = (view: ReturnType<typeof controller.getSnapshot>) => JSON.stringify({ phase: view.phase, summary: view.summary,
    selected: view.selectedCandidateId, candidates: view.candidates.map(candidate => candidate.id), unmet: view.unmet });
  console.info('[retryKeepsDraft:gate] first', describe(controller.getSnapshot()));
  const settle = async () => {
    await vi.waitFor(() => expect(controller.getSnapshot().phase).not.toMatch(/planning|experimenting|reviewing/), { timeout: 20_000 });
  };
  expect(controller.steer('Tone it down.')).toBe('started');
  await vi.waitFor(() => expect(diffs).toBe(1));
  await settle();
  const second = controller.getSnapshot();
  console.info('[retryKeepsDraft:gate] second', describe(second));
  expect(second.candidates.length).toBeGreaterThanOrEqual(2);

  expect(controller.steer('Remove the sticker on the left.')).toBe('started');
  await vi.waitFor(() => expect(diffs).toBe(2));
  await settle();
  await vi.waitFor(() => expect(['partial', 'unsupported', 'failed']).toContain(controller.getSnapshot().phase), { timeout: 20_000 });
  const after = controller.getSnapshot();
  console.info('[retryKeepsDraft:gate] after', describe(after));
  expect(after.phase).toBe('partial');
  expect(after.selectedCandidateId).toBe(firstDraft);
  expect(after.summary.startsWith(COPY.retryKeptEarlierDraft(''))).toBe(true);
  expect(after.unmet).toContain(COPY.retryUnmetRequest('Remove the sticker on the left.'));
}, 60_000);
