import { expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask, type Selection } from '@/model/Selection';

import { findThingAtClick } from './thingAtClick';

const SIZE = 20, full = Uint8Array.from({ length: SIZE * SIZE }, (_, i) => (i % SIZE < 12 ? 255 : 0));
const subject = createSelectionFromMask(SIZE, SIZE, new Float32Array(SIZE * SIZE).fill(1, 0, SIZE * 15));
const found = vi.hoisted(() => ({ isSecondLook: false }));
vi.mock('./subjectCutoutWorkerClient', () => ({ runThingUnderClickWorker: () => Promise.resolve({ thing: full, larger: null, isSecondLook: found.isSecondLook }) }));
vi.mock('./thingByFinder', () => ({ closerByFinder: () => Promise.resolve(null), nameForFinder: () => '', outlineByFinder: () => Promise.resolve(null), readPhotoForFinder: () => Promise.resolve(), wholeByFinder: () => Promise.resolve(null) }));
vi.mock('./subjectSelectionCanvas', () => ({
  createCanvasSubjectSelection: () => ({ dispose: () => undefined, select: (...asked: unknown[]) => {
    (asked[4] as { accept: (name: string, selection: Selection, doubt: null) => void }).accept('', subject, null);
    return Promise.resolve();
  } }),
}));

it.each([[true, 'the sure subject takes the place of a second look'], [false, 'the thing that color and edge told stays']])('with a second look %s, %s', async (isSecondLook) => {
  found.isSecondLook = isSecondLook;
  const shown: Selection[] = [], document = createBlankDocument(SIZE, SIZE, 'Photo');
  await findThingAtClick({} as Compositor, document, { x: 5, y: 5 }, (thing) => { shown.push(thing); }, () => undefined, new AbortController().signal);
  expect(shown.at(-1) === subject).toBe(isSecondLook);
});
