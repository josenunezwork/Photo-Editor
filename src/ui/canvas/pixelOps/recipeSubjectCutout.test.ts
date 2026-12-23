import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from '@/lib/automation/recipe/executionGate';
import { isolateRecipeSubject } from './recipeSubjectCutout';
import { RECIPE_SUBJECT_CUTOUT_COPY as COPY } from './recipeSubjectCutoutCopy';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

const matte = vi.hoisted(() => ({
  working: vi.fn(),
  low: vi.fn(),
  full: vi.fn(),
  face: vi.fn(),
  refusal: vi.fn(),
  startFailed: vi.fn(),
  dispose: vi.fn(),
  lastPorts: null as unknown as Parameters<typeof import('@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation').createSubjectBackgroundPreparation>[0],
}));
vi.mock('@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation', () => ({
  createSubjectBackgroundPreparation: (ports: typeof matte.lastPorts) => {
    matte.lastPorts = ports;
    return {
      getWorking: matte.working,
      isSubjectLowConfidence: matte.low,
      hasFace: matte.face,
      getRefusalReason: matte.refusal,
      needsConnection: matte.startFailed,
      getRefined: matte.full,
      dispose: matte.dispose,
    };
  },
}));
function fixture() {
  const layer = createRasterLayer({ width: 4, height: 3, name: 'Product' });
  const document = createDocument({ name: 'Product', width: 4, height: 3, layers: [layer], activeLayerId: layer.id });
  const pixels = Uint8Array.from({ length: 48 }, (_, i) => i % 4 === 3 ? 255 : i * 3);
  let mask: Float32Array | null = null;
  const bridge = { createMask: vi.fn(), uploadMaskTopDown: vi.fn((_id, _w, _h, data) => { mask = data.slice(); }), deleteMask: vi.fn(() => { mask = null; }) } as unknown as LayerResourceBridge;
  const renderer = { captureCompositeSample: vi.fn(() => ({ width: 4, height: 3, data: pixels })) } as unknown as Compositor;
  useEditorStore.setState({ resourceBridge: bridge });
  useEditorStore.getState().setDocument(document);
  return { document, pixels, renderer, bridge, mask: () => mask };
}
beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
  matte.working.mockResolvedValue({ width: 4, height: 3, alpha: new Uint8Array(12) });
  matte.low.mockReturnValue(false);
  matte.face.mockReturnValue(false);
  matte.refusal.mockReturnValue(null);
  matte.startFailed.mockReturnValue(false);
  matte.full.mockResolvedValue(new Uint8Array([0, 0, 0, 0, 0, 128, 255, 0, 0, 0, 0, 0]));
});
describe('recipe subject cutout', () => {
  it('says the model needs a connection once when it could not start, without touching the photo', async () => {
    const f = fixture(), history = useEditorStore.getState().history;
    matte.working.mockResolvedValueOnce(null);
    matte.startFailed.mockReturnValueOnce(true);
    expect(await isolateRecipeSubject(() => f.renderer)).toEqual({ status: 'needs-check', reason: MODEL_START_COPY.message });
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  });
  it('installs only a soft alpha mask with one command and exact Undo/Redo, preserving all source detail', async () => {
    const f = fixture(), original = f.pixels.slice(), history = useEditorStore.getState().history;
    const successor = vi.fn();
    const result = await isolateRecipeSubject(() => f.renderer, { onCheckedDocumentSuccessor: successor }, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE);
    expect(successor).toHaveBeenCalledWith(useEditorStore.getState().document);
    expect(result).toMatchObject({ status: 'ready', outcome: { status: 'applied' } });
    expect(f.pixels).toEqual(original);
    expect(useEditorStore.getState().document?.layers[0]).toMatchObject({ hasMask: true, effects: [] });
    expect(useEditorStore.getState().history.undoStack.length).toBe(history.undoStack.length + 1);
    const expected = f.mask()!.slice();
    expect(expected[5]).toBeCloseTo(128 / 255);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(f.document);
    expect(f.mask()).toBeNull();
    useEditorStore.getState().redo();
    expect(f.mask()).toEqual(expected);
    expect(f.pixels).toEqual(original);
  });
  it('preserves existing transparency without inference, publication or flattening', async () => {
    const f = fixture(); f.pixels[3] = 0; f.pixels[7] = 99;
    const history = useEditorStore.getState().history, original = f.pixels.slice();
    expect(await isolateRecipeSubject(() => f.renderer)).toEqual({ status: 'ready' });
    expect(f.pixels).toEqual(original);
    expect(matte.working).not.toHaveBeenCalled();
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  });
  it.each(['missing', 'low', 'missing-full'])('reports needs a check for %s matte before any document publication', async kind => {
    const f = fixture(), history = useEditorStore.getState().history;
    if (kind === 'missing') matte.working.mockResolvedValue(null);
    if (kind === 'low') matte.low.mockReturnValue(true);
    if (kind === 'missing-full') matte.full.mockResolvedValue(null);
    expect(await isolateRecipeSubject(() => f.renderer)).toEqual({ status: 'needs-check', reason: kind === 'low' ? COPY.unclearEdge : COPY.needsCheck });
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(f.document);
    expect(useEditorStore.getState().history).toBe(history);
  });
  it('asks for a check when a person makes the intended catalogue subject ambiguous', async () => {
    const f = fixture(), history = useEditorStore.getState().history;
    matte.face.mockReturnValue(true);
    expect(await isolateRecipeSubject(() => f.renderer)).toEqual({ status: 'needs-check', reason: COPY.person });
    expect(matte.full).not.toHaveBeenCalled();
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  });
  it('refuses a stale photo before installing or publishing a mask', async () => {
    const f = fixture();
    matte.full.mockImplementationOnce(async () => {
      useEditorStore.getState().setDocument({ ...f.document, name: 'Different photo' });
      return new Uint8Array(12);
    });
    await expect(isolateRecipeSubject(() => f.renderer)).rejects.toThrow('photo changed');
    expect(f.bridge.createMask).not.toHaveBeenCalled();
  });
  it('refuses an expired mutation lease after inference and before publication', async () => {
    const f = fixture(); let live = true;
    const authority = { isolationToken: {} as never, assertActive() { if (!live) throw new Error('Lease expired'); } };
    matte.working.mockImplementationOnce(async () => { live = false; return {}; });
    await expect(isolateRecipeSubject(() => f.renderer, { mutationAuthority: authority }, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).rejects.toThrow('Lease expired');
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(f.document);
  });
  it('does not treat an empty transparent image as a usable subject', async () => {
    const f = fixture();
    for (let i = 3; i < f.pixels.length; i += 4) f.pixels[i] = 0;
    expect(await isolateRecipeSubject(() => f.renderer)).toEqual({ status: 'needs-check', reason: COPY.needsCheck });
    expect(f.bridge.createMask).not.toHaveBeenCalled();
  });
  it('checks cancellation after inference before installing or publishing a mask', async () => {
    const f = fixture(), controller = new AbortController();
    matte.working.mockImplementationOnce(async () => { controller.abort(); return {}; });
    await expect(isolateRecipeSubject(() => f.renderer, { signal: controller.signal })).rejects.toThrow();
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(f.document);
  });
  it('reports needs a check: more than one product when multiple competing products are present without a selection', async () => {
    const f = fixture(), history = useEditorStore.getState().history;
    matte.working.mockResolvedValueOnce(null);
    matte.refusal.mockReturnValueOnce('more-than-one-product');
    expect(await isolateRecipeSubject(() => f.renderer)).toEqual({
      status: 'needs-check',
      reason: COPY.moreThanOneProduct,
    });
    expect(f.bridge.createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(f.document);
    expect(useEditorStore.getState().history).toBe(history);
  });
  it.each([false, true])('only bypasses the person check when the returned matte used the region (%s)', async guidedByRegion => {
    const f = fixture();
    const selData = new Float32Array(12);
    selData[5] = 1; selData[6] = 1;
    useEditorStore.getState().setDocument({ ...f.document,
      selection: { id: 'selected-product', width: 4, height: 3, data: selData, feather: 0, bounds: { x: 1, y: 1, w: 2, h: 1 } } });
    const history = useEditorStore.getState().history;
    matte.face.mockReturnValue(true);
    matte.working.mockResolvedValueOnce({ width: 4, height: 3, alpha: new Uint8Array(12), guidedByRegion });
    const result = await isolateRecipeSubject(() => f.renderer, undefined, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE);
    if (guidedByRegion) expect(result).toMatchObject({ status: 'ready', outcome: { status: 'applied' } });
    else {
      expect(result).toEqual({ status: 'needs-check', reason: COPY.person });
      expect(f.bridge.createMask).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history).toBe(history);
    }
  });
});
