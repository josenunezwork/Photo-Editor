// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProjectMethodUncoveredSizeGroups } from './ProjectMethodSizeGroups';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(cleanup);

const donor = { donorName: 'White, 26% margin', donorSize: { width: 1600, height: 977 } };

it('says which size is the photos and which is the result when a group\u2019s two sizes differ', () => {
  render(<ProjectMethodUncoveredSizeGroups {...donor} documentById={new Map()} onStartGroup={() => undefined}
    groups={[{ displaySize: { width: 1600, height: 1550 }, size: { width: 1400, height: 1550 }, photoIds: ['a', 'b', 'c', 'd'] }]} />);
  const hint = screen.getByText(COPY.unmatchedSizeGroupHint(donor.donorName, 1400, 1550, { width: 1600, height: 1550 }));
  // The line above names the photos' size; this one must not offer a second size as if it were theirs.
  expect(screen.getByText(COPY.mixedSizesGroupSummary(4, 1600, 1550))).toBeTruthy();
  expect(hint.textContent).toContain('Results will be 1400 × 1550 px.');
  expect(hint.textContent).not.toContain('at 1400');
  // The group card is a raised panel, so its button lifts above it instead of sinking to the field fill.
  const start = screen.getByRole('button', { name: COPY.applyLookToLarger(4) });
  expect(start.className).toContain('--control-button-fill-on-panel');
  expect(start.className).not.toMatch(/\bbg-input\b/u);
});

it('keeps the one-size sentence when the photos and the result share a size', () => {
  render(<ProjectMethodUncoveredSizeGroups {...donor} documentById={new Map()} onStartGroup={() => undefined}
    groups={[{ displaySize: { width: 1800, height: 1550 }, size: { width: 1800, height: 1550 }, photoIds: ['a', 'b', 'c'] }]} />);
  const hint = screen.getByText(COPY.unmatchedSizeGroupHint(donor.donorName, 1800, 1550));
  expect(hint.textContent).toContain('at 1800 × 1550 px.');
  expect(hint.textContent).not.toContain('Results will be');
});
