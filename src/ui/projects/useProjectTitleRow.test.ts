import { expect, it } from 'vitest';
import { projectTitleRowLayout } from './useProjectTitleRow';

it.each([
  [900, 'full'],
  [560, 'full'],
  [559, 'continue-in-options'],
  [440, 'continue-in-options'],
  [439, 'icon-import'],
] as const)('chooses the title row layout for %i available pixels', (width, expected) => {
  expect(projectTitleRowLayout(width, 440, 120)).toBe(expected);
});

it('goes directly to the import icon when there is no Continue action to move', () => {
  expect(projectTitleRowLayout(440, 440, 0)).toBe('full');
  expect(projectTitleRowLayout(439, 440, 0)).toBe('icon-import');
});
