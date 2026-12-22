// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { START_HELD_AFTER_STOP_MS, useHeldAfterSwap, useStartHeldAfterStop } from './startHeldAfterStop';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('holds a start only for a short while after Stop goes away', () => {
  const { result, rerender } = renderHook(({ stoppable }) => useStartHeldAfterStop(stoppable), { initialProps: { stoppable: false } });
  expect(result.current).toBe(false);
  rerender({ stoppable: true });
  expect(result.current).toBe(false);
  rerender({ stoppable: false });
  expect(result.current).toBe(true);
  act(() => { vi.advanceTimersByTime(START_HELD_AFTER_STOP_MS - 1); });
  expect(result.current).toBe(true);
  act(() => { vi.advanceTimersByTime(1); });
  expect(result.current).toBe(false);
});

it('drops the hold when another job starts', () => {
  const { result, rerender } = renderHook(({ stoppable }) => useStartHeldAfterStop(stoppable), { initialProps: { stoppable: true } });
  rerender({ stoppable: false });
  rerender({ stoppable: true });
  expect(result.current).toBe(false);
});

const swap = (first: string | null, arrivedInPlace = false) =>
  renderHook(({ meaning }) => useHeldAfterSwap(meaning, arrivedInPlace), { initialProps: { meaning: first } });
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it('holds each new meaning in turn, and never the first one', () => {
  const { result, rerender } = swap('keep');
  expect(result.current).toBe(false);
  rerender({ meaning: 'keep' });
  expect(result.current).toBe(false);
  rerender({ meaning: 'undo' });
  expect(result.current).toBe('held');
  pass(400);
  rerender({ meaning: 'redo' });
  // The second swap starts its own hold; the first one's timer does not end it.
  pass(START_HELD_AFTER_STOP_MS - 1);
  expect(result.current).toBe('held');
  pass(1);
  expect(result.current).toBe(false);
});

it('counts a short empty moment as one swap, and a long one or the same control returning as none', () => {
  const { result, rerender } = swap('stop');
  rerender({ meaning: null });
  pass(START_HELD_AFTER_STOP_MS - 100);
  rerender({ meaning: 'keep' });
  expect(result.current).toBe('held');
  pass(START_HELD_AFTER_STOP_MS);
  rerender({ meaning: null });
  pass(50);
  rerender({ meaning: 'keep' });
  expect(result.current).toBe(false);
  rerender({ meaning: null });
  pass(START_HELD_AFTER_STOP_MS);
  rerender({ meaning: 'undo' });
  expect(result.current).toBe(false);
});

it('holds a control mounted where another one stood', () => {
  const { result } = swap('undo', true);
  expect(result.current).toBe('held');
  pass(START_HELD_AFTER_STOP_MS);
  expect(result.current).toBe(false);
});
