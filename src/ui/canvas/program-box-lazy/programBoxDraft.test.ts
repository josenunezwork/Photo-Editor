import { beforeEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

const store = vi.hoisted(() => ({ document: null as unknown, resourceBridge: {} }));
const pixels = vi.hoisted(() => ({ commit: vi.fn(() => true), drop: vi.fn() }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => store } }));
vi.mock('@/ui/canvas/restore-old-photo-lazy/keptPixels', () => ({
  commitWithPixels: pixels.commit, dropPixels: pixels.drop, installPixels: () => Promise.resolve(true), noRoomFor: () => null,
}));

import { PROGRAM_BOX_COPY } from './programBoxCopy';
import { describeForProgram, openProgramBoxDraft } from './programBoxDraft';

const layer = { kind: 'layer', name: 'New', left: 0, top: 0, width: 1, height: 1, opacity: 1, blendMode: 'normal', bytes: new Uint8Array(4) } as const;
const actions = { previewTransientDocument: () => ({ code: 'shown', leaseToken: 'a' }) } as unknown as CanvasActions;
const photo = () => createDocument({ name: 'a', width: 2, height: 2 });
beforeEach(() => { pixels.commit.mockClear(); pixels.drop.mockClear(); });

it('keeps nothing on a photo that has changed since the program ran, and lets its pixels go', async () => {
  const before = photo();
  store.document = before;
  const draft = await openProgramBoxDraft(actions, before, [layer], new AbortController().signal, () => undefined);
  if (typeof draft === 'string') throw new Error(draft);
  store.document = photo();
  expect(draft.keep()).toBe(PROGRAM_BOX_COPY.changed);
  expect(pixels.commit).not.toHaveBeenCalled();
  draft.drop();
  expect(pixels.drop).toHaveBeenCalledTimes(1);
  expect(await openProgramBoxDraft(actions, before, [layer], new AbortController().signal, () => undefined)).toBe(PROGRAM_BOX_COPY.changed);
});

it('keeps once: a second press adds no second step', async () => {
  const before = photo();
  store.document = before;
  const draft = await openProgramBoxDraft(actions, before, [layer], new AbortController().signal, () => undefined);
  if (typeof draft === 'string') throw new Error(draft);
  expect([draft.keep(), draft.keep()]).toEqual([null, PROGRAM_BOX_COPY.changed]);
  draft.drop();
  expect(pixels.commit).toHaveBeenCalledTimes(1);
  expect(pixels.drop).not.toHaveBeenCalled();
});

it('describes each layer as it shows: hidden with its group, with the group’s opacity, mixed as it is', () => {
  const base = photo(), raster = (id: string, more: object) => ({ ...createRasterLayer({ id, name: id, width: 2, height: 2 }), ...more });
  const group = { ...raster('Drafts', { opacity: 0.5 }), type: 'group' } as unknown as Layer;
  const { layers } = describeForProgram({ ...base, layers: [raster('Logo', { parentId: 'Drafts', opacity: 0.5, blendMode: 'multiply' }), group] }).open;
  expect(layers).toMatchObject([{ name: 'Logo', visible: true, opacity: 0.25, blendMode: 'multiply' }]);
  expect(describeForProgram({ ...base, layers: [raster('Logo', { parentId: 'Drafts' }), { ...group, visible: false }] }).open.layers).toMatchObject([{ visible: false }]);
});

it('keeps opacity and blend mode of a new layer', async () => {
  const before = photo();
  store.document = before;
  await openProgramBoxDraft(actions, before, [{ ...layer, opacity: 0.25, blendMode: 'linear dodge' }], new AbortController().signal, () => undefined).then((draft) => { if (typeof draft === 'string') throw new Error(draft); draft.keep(); });
  expect((pixels.commit.mock.calls as unknown as [unknown, unknown, { layers: Layer[] }][])[0]![2].layers.at(-1)).toMatchObject({ opacity: 0.25, blendMode: 'legacy-addition' });
});

it('gives the picture another size and hides the photo in the same one step', async () => {
  const before = { ...photo(), layers: [createRasterLayer({ name: 'mug', width: 2, height: 2 })] };
  store.document = before;
  const draft = await openProgramBoxDraft(actions, before, [layer], new AbortController().signal, () => undefined, { frame: { width: 3, height: 5 }, hidesPhoto: true });
  if (typeof draft === 'string') throw new Error(draft);
  expect(draft.keep()).toBeNull();
  const [, from, after, , how] = (pixels.commit.mock.calls as unknown as [unknown, unknown, { width: number; height: number; layers: Layer[] }, unknown, object][])[0]!;
  expect(from).toBe(before);
  expect([after.width, after.height, after.layers.map(({ name, visible }) => [name, visible])]).toEqual([3, 5, [['mug', false], ['New', true]]]);
  expect(how).toMatchObject({ fitViewportOnSizeChange: true });
});
