// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';

import { MoveAlignControls, MoveDistributeControls, useAlignReference } from './MoveArrangeControls';

function Bar() {
  const [reference, setReference] = useAlignReference();
  return <><MoveAlignControls onReferenceChange={setReference} reference={reference} /><MoveDistributeControls reference={reference} /></>;
}

const button = (name: string) => screen.getByRole('button', { name });
const offsets = () => useEditorStore.getState().document!.layers.map(({ offset }) => [offset.x, offset.y]);

function open(selected: string[]) {
  const layers = [[10, 5], [50, 30], [160, 60]].map(([x, y], index) => createRasterLayer({
    id: `l${index.toString()}`, name: `l${index.toString()}`, width: 20, height: 20, offset: { x: x!, y: y! },
  }));
  useEditorStore.getState().setDocument(createDocument({ name: 'bar', width: 200, height: 100, layers }));
  useEditorStore.getState().setLayerSelection(selected, selected[0]!);
  render(<CanvasActionsProvider><Bar /></CanvasActionsProvider>);
}

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('Move tool align and distribute buttons', () => {
  it('centres one layer on the canvas, one Undo step a press', async () => {
    const user = userEvent.setup();
    open(['l0']);

    await user.click(button('Align horizontal center'));
    await user.click(button('Align vertical center'));

    expect(offsets()[0]).toEqual([90, 40]);
    expect(useEditorStore.getState().history.undoStack.map(({ label }) => label)).toEqual(['Align layer', 'Align layer']);
    expect(button('Distribute horizontally').getAttribute('aria-disabled')).toBe('true');
  });

  it('lines several selected layers up with each other by default and undoes them together', async () => {
    const user = userEvent.setup();
    open(['l0', 'l1', 'l2']);

    await user.click(button('Align top'));
    expect(offsets()).toEqual([[10, 5], [50, 5], [160, 5]]);
    await user.click(button('Distribute horizontally'));
    expect(offsets()).toEqual([[10, 5], [85, 5], [160, 5]]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['l0', 'l1', 'l2']);

    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(offsets()).toEqual([[10, 5], [50, 30], [160, 60]]);
  });

  it('aligns several layers to the canvas once Canvas is chosen', async () => {
    const user = userEvent.setup();
    open(['l0', 'l1']);

    await user.click(screen.getByRole('radio', { name: 'Canvas' }));
    await user.click(button('Align left'));

    expect(offsets()).toEqual([[0, 5], [0, 30], [160, 60]]);
  });
});
