// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProjectMethodReviewMoreMenu, type ProjectMethodReviewMoreItem } from './ProjectMethodReviewMoreMenu';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

afterEach(cleanup);

const item = (over: Partial<ProjectMethodReviewMoreItem>): ProjectMethodReviewMoreItem => ({
  key: 'k', label: 'Do It', hook: { 'data-test-item': 'true' }, onSelect: () => {}, ...over,
});
const open = async (items: readonly ProjectMethodReviewMoreItem[], role: 'menuitem' | 'menuitemcheckbox' = 'menuitem') => {
  render(<ProjectMethodReviewMoreMenu items={items} />);
  fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' });
  return screen.findByRole(role, { name: 'Do It' });
};
const description = (element: HTMLElement) => document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

it('gives a checkbox item its reason the same way', async () => {
  const menuItem = await open([item({ checked: false, disabled: true, disabledReason: 'Wait for it' })], 'menuitemcheckbox');
  expect(description(menuItem)).toBe('Wait for it');
});
