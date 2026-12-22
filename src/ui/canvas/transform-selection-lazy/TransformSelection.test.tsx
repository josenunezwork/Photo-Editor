// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { openTransformSelection, useTransformSelectionOpen } from '@/ui/canvas/transformSelectionState';
import { canvasDraftRedoLabel, canvasDraftUndoLabel, noteCanvasDraft, redoCanvasDraft, registerCanvasDraftUndo, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { TransformSelection } from './TransformSelection';
import { TRANSFORM_SELECTION_COPY as COPY } from './transformSelectionCopy';

const store = () => useEditorStore.getState();
const spacePressedRef = { current: false };

function Harness() {
  return useTransformSelectionOpen() ? <TransformSelection barClassName="" spacePressedRef={spacePressedRef} /> : null;
}

beforeEach(() => {
  store().setDocument(createBlankDocument(20, 20));
  const data = new Float32Array(400);
  for (let y = 5; y < 9; y += 1) data.fill(1, y * 20 + 4, y * 20 + 10);
  store().setSelectionDirect(createSelectionFromMask(20, 20, data));
  render(<Harness />);
  act(() => openTransformSelection());
});
afterEach(cleanup);

describe('Transform Selection', () => {
  const box = () => screen.getByRole('group', { name: COPY.instructions });

  it('takes the keyboard, moves by arrows, and applies on Enter as one History step', () => {
    const steps = store().history.undoStack.length;
    expect(document.activeElement).toBe(box());
    fireEvent.keyDown(box(), { key: 'ArrowRight' });
    fireEvent.keyDown(box(), { key: 'ArrowDown', shiftKey: true });
    expect(store().history.undoStack).toHaveLength(steps);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(store().document?.selection?.bounds).toEqual({ x: 5, y: 15, w: 6, h: 4 });
    expect(store().history.undoStack).toHaveLength(steps + 1);
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  });

  it('leaves the selection and History alone on Escape', () => {
    const before = store().document?.selection;
    const steps = store().history.undoStack.length;
    fireEvent.keyDown(box(), { key: 'ArrowLeft' });
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(store().document?.selection).toBe(before);
    expect(store().history.undoStack).toHaveLength(steps);
    expect(screen.queryByRole('group', { name: COPY.instructions })).toBeNull();
  });

  it('refuses to apply an outline that is off the photo, and says so', () => {
    for (let press = 0; press < 3; press += 1) fireEvent.keyDown(box(), { key: 'ArrowLeft', shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(screen.getByText(COPY.outside)).toBeTruthy();
    expect(store().document?.selection?.bounds).toEqual({ x: 4, y: 5, w: 6, h: 4 });
  });

  it('ends when the selection it describes is gone', () => {
    act(() => store().selectNone());
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  });

  it('is closed by Undo before the edit made ahead of it', () => {
    const before = store().document?.selection;
    const steps = store().history.undoStack.length;
    fireEvent.keyDown(box(), { key: 'ArrowRight' });
    expect(canvasDraftUndoLabel()).toBe(COPY.title);
    act(() => { expect(undoCanvasDraft()).toBe(true); });
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
    expect(canvasDraftUndoLabel()).toBeNull();
    expect(undoCanvasDraft()).toBe(false);
    expect(store().document?.selection).toBe(before);
    expect(store().history.undoStack).toHaveLength(steps);
  });

  it('stays open while Undo takes back an edit made under it', () => {
    fireEvent.keyDown(box(), { key: 'ArrowRight' });
    act(() => store().addGuide('horizontal', 5));
    expect(canvasDraftUndoLabel()).toBeNull();
    expect(undoCanvasDraft()).toBe(false);
    act(() => store().undo());
    expect(box()).toBeTruthy();
    act(() => { expect(undoCanvasDraft()).toBe(true); });
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  });

  it('comes back on Redo where it was, and a new edit in between clears that', () => {
    fireEvent.keyDown(box(), { key: 'ArrowRight', shiftKey: true });
    act(() => { undoCanvasDraft(); });
    expect(canvasDraftRedoLabel()).toBe(COPY.title);
    act(() => { expect(redoCanvasDraft()).toBe(true); });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(store().document?.selection?.bounds).toEqual({ x: 14, y: 5, w: 6, h: 4 });
    act(() => openTransformSelection());
    act(() => { undoCanvasDraft(); });
    act(() => store().addGuide('horizontal', 5));
    expect([canvasDraftRedoLabel(), redoCanvasDraft()]).toEqual([null, false]);
  });

  it('is not made newer than an edit by a drag that Escape took back', () => {
    const drag = (type: string, clientX: number) => fireEvent(box(), Object.assign(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 7, buttons: 1 }), { pointerId: 1, pointerType: 'mouse' }));
    act(() => store().setViewport({ zoom: 1, panX: 0, panY: 0 }));
    box().setPointerCapture = () => undefined;
    act(() => store().addGuide('horizontal', 5));
    drag('pointerdown', 7);
    drag('pointermove', 9);
    expect(canvasDraftUndoLabel()).toBe(COPY.title);
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(canvasDraftUndoLabel()).toBeNull();
    expect(undoCanvasDraft()).toBe(false);
    expect(box()).toBeTruthy();
  });

  it('goes before the older points of a path left unfinished under it', () => {
    act(() => store().selectNone());
    act(() => store().undo());
    let points: unknown[] = [{}];
    const path = () => (points.length ? { kind: 'pen', label: 'Path point', points } : null);
    const release = registerCanvasDraftUndo({ read: path, stepBack: () => { points = []; } });
    noteCanvasDraft(path());
    act(() => openTransformSelection());
    expect(canvasDraftUndoLabel()).toBe(COPY.title);
    act(() => { undoCanvasDraft(); });
    expect(points).toHaveLength(1);
    expect(canvasDraftUndoLabel()).toBe('Path point');
    act(() => { undoCanvasDraft(); });
    expect(points).toHaveLength(0);
    release();
  });

  it('leaves the Undo, Redo and palette keys to the editor and keeps every other key', () => {
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => heard.push(event.key);
    window.addEventListener('keydown', listen);
    fireEvent.keyDown(box(), { key: 'z', metaKey: true });
    fireEvent.keyDown(box(), { key: 'k', metaKey: true });
    fireEvent.keyDown(box(), { key: 'y', ctrlKey: true });
    fireEvent.keyDown(box(), { key: '5' });
    window.removeEventListener('keydown', listen);
    expect(heard).toEqual(['z', 'k', 'y']);
  });
});
