// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLayerRowActionFocus } from './useLayerRowActionFocus';

const size = { height: 8, width: 8 };

/** A layer list filtered to the visible, unlocked layers, so its own eye and padlock take the row away. */
function FilteredList() {
  const document = useEditorStore((state) => state.document)!;
  const panelRef = useRef<HTMLDivElement>(null), listRef = useRef<HTMLDivElement>(null), filtersRef = useRef<HTMLButtonElement>(null);
  const shown = document.layers.filter((layer) => layer.visible && !layer.locked);
  const { runLayerRowAction } = useLayerRowActionFocus(document, 'key', shown.map((layer) => layer.id), panelRef, listRef, filtersRef);
  const { setLayerLocked, setLayerVisibility } = useEditorStore.getState();
  return <div ref={panelRef} data-layer-filter-key="key">
    <button ref={filtersRef}>Filters</button>
    {shown.length > 0 && <div ref={listRef}>{shown.map((layer) => <div key={layer.id} data-layer-id={layer.id} data-testid={layer.id} tabIndex={-1}>
      <button onClick={(event) => runLayerRowAction(event.currentTarget, layer.id, 'visibility-hide', () => setLayerVisibility(layer.id, false, false))}>Hide {layer.name}</button>
      <button onClick={(event) => runLayerRowAction(event.currentTarget, layer.id, 'lock', () => setLayerLocked(layer.id, true, false))}>Lock {layer.name}</button>
    </div>)}</div>}
  </div>;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  useEditorStore.getState().setDocument(createDocument({
    ...size, name: 'Stack', activeLayerId: 'a', layers: ['a', 'b'].map((id) => createRasterLayer({ ...size, id, name: id })),
  }));
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); });

it('Hide still moves focus when a step in Redo already holds the next revision', () => {
  useEditorStore.getState().setLayerName('b', 'renamed');
  useEditorStore.getState().undo();
  render(<FilteredList />);
  const button = screen.getByRole('button', { name: 'Hide a' });
  button.focus();
  fireEvent.click(button);
  expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByTestId('b'));
});

it.each([['Hide', 0], ['Lock', 1]])('%s from the keyboard moves focus to the next row when the filter takes its own away', (action, steps) => {
  render(<FilteredList />);
  const press = (name: string) => { const button = screen.getByRole('button', { name }); button.focus(); fireEvent.click(button); };
  press(action + ' a');
  expect(screen.queryByTestId('a')).toBeNull();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(steps);
  expect(document.activeElement).toBe(screen.getByTestId('b'));
  press(action + ' b');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));
});
