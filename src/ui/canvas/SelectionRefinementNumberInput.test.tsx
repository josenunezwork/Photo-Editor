// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SELECTION_REFINEMENT_COPY as COPY } from './selectionRefinementCopy';
import { SelectionRefinementNumberInput } from './SelectionRefinementNumberInput';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
  // jsdom ships no PointerEvent; without one fireEvent drops `clientX`.
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  const onCommit = vi.fn();
  const onSubmit = vi.fn();
  // The refinement visit closes on an Escape nobody handled (SelectionRefinementMount).
  const visitEscape = vi.fn((event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) event.preventDefault(); });
  const view = render(<div onKeyDown={(event) => visitEscape(event.nativeEvent)}><SelectionRefinementNumberInput onCommit={onCommit} onSubmit={onSubmit} value={8} /></div>);
  const input = view.container.querySelector('input') as HTMLInputElement;
  return { grip: screen.getByText(COPY.radius), input, onCommit, onSubmit, visitEscape };
}

it('drags the radius label to re-preview the radius and leaves it where the drag ends', () => {
  const { grip, input, onCommit } = setup();
  expect(grip.hasAttribute('data-scrub-label')).toBe(true);
  fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(grip, { clientX: 120, pointerId: 1 });
  expect(input.value).toBe('13');
  fireEvent.pointerUp(grip, { clientX: 120, pointerId: 1 });
  expect(onCommit).toHaveBeenLastCalledWith(13);
});

it('Escape during a drag puts the radius back without closing the refinement visit', () => {
  const { grip, onCommit, visitEscape } = setup();
  fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(grip, { clientX: 160, pointerId: 1 });
  expect(onCommit).toHaveBeenLastCalledWith(23);
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(grip, { clientX: 160, pointerId: 1 });
  expect(onCommit).toHaveBeenLastCalledWith(8);
  // The field's own Escape claims the key, so the visit's Escape handler sees it already handled.
  expect(visitEscape.mock.calls.every(([event]) => event.defaultPrevented)).toBe(true);
});

it('Escape after typing puts the radius back and claims the key', () => {
  const { input, onCommit, visitEscape } = setup();
  input.focus();
  fireEvent.change(input, { target: { value: '12' } });
  expect(onCommit).toHaveBeenLastCalledWith(12);
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(onCommit).toHaveBeenLastCalledWith(8);
  expect(visitEscape.mock.calls.every(([event]) => event.defaultPrevented)).toBe(true);
});

it('names the maximum when a typed radius is clamped, and clears it on the next in-range value', () => {
  const { input, onCommit } = setup();
  fireEvent.change(input, { target: { value: '5000' } });
  expect(onCommit).toHaveBeenLastCalledWith(1024);
  expect(screen.getByRole('status').textContent).toBe(COPY.radiusClamped(5000, 1024));
  fireEvent.change(input, { target: { value: '50' } });
  expect(screen.queryByRole('status')).toBeNull();
});

it('reads arithmetic in the radius on Enter and commits the result', () => {
  const { input, onCommit } = setup();
  input.focus();
  fireEvent.change(input, { target: { value: '100+20' } });
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommit).toHaveBeenLastCalledWith(120);
});

it('still steps the radius with the arrow keys now that the field types as text', () => {
  const { input, onCommit } = setup();
  input.focus();
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(onCommit).toHaveBeenLastCalledWith(9);
  fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
  expect(onCommit).toHaveBeenLastCalledWith(0);
});

it('Alt+Arrow steps the whole-pixel radius by one pixel instead of rounding back to where it was', () => {
  const { input, onCommit } = setup();
  input.focus();
  fireEvent.keyDown(input, { key: 'ArrowUp', altKey: true });
  expect(onCommit).toHaveBeenLastCalledWith(9);
  fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true });
  expect(onCommit).toHaveBeenLastCalledWith(8);
});

it('Enter with nothing new to commit asks to apply, once', () => {
  const { input, onCommit, onSubmit } = setup();
  input.focus();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledOnce();
  expect(onCommit).not.toHaveBeenCalled();
});

it('Enter commits a new radius without applying, and never applies a rejected expression', () => {
  const { input, onCommit, onSubmit } = setup();
  input.focus();
  fireEvent.change(input, { target: { value: '100+20' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onCommit).toHaveBeenLastCalledWith(120);
  fireEvent.change(input, { target: { value: '8+' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSubmit).not.toHaveBeenCalled();
});
