// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { START_HELD_AFTER_STOP_MS, useStartHeldAfterStop } from './startHeldAfterStop';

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
