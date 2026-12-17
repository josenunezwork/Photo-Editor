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

it('shows a disabled item\'s reason in place of its help and describes the item with it', async () => {
  const menuItem = await open([item({ help: 'Some help', disabled: true, disabledReason: 'Wait for it' })]);
  expect(menuItem.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByText('Wait for it')).toBeTruthy();
  expect(screen.queryByText('Some help')).toBeNull();
  expect(description(menuItem)).toBe('Wait for it');
});

it('renders a disabled item without a reason as before', async () => {
  const menuItem = await open([item({ disabled: true })]);
  expect(menuItem.getAttribute('aria-disabled')).toBe('true');
  expect(menuItem.getAttribute('aria-describedby')).toBeNull();
  expect(menuItem.textContent).toBe('Do It');
});

it('shows help, not the reason, on an enabled item', async () => {
  const menuItem = await open([item({ help: 'Some help', disabledReason: 'Wait for it' })]);
  expect(menuItem.getAttribute('aria-disabled')).toBeNull();
  expect(screen.queryByText('Wait for it')).toBeNull();
  expect(description(menuItem)).toBe('Some help');
});

it('gives a checkbox item its reason the same way', async () => {
  const menuItem = await open([item({ checked: false, disabled: true, disabledReason: 'Wait for it' })], 'menuitemcheckbox');
  expect(description(menuItem)).toBe('Wait for it');
});
