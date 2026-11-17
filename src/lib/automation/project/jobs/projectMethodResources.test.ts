import { prepareProjectMethodNativePixels } from './projectMethodNativePixels';
import { afterEach, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { applyProjectMethodCandidate } from './projectMethodResources';

const initial = useEditorStore.getState();
afterEach(() => useEditorStore.setState(initial, true));
async function setup() {
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const result = trials[0]!.result;
  if (result.status !== 'checks-passed') throw new Error('No candidate');
  const c = result.candidate;
  const original = createRasterLayer({ name: 'Original', width: c.source.width, height: c.source.height });
  const before = createDocument({ name: 'Photo', width: c.source.width, height: c.source.height, layers: [original] });
  useEditorStore.getState().setDocument(before);
  const pixels = new Map<string, Uint8Array>(), masks = new Map<string, Float32Array>();
  const renderer = { uploadAndVerifyPixelsToLayerChecked: vi.fn((id: string, _w: number, _h: number, rgba: Uint8Array) => { pixels.set(id, rgba.slice()); return true; }),
    uploadMaskDataTopDown: vi.fn((id: string, _w: number, _h: number, mask: Float32Array) => { masks.set(id, mask.slice()); }),
    disposeLayerResource: vi.fn((id: string) => { pixels.delete(id); masks.delete(id); }), invalidate: vi.fn() };
  return { before, c, renderer, pixels, masks };
}
it('keeps full source/mask/transform/nodes in one History command and exactly restores on Undo/Redo', async () => {
  const { before, c, renderer, pixels, masks } = await setup();
  const kept = applyProjectMethodCandidate(c, before, renderer);
  expect(kept).not.toBeNull();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  const after = useEditorStore.getState().document!;
  expect([after.width, after.height]).toEqual([c.width, c.height]);
  expect(after.layers[0]).toMatchObject({ id: before.layers[0]!.id, visible: false });
  const subject = after.layers.at(-1)!;
  expect(subject.effects).toEqual(c.effects); expect(subject.hasMask).toBe(true);
  expect(subject.sourceSize).toEqual({ w: c.source.width, h: c.source.height });
  const native = prepareProjectMethodNativePixels(c);
  expect(pixels.get(subject.id)).toEqual(native.foreground);
  expect(masks.get(subject.id)).toEqual(native.alpha);
  const uploaded = pixels.get(subject.id)!.slice();
  c.source.rgba.fill(0);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before); expect(pixels.size).toBe(0);
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().document?.layers).toEqual(after.layers);
  expect(pixels.get(subject.id)).toEqual(uploaded);
});
it('disposes every newly uploaded resource when publication is refused or upload fails', async () => {
  const { before, c, renderer, pixels } = await setup();
  const reject = vi.spyOn(useEditorStore.getState(), 'commitCompletedDocumentResourceCommand').mockReturnValueOnce(null);
  expect(applyProjectMethodCandidate(c, before, renderer)).toBeNull();
  expect(pixels.size).toBe(0); reject.mockRestore();
  renderer.uploadAndVerifyPixelsToLayerChecked.mockReturnValueOnce(false);
  expect(() => applyProjectMethodCandidate(c, before, renderer)).toThrow();
  expect(pixels.size).toBe(0); expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
it('refuses a stale active document before allocating resources', async () => {
  const { before, c, renderer } = await setup();
  useEditorStore.getState().setDocument(createDocument({ name: 'Other', width: 10, height: 10 }));
  expect(applyProjectMethodCandidate(c, before, renderer)).toBeNull();
  expect(renderer.uploadAndVerifyPixelsToLayerChecked).not.toHaveBeenCalled();
});

it('uses opaque decontaminated foreground with one editable soft-alpha mask', async () => {
  const { before, c, renderer, pixels, masks } = await setup();
  const index = 25 * c.source.width + 25;
  c.source.rgba[index * 4 + 3] = 128; c.mask[index] = 128;
  const kept = applyProjectMethodCandidate(c, before, renderer)!;
  const subject = kept.after.layers.at(-1)!;
  expect(pixels.get(subject.id)![index * 4 + 3]).toBe(255);
  expect(masks.get(subject.id)![index]).toBeCloseTo(128 / 255);
});
