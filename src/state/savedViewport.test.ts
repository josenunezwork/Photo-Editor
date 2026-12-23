import { expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { viewportToSave } from '@/state/slices/viewportSlice';

const open = (id: string) => useEditorStore.getState().setDocument(createDocument({ id, name: id, width: 2048, height: 1152, layers: [] }));
const saved = () => viewportToSave(useEditorStore.getState());

it('keeps the place the person chose when a fitted photo is dragged straight down, saved and opened again', () => {
  useEditorStore.getState().setCanvasSize({ width: 972, height: 762, dpr: 1 });
  open('first');
  useEditorStore.getState().setViewport({ panY: useEditorStore.getState().viewport.panY + 72 });
  const chosen = saved();
  open('second');
  useEditorStore.getState().restoreSavedViewport(chosen);
  expect(useEditorStore.getState()).toMatchObject({ viewport: chosen, viewportFollowsCanvas: false });
});

it('fits a photo saved at Fit to the window it opens in', () => {
  open('first');
  const fitted = saved();
  expect(fitted.fit).toBe(true);
  useEditorStore.getState().setCanvasSize({ width: 1096, height: 762, dpr: 1 });
  open('second');
  const { viewport } = useEditorStore.getState();
  useEditorStore.getState().restoreSavedViewport(fitted);
  expect(viewport.zoom).not.toBe(fitted.zoom);
  expect(useEditorStore.getState()).toMatchObject({ viewport, viewportFollowsCanvas: true });
});
