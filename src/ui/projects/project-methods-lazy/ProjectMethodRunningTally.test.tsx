// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectMethodRunningSplit } from './ProjectMethodRunningTally';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const props = { completed: 15, total: 50, ready: 10, needsCheck: 5, retried: 0, remaining: 35 };
const grow = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`[data-project-method-running-segment="${key}"]`)?.style.flexGrow;

it('gives each segment its count as flex-grow and leaves zero segments out', () => {
  const { container, rerender } = render(<ProjectMethodRunningSplit {...props} />);
  expect([grow(container, 'ready'), grow(container, 'needsCheck'), grow(container, 'remaining')]).toEqual(['10', '5', '35']);
  rerender(<ProjectMethodRunningSplit {...props} needsCheck={0} remaining={0} />);
  expect(grow(container, 'ready')).toBe('10');
  expect(container.querySelector('[data-project-method-running-segment="needsCheck"]')).toBeNull();
  expect(container.querySelector('[data-project-method-running-segment="remaining"]')).toBeNull();
});
