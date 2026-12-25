// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import type { EditorState } from '@/state/editorStore';

import type { CanvasInteraction } from './interactionTypes';
import { useCropPutAway } from './useCropPutAway';

const rect = { h: 40, w: 60, x: 10, y: 20 };
const crop: CanvasInteraction = { angle: 0.1, constrain: true, current: { x: 70, y: 60 }, drawHorizon: true, rect, start: { x: 10, y: 20 }, type: 'crop' };

function open(photo: Document) {
  const interactionRef: { current: CanvasInteraction } = { current: crop };
  const containerRef = { current: null };
  const setInteraction = (next: CanvasInteraction) => { interactionRef.current = next; };
  const view = renderHook(
    ({ document, tool }: { document: Document; tool: EditorState['activeTool'] }) => useCropPutAway({ activeTool: tool, containerRef, document, interactionRef, setInteraction }),
    { initialProps: { document: photo, tool: 'crop' as EditorState['activeTool'] } },
  );
  return { interactionRef, use: (tool: EditorState['activeTool'], document = photo) => act(() => view.rerender({ document, tool })) };
}

it('keeps the box under the tools that only move the view', () => {
  const { interactionRef, use } = open(createBlankDocument(100, 100));
  use('hand');
  use('zoom');
  use('crop');
  expect(interactionRef.current).toBe(crop);
});

it('puts the box away for any other tool, and brings it back turned as it was', () => {
  const { interactionRef, use } = open(createBlankDocument(100, 100));
  use('move');
  expect(interactionRef.current).toBeNull();
  use('brush');
  use('crop');
  expect(interactionRef.current).toMatchObject({ angle: 0.1, drawHorizon: false, rect, type: 'crop' });
});

it('does not bring it back over a photo that has changed, nor a second time', () => {
  const photo = createBlankDocument(100, 100);
  const { interactionRef, use } = open(photo);
  use('move');
  use('crop', { ...photo, revision: photo.revision + 1 });
  expect(interactionRef.current).toBeNull();
  use('move', photo);
  use('crop', photo);
  expect(interactionRef.current).toBeNull();
});

it('keeps the box with its photo while another one is in front', () => {
  const photo = createBlankDocument(100, 100), other = createBlankDocument(80, 80);
  const { interactionRef, use } = open(photo);
  use('crop', other);
  expect(interactionRef.current).toBeNull();
  use('crop', photo);
  expect(interactionRef.current).toMatchObject({ angle: 0.1, rect, type: 'crop' });
});
