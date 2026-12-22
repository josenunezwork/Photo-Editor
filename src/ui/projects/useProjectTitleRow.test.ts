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

it('folds Export into the menu before the row wraps, and unfolds it when there is room again', () => {
  // The project page at 1280 wide with Ask open: 606 px, 393 px of controls, 146 of them Export Photos….
  expect(projectTitleRowLayout(606, 393, 146)).toBe('folded');
  expect(projectTitleRowLayout(606, 393)).toBe('stacked');
  expect(projectTitleRowLayout(681, 393, 146)).toBe('full');
  expect(projectTitleRowLayout(500, 393, 146)).toBe('stacked');
});
