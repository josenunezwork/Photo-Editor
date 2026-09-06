import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativeCandidateKeepInputV1, CreativeCandidateKeepPortsV1 } from '@/lib/automation/agent/creative/creativeCandidateKeepExecution';
import type { CreativeIntentV1, CreativePreparedCandidateV1, CreativeProvisionalInstrumentV1, CreativeRefusalCodeV1, CreativeRetainedDirectionV1, CreativeSessionCoordinatorPortsV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { DisplayedTransientFrameV1 } from './agentDisplayedTransientFrameInspection';
import { createCreativeCanvasSessionV1, type CreativeCanvasSessionDependenciesV1, type CreativeLiveCanvasEnvironmentV1 } from './creativeSessionCanvasHost';

type DigestGate = { matches: (text: string) => boolean; used: boolean; entered: () => void; wait: Promise<void> };
const observed = vi.hoisted(() => ({
  gates: [] as DigestGate[],
  prepared: [] as { intent: CreativeIntentV1; result: CreativePreparedCandidateV1 | CreativeRefusalCodeV1 }[],
  keeps: [] as { input: CreativeCandidateKeepInputV1; parent: CreativeProvisionalInstrumentV1 | null; admitted: boolean }[],
}));

vi.mock('@/lib/automation/core', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/core')>();
  return { ...actual, sha256Text: async (text: string) => {
    const gate = observed.gates.find(candidate => !candidate.used && candidate.matches(text));
    if (gate) { gate.used = true; gate.entered(); await gate.wait; }
    return actual.sha256Text(text);
  } };
});
vi.mock('@/automationRuntime/creativeSessionCoordinator', async importOriginal => {
  const actual = await importOriginal<typeof import('@/automationRuntime/creativeSessionCoordinator')>();
  return { ...actual, createCreativeSessionCoordinatorV1: (ports: CreativeSessionCoordinatorPortsV1) => actual.createCreativeSessionCoordinatorV1({ ...ports,
    prepare: async (...args: Parameters<CreativeSessionCoordinatorPortsV1['prepare']>) => {
      const result = await ports.prepare(...args); observed.prepared.push({ intent: args[2], result }); return result;
    },
  }) };
});
// Observe the exact execution envelope; this race test grants no native mutation.
vi.mock('@/lib/automation/agent/creative/creativeCandidateKeepExecution', () => ({
  executeCreativeCandidateKeepV1: async (input: CreativeCandidateKeepInputV1, ports: CreativeCandidateKeepPortsV1) => {
    const parent = input.kind === 'provisional-instrument-correction'
      ? ports.regional?.provisionalParents?.resolveProvisionalInstrumentParent(input.provisionalParent) ?? null : null;
    observed.keeps.push({ input, parent, admitted: ports.admissionIsCurrent() });
    return { code: 'refused', reason: 'atomic-commit-unavailable' };
  },
}));

function holdDigest(matches: DigestGate['matches']) {
  let entered!: () => void; let release!: () => void;
  const reached = new Promise<void>(resolve => { entered = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  observed.gates.push({ matches, entered, wait, used: false });
  return { reached, release };
}
const disposals: (() => void)[] = [];
beforeEach(() => { observed.gates.length = 0; observed.prepared.length = 0; observed.keeps.length = 0; useEditorStore.getState().setDocument(null); });
afterEach(() => { disposals.splice(0).forEach(dispose => dispose()); });

/** Actual factory/coordinator/builders/proof registries, with renderer IO kept deterministic. */
async function harness() {
  const document = createDocument({ id: 'race-photo', name: 'Race photo', width: 4, height: 4,
    layers: [createRasterLayer({ id: 'source-layer', name: 'Source', width: 4, height: 4 })], activeLayerId: 'source-layer' });
  useEditorStore.getState().setDocument(document);
  const history = useEditorStore.getState().history;
  const resourceIds = new Set<string>(); const shown: Document[] = [];
  let current = true; let live: DisplayedTransientFrameV1 | null = null; let sequence = 0;
  let onCleared: (() => void) | undefined; let invalidate: (() => void) | undefined;
  const snapshot = (): RawTextureSnapshot => ({ version: 1, role: 'resource-color', width: 4, height: 4,
    origin: 'webgl-lower-left', storage: 'rgba16f-float32', data: Float32Array.from({ length: 64 }, (_, index) => index % 4 === 3 ? 1 : .25) });
  const renderer = {
    resources: { getTexture: () => ({}) }, deepColorReadbackSupported: () => true,
    captureCreativeNativeSnapshot: snapshot, captureLayerResourceWitness: () => ({}), layerResourceWitnessMatches: () => current,
    captureDocumentResourceWitness: () => ({}), documentResourceWitnessMatches: () => current,
    layerResourceAbsent: (id: string) => !resourceIds.has(id), invalidate: () => undefined,
  } as unknown as Compositor;
  const environment: CreativeLiveCanvasEnvironmentV1 = { document, history, renderer, bridge: {} as LayerResourceBridge, documentEpoch: 1, contextGeneration: 1 };
  const ports: CreativeCanvasSessionDependenciesV1 = {
    readEnvironment: () => environment,
    sourceResourceEnvironmentIsCurrent: () => current,
    subscribeRuntimeInvalidation: listener => { invalidate = listener; return () => { invalidate = undefined; }; },
    previewTransientDocument: request => {
      if (request.kind === 'show') {
        shown.push(request.previewDocument); const leaseToken = 'lease-' + (++sequence);
        live = { ownerToken: request.ownerToken, leaseToken, lease: {}, frameSequence: sequence,
          documentId: document.id, sourceRevision: document.revision, transientRenderRevision: -sequence };
        onCleared = () => request.onCleared?.('owner-cleared');
        return { code: 'shown', leaseToken };
      }
      resourceIds.clear(); live = null; onCleared?.(); return { code: 'cleared' };
    },
    previewTransientResources: request => {
      if ('kind' in request) { resourceIds.clear(); return { code: 'released' }; }
      request.resources.forEach(resource => { resourceIds.add(resource.layerId); });
      return { code: 'installed', installedLayerIds: [...resourceIds] };
    },
    awaitDisplayedTransientFrame: async () => live,
    liveFrame: () => live,
    requestRegion: async () => [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 4 }, { x: 0, y: 4 }],
    previewRegion: () => undefined, markDirty: () => undefined,
  };
  const controller = await createCreativeCanvasSessionV1(ports, { expectedDocument: document, initialText: 'Make this feel like a summer evening' });
  expect(controller).not.toBeNull(); if (!controller) throw new Error('factory refused fixture');
  disposals.push(() => controller.dispose());
  expect(await controller.dispatch({ type: 'submit-initial', text: 'Make this feel like a summer evening' })).toBe(true);
  const initial = controller.getView().displayedBinding!;
  expect(await controller.dispatch({ type: 'request-region', binding: initial })).toBe(true);
  expect(await controller.dispatch({ type: 'accept-region', binding: controller.getView().displayedBinding! })).toBe(true);
  return { controller, document, history, shown, resourceIds, liveFrame: () => live,
    invalidate: () => { current = false; invalidate?.(); },
    light: (balanceMillistops: number) => controller.dispatch({ type: 'change-light-balance',
      binding: controller.getView().displayedBinding!, balanceMillistops, liftMillistops: 100 }),
  };
}

function nodeFingerprintForA(text: string): boolean {
  return text.startsWith('[[') && text.includes('"exposure":-0.1') && text.includes('"exposure":0.3');
}
function recipeFor(balance: number): (text: string) => boolean {
  return text => text.startsWith('{"intent":') && text.includes('"kind":"light-balance"') && text.includes('"balanceMillistops":' + balance);
}

describe('creative canvas preparation digest races', () => {
  it('late A cannot overwrite B display, parent descriptor, or subsequent Keep preparation', async () => {
    const h = await harness();
    const aNode = holdDigest(nodeFingerprintForA); const bRecipe = holdDigest(recipeFor(-300));
    const a = h.light(200); await aNode.reached;
    const b = h.light(-300); await bRecipe.reached;
    aNode.release(); expect(await a).toBe(false);
    bRecipe.release(); expect(await b).toBe(true);
    expect(h.shown).toHaveLength(2); // The initial audition and B, never A.
    expect.soft(h.controller.getContext().lightBalance).toMatchObject({ balanceMillistops: -300, liftMillistops: 100 });
    expect(h.shown[1]!.layers.map(layer => layer.effects[1]!.params.exposure)).toEqual([.4, -.2]);
    expect(await h.controller.dispatch({ type: 'keep', binding: h.controller.getView().displayedBinding! })).toBe(false);
    const keptB = observed.keeps[0]!;
    expect(keptB.admitted).toBe(true); expect(keptB.input.kind).toBe('light-balance');
    if (keptB.input.kind === 'light-balance') expect.soft(keptB.input.derivation.intent.balanceMillistops).toBe(-300);
    expect(await h.controller.dispatch({ type: 'less', binding: h.controller.getView().displayedBinding! })).toBe(true);
    expect.soft(h.shown[h.shown.length - 1]!.layers.map(layer => layer.effects[layer.effects.length - 1]!.params.exposure)).toEqual([.4, -.2]);
    expect(await h.controller.dispatch({ type: 'keep', binding: h.controller.getView().displayedBinding! })).toBe(false);
    const refinement = observed.keeps[1]!;
    expect(refinement.admitted).toBe(true); expect(refinement.input.kind).toBe('provisional-instrument-correction');
    expect.soft(refinement.parent?.intent).toMatchObject({ balanceMillistops: -300, liftMillistops: 100 });
    expect(useEditorStore.getState().document).toBe(h.document); expect(useEditorStore.getState().history).toBe(h.history);
  });

  it('a recipe hash completing after runtime invalidation returns no prepared candidate and installs no preview', async () => {
    const h = await harness(); const recipe = holdDigest(recipeFor(200));
    const pending = h.light(200); await recipe.reached;
    h.invalidate(); recipe.release(); expect(await pending).toBe(false);
    const completed = observed.prepared.filter(entry => entry.intent.kind === 'light-balance');
    expect(completed).toHaveLength(1); expect(typeof completed[0]!.result).toBe('string');
    expect(h.shown).toHaveLength(1); expect(h.resourceIds.size).toBe(0);
    expect(h.controller.getContext().retainedCandidates).toHaveLength(1);
    expect(useEditorStore.getState().document).toBe(h.document); expect(useEditorStore.getState().history).toBe(h.history);
  });
});


describe('creative canvas direction comparison ownership', () => {
  it('refuses main Compare while the direction deck owns audition and return', async () => {
    const h = await harness();
    const deck = h.controller.createDirectionsHost();
    expect(deck).not.toBeNull(); if (!deck) throw new Error('direction host refused fixture');
    const referenceId = h.controller.getContext().reference!.identity.candidateId;
    const direction: CreativeRetainedDirectionV1 = { candidateId: 'retained-tonal-direction', referenceCandidateId: referenceId,
      parentCandidateId: referenceId, directionId: 'tonal-contrast', sequence: 1 };
    const signal = new AbortController().signal;
    expect(await deck.auditionDirection(direction, signal)).toBe(true);
    const audition = h.shown[h.shown.length - 1]!;
    const frame = h.liveFrame(); const shownCount = h.shown.length; const resources = [...h.resourceIds];
    expect.soft(h.controller.getView().actions.compare.enabled).toBe(false);
    expect.soft(await h.controller.dispatch({ type: 'compare', binding: h.controller.getView().displayedBinding! })).toBe(false);
    expect.soft(h.shown).toHaveLength(shownCount);
    expect.soft(h.shown[h.shown.length - 1]).toBe(audition);
    expect.soft(h.liveFrame()).toBe(frame);
    expect([...h.resourceIds]).toEqual(resources);
    expect(useEditorStore.getState().document).toBe(h.document); expect(useEditorStore.getState().history).toBe(h.history);
    expect(await deck.compare(true, signal)).toBe(true);
    expect(h.controller.getContext().comparing).toBe(true);
    expect(h.shown[h.shown.length - 1]).not.toBe(audition);
    expect(await deck.auditionDirection(direction, signal)).toBe(true);
    expect(h.controller.getContext().comparing).toBe(false);
    const returned = h.shown[h.shown.length - 1]!;
    const effects = (document: Document) => document.layers.map(layer => layer.effects.map(({ id: _id, ...effect }) => effect));
    expect(effects(returned)).toEqual(effects(audition));
    expect(useEditorStore.getState().document).toBe(h.document); expect(useEditorStore.getState().history).toBe(h.history);
  });
});
