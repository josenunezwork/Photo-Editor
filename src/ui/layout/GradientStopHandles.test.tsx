// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GradientStop } from '@/model/EditorValueTypes';

import { GradientStopHandles } from './GradientStopHandles';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

const stops: GradientStop[] = [
  { color: '#000000', id: 'a', offset: 0, opacity: 1 },
  { color: '#ff0000', id: 'b', offset: 0.5, opacity: 1 },
  { color: '#ffffff', id: 'c', offset: 1, opacity: 1 },
];
const pointer = (target: Element, type: string, clientX: number) =>
  fireEvent(target, Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX }), { pointerId: 1 }));

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 24));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup() {
  const onMove = vi.fn();
  const onRemove = vi.fn();
  render(<GradientStopHandles onMove={onMove} onRemove={onRemove} stops={stops} />);
  return { handle: screen.getByRole('slider', { name: toolOptionsBarCopy.gradientStopPosition(2) }), onMove, onRemove };
}

it('drags a stop from where it was grabbed, holds it on the ramp, and puts it back when the drag is cancelled', () => {
  const { handle, onMove } = setup();
  pointer(handle, 'pointerdown', 104);
  pointer(handle, 'pointermove', 124);
  expect(onMove).toHaveBeenLastCalledWith('b', 0.6);
  pointer(handle, 'pointermove', 900);
  expect(onMove).toHaveBeenLastCalledWith('b', 1);
  pointer(handle, 'pointercancel', 900);
  expect(onMove).toHaveBeenLastCalledWith('b', 0.5);
  onMove.mockClear();
  pointer(handle, 'pointermove', 20);
  expect(onMove).not.toHaveBeenCalled();
});

it('moves and removes a stop from the keyboard', () => {
  const { handle, onMove, onRemove } = setup();
  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  expect(onMove).toHaveBeenLastCalledWith('b', 0.51);
  fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });
  expect(onMove).toHaveBeenLastCalledWith('b', 0.4);
  fireEvent.keyDown(handle, { key: 'Delete' });
  expect(onRemove).toHaveBeenCalledWith('b');
});
