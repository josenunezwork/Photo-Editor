// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
