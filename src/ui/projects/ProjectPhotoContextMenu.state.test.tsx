// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectPhotoContextMenu } from './ProjectPhotoContextMenu';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(cleanup);

async function open(props: { flag?: 'pick' | 'reject' | null; rating?: number | null }) {
  const user = userEvent.setup();
  const handlers = { flag: vi.fn(), rate: vi.fn() };
  render(<ProjectPhotoContextMenu disabled={false} {...props} onFlag={handlers.flag} onRate={handlers.rate} onRename={vi.fn()}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  await screen.findAllByRole('menuitem');
  return { user, handlers };
}
const row = (name: string) => screen.getByRole('menuitem', { name: new RegExp('^' + name) });
const marked = (name: string) => row(name).querySelector('[data-menu-mark="on"]') !== null;

it('marks the current flag and keeps picking set-only, like the P key', async () => {
  const { user, handlers } = await open({ flag: 'pick', rating: null });
  expect(marked(COPY.menu.pick)).toBe(true);
  expect(marked(COPY.menu.reject)).toBe(false);
  await user.click(row(COPY.menu.pick));
  expect(handlers.flag).toHaveBeenCalledExactlyOnceWith('pick');
});

it('disables Clear Flag on an unflagged photo and enables it on a flagged one', async () => {
  await open({ flag: null });
  expect(row(COPY.menu.clearFlag).hasAttribute('data-disabled')).toBe(true);
  cleanup();
  await open({ flag: 'reject' });
  expect(marked(COPY.menu.reject)).toBe(true);
  expect(row(COPY.menu.clearFlag).hasAttribute('data-disabled')).toBe(false);
});

it('shows the rating on the trigger and marks it in the submenu', async () => {
  const { user } = await open({ flag: null, rating: 4 });
  const trigger = row(COPY.menu.rating);
  expect(trigger.textContent).toContain(COPY.menu.rating + COPY.menu.ratingNow(4));
  await user.click(trigger);
  fireEvent.keyDown(trigger, { key: 'ArrowRight' });
  const four = await screen.findByRole('menuitem', { name: new RegExp('^' + COPY.menu.stars(4)) });
  expect(four.querySelector('[data-menu-mark="on"]')).not.toBeNull();
  expect(screen.getByRole('menuitem', { name: new RegExp('^' + COPY.menu.stars(3)) }).querySelector('[data-menu-mark="on"]')).toBeNull();
  expect(screen.getByRole('menuitem', { name: new RegExp('^' + COPY.menu.noRating) }).querySelector('[data-menu-mark="on"]')).toBeNull();
});

it('marks No Rating when the photo has none, and shows nothing for an unknown (mixed) selection', async () => {
  const { user } = await open({ flag: null, rating: null });
  expect(row(COPY.menu.rating).textContent).toBe(COPY.menu.rating);
  await user.click(row(COPY.menu.rating));
  expect((await screen.findByRole('menuitem', { name: new RegExp('^' + COPY.menu.noRating) })).querySelector('[data-menu-mark="on"]')).not.toBeNull();
  cleanup();
  await open({});
  expect(document.querySelectorAll('[data-menu-mark="on"]').length).toBe(0);
  expect(row(COPY.menu.clearFlag).hasAttribute('data-disabled')).toBe(false);
});
