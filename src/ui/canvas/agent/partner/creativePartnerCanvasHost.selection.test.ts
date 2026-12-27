import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createEmptySelection, createFullSelection, createSelectionFromMask, rasterizeRectangle } from '@/model/Selection';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CreativePartnerCandidateAdapterDependenciesV1, CreativePartnerCandidateAdapterV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerCanvasSessionV1, type CreativePartnerCanvasDependenciesV1,
  type CreativePartnerCanvasSessionWithProgressiveV1 } from './creativePartnerCanvasHost';
import { selectionCoverageV1 } from './creativePartnerSelectionCoverage';

const mocked = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@/ui/canvas/agent/creativePartnerCandidateAdapter', () => ({ createCreativePartnerCandidateAdapterV1: mocked.create }));
const sessions: CreativePartnerCanvasSessionWithProgressiveV1[] = [];
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const session of sessions.splice(0)) session.dispose(); vi.clearAllMocks(); vi.useRealTimers(); });

function adapterFor(document: Document): CreativePartnerCandidateAdapterV1 {
  const source = { ...creativeAssignmentSourceFixtureV1(), documentId: document.id, revision: document.revision, width: document.width, height: document.height };
  const refusedAsync = async () => ({ code: 'refused' as const, reason: 'unsupported' as const });
  return {
    inspectAcceptedRegion: vi.fn(), readOnlyKeptGraph: () => null, prepareManualDemonstration: vi.fn(refusedAsync), acceptManualDemonstration: vi.fn(refusedAsync),
    admitDraftGraph: vi.fn(refusedAsync), captureProviderImage: vi.fn(refusedAsync), captureComparison: vi.fn(refusedAsync), getSource: () => source,
    isFrameCurrent: () => false, adoptRegion: vi.fn(refusedAsync), releaseRegion: vi.fn(), freezeProtection: vi.fn(refusedAsync), releaseProtection: vi.fn(() => false),
    native: { prepare: vi.fn(refusedAsync), show: vi.fn(refusedAsync), dismissPreview: vi.fn(() => true), release: vi.fn(), isCurrent: () => false },
    preparePublicationReview: vi.fn(() => ({ code: 'refused' as const, reason: 'stale-frame' as const })), keep: vi.fn(), dismissPreview: vi.fn(() => true),
    recoveryRequired: () => false, dispose: vi.fn(), sourceIsCurrent: () => true, audition: vi.fn(),
  } as unknown as CreativePartnerCandidateAdapterV1;
}

function fixture(initial: Document, admits = true) {
  let document = initial;
  const renderer = { invalidate: vi.fn(), deepColorReadbackSupported: () => false, captureCreativeNativeSnapshot: vi.fn(() => null) } as unknown as Compositor;
  let environment = { document, history: createHistoryState(), bridge: {} as LayerResourceBridge, renderer, documentEpoch: 0, contextGeneration: 1 };
  useEditorStore.setState({ document });
  mocked.create.mockImplementation(async (deps: CreativePartnerCandidateAdapterDependenciesV1) => admits ? adapterFor(deps.expectedDocument) : null);
  const ports: CreativePartnerCanvasDependenciesV1 = { readEnvironment: () => environment,
    previewTransientDocument: vi.fn(() => ({ code: 'stale' as const })), previewTransientResources: vi.fn(() => ({ code: 'unavailable' as const })), awaitDisplayedTransientFrame: vi.fn(async () => null),
    liveFrame: () => null, markDirty: vi.fn(), requestRegion: vi.fn(async () => null), previewRegion: vi.fn(), subscribeRuntimeInvalidation: () => () => undefined };
  const session = createCreativePartnerCanvasSessionV1(ports); sessions.push(session);
  const setDocument = (next: Document) => { document = next; environment = { ...environment, document }; useEditorStore.setState({ document }); };
  const addHistory = (label: string, icon?: 'selection') => {
    const history = environment.history;
    environment = { ...environment, history: { ...history, undoStack: [...history.undoStack, { label, ...(icon ? { icon } : {}), do: () => undefined, undo: () => undefined }] } };
  };
  return { session, document: () => document, setDocument, addHistory };
}
const select = (document: Document, rect: { x: number; y: number; w: number; h: number }): Document =>
  ({ ...document, selection: rasterizeRectangle(rect, { width: document.width, height: document.height, antialias: false }) });

describe('MAGIC1 T the layered-document refusal names the photo, not the request', () => {
  it('reports a layered document with the editable layers a flatten would destroy', async () => {
    const base = createBlankDocument(9, 5);
    const text = { ...createRasterLayer({ id: 'headline', name: 'Headline', width: 9, height: 5 }), text: {} as NonNullable<Document['layers'][number]['text']> };
    const grade = createAdjustmentLayer({ id: 'grade', name: 'Grade', width: 9, height: 5, effects: [] });
    const layered = { ...base, layers: [...base.layers, text, grade] };
    const f = fixture(layered, false);
    expect(await f.session.admitSource(layered)).toEqual({ code: 'refused', reason: 'unsupported' });
  });

  it('a two-layer document that cannot be rendered is refused without a layered reason', async () => {
    const base = createBlankDocument(9, 5);
    const grade = createAdjustmentLayer({ id: 'grade', name: 'Grade', width: 9, height: 5, effects: [] });
    const f = fixture({ ...base, layers: [...base.layers, grade] }, false);
    expect(await f.session.admitSource(f.document())).toEqual({ code: 'refused', reason: 'unsupported' });
  });

  it('a single-layer refusal carries no layered detail', async () => {
    const f = fixture(createBlankDocument(9, 5), false);
    expect(await f.session.admitSource(f.document())).toEqual({ code: 'refused', reason: 'unsupported' });
    const hidden = createBlankDocument(9, 5);
    f.setDocument({ ...hidden, layers: [{ ...hidden.layers[0]!, visible: false }] });
    expect(await f.session.admitSource(f.document())).toEqual({ code: 'refused', reason: 'unsupported' });
  });
});

describe('MAGIC1 T the person\'s selection as Ask\'s target', () => {
  it('reports no selection, a selection that covers nothing or everything, and a large selection awaiting a draft', () => {
    const plain = createBlankDocument(9, 5);
    const f = fixture(plain);
    expect(f.session.selectedArea.getView()).toEqual({ status: 'none', clipsDraft: false, regionId: null, target: null });
    f.setDocument({ ...plain, selection: { id: 'empty', width: 9, height: 5, data: new Float32Array(45), bounds: null, feather: 0 } });
    expect(f.session.selectedArea.getView().status).toBe('covers-nothing');
    f.setDocument(select(plain, { x: 0, y: 0, w: 9, h: 5 }));
    expect(f.session.selectedArea.getView().status).toBe('covers-everything');
    const large = createBlankDocument(2000, 1600);
    f.setDocument(select(large, { x: 0, y: 0, w: 100, h: 100 }));
    expect(f.session.selectedArea.getView().status).toBe('needs-draft');
  });

  it('needs a shown draft before the selection can become the area, and refuses without starting a review', async () => {
    const f = fixture(select(createBlankDocument(9, 5), { x: 2, y: 1, w: 3, h: 2 }));
    expect(f.session.selectedArea.getView()).toEqual({ status: 'needs-draft', clipsDraft: false, regionId: null, target: null });
    expect(await f.session.selectedArea.accept()).toEqual({ code: 'refused', reason: 'stale-frame' });
    expect(f.session.client.getView().decision).toBeNull();
  });

  it('says the draft is confined to the selected area once a photo with a selection is admitted', async () => {
    const f = fixture(select(createBlankDocument(9, 5), { x: 2, y: 1, w: 3, h: 2 }));
    expect(await f.session.admitSource(f.document())).toEqual({ code: 'admitted' });
    expect(f.session.selectedArea.getView()).toMatchObject({ clipsDraft: true, target: 'selected-area', regionId: null });
    // Clearing the selection is a changed photo: nothing claims the area any more.
    f.setDocument({ ...f.document(), selection: null });
    expect(f.session.selectedArea.getView()).toMatchObject({ status: 'none', clipsDraft: false, target: null });
  });
});

// Lane areafix: a selection made after a request left Ask on "The photo changed" and the next Enter did nothing.
describe('an editor selection marks the area without changing the photo', () => {
  it('reports a change of selection steps alone, and nothing that changes the photo', async () => {
    const plain = createBlankDocument(9, 5);
    const f = fixture(plain);
    expect(await f.session.admitSource(plain)).toEqual({ code: 'admitted' });
    expect(f.session.selectionOnlyChange?.()).toBe(false);
    f.setDocument({ ...select(plain, { x: 2, y: 1, w: 4, h: 3 }), revision: plain.revision + 1 });
    f.addHistory('Rectangle Select', 'selection');
    expect(f.session.selectionOnlyChange?.()).toBe(true);
    // A paint stroke changes no document field but the revision: History tells it apart.
    f.addHistory('Brush Stroke');
    f.setDocument({ ...f.document(), revision: f.document().revision + 1 });
    expect(f.session.selectionOnlyChange?.()).toBe(false);
  });

  it('a renamed or reordered layer is a changed photo even when History shows only selection steps', async () => {
    const plain = createBlankDocument(9, 5);
    const f = fixture(plain);
    expect(await f.session.admitSource(plain)).toEqual({ code: 'admitted' });
    f.addHistory('Select All', 'selection');
    f.setDocument({ ...plain, revision: plain.revision + 1, layers: [{ ...plain.layers[0]!, name: 'Renamed' }] });
    expect(f.session.selectionOnlyChange?.()).toBe(false);
  });

  it('selectionCoverageV1 keeps exact answers for full, empty, tiny, hairline, and mismatched selections', () => {
    expect(selectionCoverageV1(createFullSelection(13, 9), 13, 9)).toEqual({ edited: true, protected: false });
    expect(selectionCoverageV1(createFullSelection(13, 9), 10, 9)).toBeNull();
    expect(selectionCoverageV1(createFullSelection(0, 0), 0, 0)).toEqual({ edited: false, protected: false });
    expect(selectionCoverageV1(createEmptySelection(13, 9), 13, 9)).toEqual({ edited: false, protected: true });
    // Tiny (1 pixel) and hairline (1 px wide) selections edit some and protect some.
    const tiny = new Float32Array(13 * 9);
    tiny[4 * 13 + 7] = 0.5 / 255;
    expect(selectionCoverageV1(createSelectionFromMask(13, 9, tiny), 13, 9)).toEqual({ edited: true, protected: true });
    const hairline = rasterizeRectangle({ x: 5, y: 0, w: 1, h: 9 }, { width: 13, height: 9, antialias: false });
    expect(selectionCoverageV1(hairline, 13, 9)).toEqual({ edited: true, protected: true });
  });
});
