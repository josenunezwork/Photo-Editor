// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSelectionAnnouncer, SELECTION_SPOKEN_AFTER_MS } from './ProjectSelectionAnnouncer';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const spoken = () => screen.getByRole('status').textContent;
const settle = () => act(() => { vi.advanceTimersByTime(SELECTION_SPOKEN_AFTER_MS); });

it('speaks a growing selection once, when it holds still', () => {
  const view = render(<ProjectSelectionAnnouncer hidden={0} total={0} />);
  for (const total of [1, 2, 3, 4]) {
    view.rerender(<ProjectSelectionAnnouncer hidden={0} total={total} />);
    act(() => { vi.advanceTimersByTime(SELECTION_SPOKEN_AFTER_MS / 2); });
    expect(spoken()).toBe('');
  }
  settle();
  expect(spoken()).toBe('4 selected');
});

it('leaves one photo picked alone to its own tile, and says when several are cleared', () => {
  const view = render(<ProjectSelectionAnnouncer hidden={0} total={0} />);
  const select = (total: number) => { view.rerender(<ProjectSelectionAnnouncer hidden={0} total={total} />); settle(); };
  select(1);
  expect(spoken()).toBe('');
  select(0);
  expect(spoken()).toBe('');
  select(3);
  expect(spoken()).toBe('3 selected');
  select(1);
  expect(spoken()).toBe('1 selected');
  select(2);
  select(0);
  expect(spoken()).toBe('Selection cleared');
});
