import { afterEach, expect, it, vi } from 'vitest';

import { layersOf } from '@/lib/automation/askChain/layers';
import { blank } from '@/lib/automation/askChain/picture';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { openProgramBoxDraft } from './programBoxDraft';

const before = useEditorStore.getState();
afterEach(() => { useEditorStore.setState(before, true); });

function open(): { readonly document: Document; readonly held: Map<string, Uint8Array> } {
  const photo = createRasterLayer({ name: 'mug', width: 20, height: 10, sourceSize: { w: 20, h: 10 }, offset: { x: 0, y: 0 } }), held = new Map<string, Uint8Array>();
  const document: Document = { ...createDocument({ name: 'mug', width: 20, height: 10 }), layers: [photo], activeLayerId: photo.id }, take = ({ id }: { id: string }, _w: number, _h: number, bytes: Uint8Array): boolean => { held.set(id, bytes); return true; };
  const bridge = { installLayerPixelsChecked: take, installLayerPixelsCheckedAsync: (...given: Parameters<typeof take>) => Promise.resolve(take(...given)), disposeLayer: (id: string) => { held.delete(id); } } as unknown as LayerResourceBridge;
  useEditorStore.setState({ document, resourceBridge: bridge });
  return { document, held };
}
const actions = { previewTransientDocument: vi.fn(() => ({ code: 'shown', leaseToken: 'one' })) } as unknown as CanvasActions;
function made(): Parameters<typeof openProgramBoxDraft>[2] {
  const photo = blank(20, 10), piece = { ...blank(4, 3), data: new Uint8ClampedArray(48).fill(90) }, box = { left: 0, top: 0, right: 20, bottom: 10 };
  const layers = layersOf({ name: 'clean', width: 20, height: 10, stack: [{ name: 'mug', origin: 'photo', pixels: photo, left: 0, top: 0, source: { picture: 'mug', box, scale: 1 } }, { name: 'Without the spoon', origin: 'filled', pixels: piece, left: 5, top: 6, source: null }, { name: 'Without the crumbs', origin: 'filled', pixels: piece, left: 1, top: 1, source: null }] }, photo);
  if (!layers.ok) throw new Error(layers.say);
  return layers.value.layers;
}

it('shows a finished job without changing the photo, keeps it as named layers in one step, and one Undo takes all of it back', async () => {
  const { document, held } = open(), draft = await openProgramBoxDraft(actions, document, made(), new AbortController().signal, vi.fn()), steps = useEditorStore.getState().history.undoStack.length;
  if (typeof draft === 'string') throw new Error(draft);
  draft.show(true);
  expect(useEditorStore.getState().document).toBe(document);
  expect(draft.keep()).toBeNull();
  const after = useEditorStore.getState();
  expect([after.document!.layers.map(({ name }) => name), after.history.undoStack.length - steps, held.size]).toEqual([['mug', 'Without the spoon', 'Without the crumbs'], 1, 2]);
  after.undo();
  expect([useEditorStore.getState().document!.layers.map(({ name }) => name), held.size]).toEqual([['mug'], 0]);
});

it('gives the picture another size and hides the photo in the same one step, and Undo brings both back', async () => {
  const { document } = open(), draft = await openProgramBoxDraft(actions, document, made(), new AbortController().signal, vi.fn(), { frame: { width: 30, height: 16 }, hidesPhoto: true }), steps = useEditorStore.getState().history.undoStack.length;
  if (typeof draft === 'string') throw new Error(draft);
  draft.show(true);
  expect(useEditorStore.getState().document).toBe(document);
  expect(draft.keep()).toBeNull();
  const seen = () => { const { document: now } = useEditorStore.getState(); return [now!.width, now!.height, now!.layers.map(({ name, visible }) => [name, visible])]; };
  expect([seen(), useEditorStore.getState().history.undoStack.length - steps]).toEqual([[30, 16, [['mug', false], ['Without the spoon', true], ['Without the crumbs', true]]], 1]);
  useEditorStore.getState().undo();
  expect(seen()).toEqual([20, 10, [['mug', true]]]);
});

it('keeps nothing when the photo was changed meanwhile', async () => {
  const { document, held } = open(), draft = await openProgramBoxDraft(actions, document, made(), new AbortController().signal, vi.fn());
  if (typeof draft === 'string') throw new Error(draft);
  useEditorStore.setState({ document: { ...document, name: 'other', revision: document.revision + 1 } });
  expect(typeof draft.keep()).toBe('string');
  expect(useEditorStore.getState().document!.layers).toHaveLength(1);
  draft.drop();
  expect(held.size).toBe(0);
});
