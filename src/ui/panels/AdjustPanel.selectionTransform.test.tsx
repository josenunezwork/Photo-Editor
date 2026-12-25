// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { AdjustPanel } from './AdjustPanel';

afterEach(cleanup);

it('flips every selected layer about their shared middle, in one Undo step', () => {
  const part = (id: string, x: number) => ({
    ...createRasterLayer({ id, name: id, width: 20, height: 20, offset: { x, y: 10 } }),
    vector: { shapes: [{ id, path: shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }), fill: createVectorFill(), stroke: createVectorStroke() }] },
  });
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(createDocument({
    id: 'd', name: 'd', width: 200, height: 100, layers: [part('a', 10), part('b', 100), part('c', 160)], activeLayerId: 'b',
  }));
  useEditorStore.getState().setLayerSelection(['a', 'b'], 'b');
  const before = useEditorStore.getState().document;
  render(<CanvasActionsProvider><TooltipProvider><AdjustPanel /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(screen.getByRole('button', { name: /^Position & transform/ }));

  fireEvent.click(screen.getByRole('button', { name: /flip.*horizontal/i }));

  expect(useEditorStore.getState().document!.layers.map(({ offset }) => offset.x)).toEqual([100, 10, 160]);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toEqual(before);
});

it('Merge Group takes the group alone when other layers are selected with it', () => {
  const merged: (readonly string[])[] = [];
  function Actions() {
    const { setActions } = useCanvasActionsRegistry();
    useLayoutEffect(() => {
      setActions({ mergeLayers: () => { merged.push(useEditorStore.getState().selectedLayerIds); } } as unknown as CanvasActions);
    }, [setActions]);
    return null;
  }
  const photo = createRasterLayer({ id: 'photo', name: 'photo', width: 20, height: 20 });
  useEditorStore.getState().setDocument(createDocument({
    id: 'd', name: 'd', width: 20, height: 20, activeLayerId: 'group',
    layers: [photo, { ...photo, id: 'cut-out', parentId: 'group' }, createGroupLayer({ id: 'group', name: 'group', width: 20, height: 20 })],
  }));
  useEditorStore.getState().setLayerSelection(['photo', 'group'], 'group');
  render(<CanvasActionsProvider><Actions /><TooltipProvider><AdjustPanel /></TooltipProvider></CanvasActionsProvider>);

  fireEvent.click(screen.getByRole('button', { name: 'Merge Group' }));

  expect(merged).toEqual([['group']]);
});
