// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { pickTool } from '@/test/pickTool';
import { TooltipProvider } from '@/ui/primitives';

import { ToolHint } from './ToolHint';
import { useToolHintMemory } from './toolHintMemory';
import { toolHintPlace } from './toolHintPlace';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); useToolHintMemory.setState({ off: false, learned: [] }); });

it('clears the Hints off card at once when Show hints is switched back on elsewhere', () => {
  pickTool('brush');
  render(<TooltipProvider><section aria-label="Canvas" id="canvas-workspace"><ToolHint /></section></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Hints off' }));
  expect(screen.getByRole('note', { name: 'Hints' }).getAttribute('data-tool-hint')).toBe('off');
  act(() => { useToolHintMemory.getState().setOff(false); });
  expect(screen.getByRole('note', { name: 'Brush hint' }).getAttribute('data-tool-hint')).toBe('brush');
});

it('counts a loop that ends where it began as drawn, and a press that never moved as nothing', () => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent { readonly pointerId = 1; });
  pickTool('lasso');
  render(<TooltipProvider><section aria-label="Canvas" id="canvas-workspace"><ToolHint /></section></TooltipProvider>);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  const at = (x: number, y: number) => ({ button: 0, clientX: x, clientY: y });
  fireEvent.pointerDown(canvas, at(100, 100));
  fireEvent.pointerUp(canvas, at(100, 100));
  expect(useToolHintMemory.getState().learned).toEqual([]);
  fireEvent.pointerDown(canvas, at(100, 100));
  fireEvent.pointerMove(canvas, at(180, 160));
  fireEvent.pointerUp(canvas, at(100, 100));
  expect(useToolHintMemory.getState().learned).toEqual(['lasso']);
});

it('takes the other end of the strip only where the photo and what is worked on lie under it', () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const seats = { left: box(12, 8, 468, 48), right: box(628, 8, 1084, 48) };
  const atFit = box(61, 56, 1036, 706), zoomed = box(-300, -300, 2000, 1300);
  const hand = box(170, 40, 226, 96), other = box(700, 0, 760, 60);
  expect(toolHintPlace('left', seats, atFit, [hand])).toEqual({ end: 'left', overPhoto: false });
  expect(toolHintPlace('left', seats, zoomed, [hand])).toEqual({ end: 'right', overPhoto: true });
  // It does not run back as soon as the hand goes on.
  expect(toolHintPlace('right', seats, zoomed, [])).toEqual({ end: 'right', overPhoto: true });
  expect(toolHintPlace('left', seats, zoomed, [hand, other])).toEqual({ end: 'left', overPhoto: true });
});
