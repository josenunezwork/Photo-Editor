// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { ProjectMethodRunningReasons, ProjectMethodRunningSplit } from './ProjectMethodRunningTally';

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

it('carries the run progress semantics on the split bar', () => {
  const { getByRole } = render(<ProjectMethodRunningSplit {...props} />);
  const bar = getByRole('progressbar', { name: COPY.progressLabel });
  expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemin'), bar.getAttribute('aria-valuemax')]).toEqual(['15', '0', '50']);
});

it('shows retried only as a legend item, not a segment', () => {
  const { container } = render(<ProjectMethodRunningSplit {...props} retried={2} />);
  expect(container.querySelectorAll('[data-project-method-running-segment]')).toHaveLength(3);
  expect(container.querySelector('[data-project-method-running-legend]')!.textContent).toContain('Retried (2)');
});

it('caps and keeps the order of reason rows, scaling bars to the largest', () => {
  const holdReasons = ['a', 'b', 'c', 'd', 'e'].map((key, index) => ({ key, title: `Reason ${key}`, count: 20 - index * 5 }));
  const { container } = render(<ProjectMethodRunningReasons holdReasons={holdReasons} />);
  const rows = [...container.querySelectorAll('[data-project-method-running-reason]')];
  expect(rows.map(row => row.getAttribute('data-project-method-running-reason'))).toEqual(['a', 'b', 'c', 'd']);
  const bars = [...container.querySelectorAll<HTMLElement>('[data-project-method-running-reason-bar]')];
  expect(bars.map(bar => bar.style.transform)).toEqual(['scaleX(1)', 'scaleX(0.75)', 'scaleX(0.5)', 'scaleX(0.25)']);
});

it('has no transition under reduced motion', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
  const holdReasons = [{ key: 'a', title: 'A', count: 3 }];
  const { container } = render(<><ProjectMethodRunningSplit {...props} /><ProjectMethodRunningReasons holdReasons={holdReasons} /></>);
  expect(container.querySelector<HTMLElement>('[data-project-method-running-segment="ready"]')!.style.transition).toBe('none');
  expect(container.querySelector<HTMLElement>('[data-project-method-running-reason-bar]')!.style.transition).toBe('none');
});
