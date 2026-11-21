import { expect, it } from 'vitest';
import { projectTitleRowLayout } from './useProjectTitleRow';

it.each([
  [900, 'full'],
  [728, 'full'],
  [727, 'stacked'],
  [440, 'stacked'],
  [290, 'stacked'],
] as const)('chooses the title row layout for %i available pixels', (width, expected) => {
  expect(projectTitleRowLayout(width, 440)).toBe(expected);
});

it('makes room for the engine status and Continue when those controls are present', () => {
  expect(projectTitleRowLayout(800, 440)).toBe('full');
  expect(projectTitleRowLayout(800, 548)).toBe('stacked');
  expect(projectTitleRowLayout(900, 648)).toBe('stacked');
});
