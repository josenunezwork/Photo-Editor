// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { openTransformSelection, useTransformSelectionOpen } from '@/ui/canvas/transformSelectionState';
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

  it('takes a typed width, height and angle around the same center', () => {
    const type = (name: string, value: string) => {
      const field = screen.getByRole('spinbutton', { name });
      act(() => field.focus());
      fireEvent.change(field, { target: { value } });
      fireEvent.keyDown(field, { key: 'Enter' });
      return field;
    };
    type(COPY.width.name, '10');
    type(COPY.height.name, '2');
    expect(store().document?.selection?.bounds).toEqual({ x: 4, y: 5, w: 6, h: 4 });
    const angle = type(COPY.angle.name, '90');
    fireEvent.keyDown(angle, { key: 'Enter' });
    // 10 px long, and the enlarged edge fades over one more pixel at each end.
    expect(store().document?.selection?.bounds).toEqual({ x: 6, y: 1, w: 2, h: 12 });
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  });

  it('gives the first Escape in a field to what is typed there', () => {
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: COPY.width.name });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: '15' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(document.activeElement).toBe(box());
    expect(field.value).toBe('6');
    act(() => field.focus());
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: COPY.instructions })).toBeNull();
  });

  it('ends when the selection it describes is gone', () => {
    act(() => store().selectNone());
    expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  });
});
