// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskLook } from '@/lib/automation/askFace/askFace';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { ASK_STAGE, askStageSeat, canvasFitMargins, CANVAS_SEAT_GAP } from '@/lib/shell/canvasFitInsets';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { FIT_MARGIN } from '@/state/slices/viewportSlice';

import { AskBefore, AskDoubt } from './AskParts';
import { changedPlace, closeView } from './changedPlace';
import { useQuietStage } from './oneAsk';

const look = (width: number, height: number, paint?: (x: number, y: number) => boolean): AskLook => {
  const data = new Uint8ClampedArray(width * height * 4).fill(200);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (paint?.(x, y)) data[(y * width + x) * 4] = 20;
  return { width, height, data };
};
const isQuiet = (): boolean => useProgramBoxWindow.getState().isQuiet;

beforeEach(() => { useEditorStore.setState({ activeTool: 'move', selectedEffectId: null, showPanels: true }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('the photo is as large with Ask under it as without', () => {
  const canvas = { left: 0, right: 1100, top: 0, bottom: 760 }, seat = askStageSeat(canvas, 0, [])!;
  const { bottom, top } = canvasFitMargins({ width: 1100, height: 760, dpr: 1, fitInsets: { top: ASK_STAGE.top, bottom: seat.bottom + ASK_STAGE.height + CANVAS_SEAT_GAP, isExact: true } }, FIT_MARGIN);
  expect(top + bottom).toBe(2 * FIT_MARGIN);
});

it('lights a place only where something small changed', () => {
  const before = look(100, 100), photo = { width: 1000, height: 1000 };
  expect(changedPlace(before, look(100, 100, (x, y) => x >= 10 && x < 20 && y >= 30 && y < 35), photo)).toEqual({ left: 100, top: 300, width: 100, height: 50 });
  expect(changedPlace(before, look(100, 100), photo)).toBeNull();
  expect(changedPlace(before, look(100, 100, () => true), photo)).toBeNull();
  expect(changedPlace(before, look(100, 80, x => x < 5), photo)).toBeNull();
});

it.each([[{ left: 0, top: 0, width: 20, height: 20 }], [{ left: 950, top: 980, width: 50, height: 20 }], [{ left: 0, top: 0, width: 1000, height: 1000 }]])('a close view never leaves the photo: %o', (box) => {
  const { height, width, x, y } = closeView(look(400, 400), box, { width: 1000 });
  expect([x >= 0, y >= 0, x + width <= 400, y + height <= 400]).toEqual([true, true, true, true]);
});

it('says an amount only where the app can hold it to one', () => {
  const { billed, key, plan, unknown } = ASK_WAY_COPY.most;
  expect(key).toContain('$1');
  for (const words of [billed, plan, unknown]) expect(words).not.toMatch(/\$|\d/u);
  for (const words of [billed, unknown]) expect(words).toMatch(/cannot hold it to an amount/u);
  expect(plan).toMatch(/may cost money/u);
});

it('the panels stand aside with the bar and come back with its end, by a press, or when one is asked for', () => {
  const { rerender, unmount } = renderHook(({ on }: { on: boolean }) => { useQuietStage(on); }, { initialProps: { on: true } });
  expect(isQuiet()).toBe(true);
  act(() => { useEditorStore.getState().togglePanels(); });
  expect([isQuiet(), useEditorStore.getState().showPanels]).toEqual([false, true]);
  rerender({ on: false }); rerender({ on: true });
  expect(isQuiet()).toBe(true);
  act(() => { useEditorStore.setState({ activeTool: 'brush' }); });
  expect(isQuiet()).toBe(false);
  rerender({ on: false }); rerender({ on: true });
  act(() => { useEditorStore.setState({ selectedEffectId: 'one-more-sharpen' }); });
  expect(isQuiet()).toBe(false);
  rerender({ on: false }); rerender({ on: true });
  unmount();
  expect(isQuiet()).toBe(false);
});

it('Fix It is never in reach without what it sends: the line stands right over it, and nothing scrolls one away from the other', () => {
  render(<AskDoubt goes="sends your words to Claude." onFine={vi.fn()} onMend={vi.fn()} why="An edge is rough."><p>A close view</p></AskDoubt>);
  const press = screen.getByRole('button', { name: 'Fix It' }), line = screen.getByText(/sends your words to Claude/u), foot = press.parentElement!.parentElement!;
  expect(line.parentElement).toBe(foot);
  expect(line.compareDocumentPosition(press) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(foot.contains(screen.getByText('An edge is rough.')) || foot.contains(screen.getByText('A close view'))).toBe(false);
});

it('the options stay while something is under way that only they can end', () => {
  useEditorStore.setState({ activeTool: 'crop' });
  renderHook(() => { useQuietStage(true); });
  expect(isQuiet()).toBe(false);
});

it('B shows the photo as it was, and is a letter in a field, and nothing behind the Hub, in a menu or under a window', () => {
  const onChange = vi.fn();
  render(<><AskBefore onChange={onChange} shows={false} /><input aria-label="Words" /></>);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'b' });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: 'b' });
  expect(onChange).toHaveBeenLastCalledWith(true);
  cleanup(); onChange.mockClear();
  render(<div ref={behind => behind?.setAttribute('inert', '')}><AskBefore onChange={onChange} shows={false} /></div>);
  fireEvent.keyDown(document.body, { key: 'b' });
  expect(onChange).not.toHaveBeenCalled();
  cleanup();
  const at = render(<><AskBefore onChange={onChange} shows={false} /><div role="menu"><button role="menuitem" type="button">Blur</button></div></>);
  fireEvent.keyDown(at.getByRole('menuitem'), { key: 'b' });
  at.rerender(<><AskBefore onChange={onChange} shows={false} /><div aria-modal="true" role="dialog" /></>);
  fireEvent.keyDown(document.body, { key: 'b' });
  expect(onChange).not.toHaveBeenCalled();
});
