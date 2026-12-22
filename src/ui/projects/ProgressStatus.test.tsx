// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProgressStatus } from './ProgressStatus';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const line = (done: number, phase: string | null = 'adding') => <ProgressStatus data-drawn="true" done={done} phase={phase} text={`${done.toString()} of 100`} total={100} />;
const drawn = () => document.querySelector('[data-drawn]')!;
const spoken = () => screen.getByRole('status').textContent;

it('draws every tick but speaks the start, each quarter, and otherwise one count per five seconds', () => {
  const { rerender } = render(line(1));
  expect(spoken()).toBe('1 of 100');
  for (const done of [2, 3, 4]) rerender(line(done));
  expect(drawn().textContent).toBe('4 of 100');
  expect(drawn().getAttribute('aria-hidden')).toBe('true');
  expect(spoken()).toBe('1 of 100');
  rerender(line(25));
  expect(spoken()).toBe('25 of 100');
  rerender(line(26));
  expect(spoken()).toBe('25 of 100');
  act(() => { vi.advanceTimersByTime(5_100); });
  expect(spoken()).toBe('26 of 100');
});

it('speaks a new step, and every change once nothing is counting, at once', () => {
  const { rerender } = render(line(1));
  rerender(line(2, 'stopping'));
  expect(spoken()).toBe('2 of 100');
  rerender(line(3, null));
  expect(spoken()).toBe('3 of 100');
  rerender(line(4, null));
  expect(spoken()).toBe('4 of 100');
});
