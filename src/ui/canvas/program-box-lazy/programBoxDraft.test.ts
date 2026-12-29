import { beforeEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

const store = vi.hoisted(() => ({ document: null as unknown, resourceBridge: {} }));
const pixels = vi.hoisted(() => ({ commit: vi.fn(() => true), drop: vi.fn() }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => store } }));
vi.mock('@/ui/canvas/restore-old-photo-lazy/keptPixels', () => ({
  commitWithPixels: pixels.commit, dropPixels: pixels.drop, installPixels: () => Promise.resolve(true), noRoomFor: () => null,
}));

import { PROGRAM_BOX_COPY } from './programBoxCopy';
import { openProgramBoxDraft } from './programBoxDraft';

const layer = { kind: 'layer', name: 'New', left: 0, top: 0, width: 1, height: 1, bytes: new Uint8Array(4) } as const;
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
