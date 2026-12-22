// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectPhotoContextMenu } from './ProjectPhotoContextMenu';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

afterEach(cleanup);
it('offers Rename on a photo right-click and activates it from the keyboard', async () => {
  const user = userEvent.setup();
  const rename = vi.fn();
  render(<ProjectPhotoContextMenu disabled={false} onRename={rename}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(await screen.findByRole('menuitem', { name: COPY.renameMenuOne })).toBeTruthy();
  expect(rename).not.toHaveBeenCalled();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(rename).toHaveBeenCalledOnce();
});

it('says Photos when the rename covers a selection', async () => {
  const user = userEvent.setup();
  render(<ProjectPhotoContextMenu disabled={false} many onRename={vi.fn()}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(await screen.findByRole('menuitem', { name: COPY.renameMenu })).toBeTruthy();
});

it('does not expose Rename while project work is running', async () => {
  const user = userEvent.setup();
  const rename = vi.fn();
  render(<ProjectPhotoContextMenu disabled onRename={rename}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(screen.queryByRole('menuitem')).toBeNull();
  expect(rename).not.toHaveBeenCalled();
});

function renderFull(disabled = false, canOpen = true) {
  const handlers = { open: vi.fn(), flag: vi.fn(), rate: vi.fn(), rename: vi.fn(), remove: vi.fn() };
  render(<ProjectPhotoContextMenu disabled={disabled} canOpen={canOpen} onOpen={handlers.open} onFlag={handlers.flag} onRate={handlers.rate}
    onRename={handlers.rename} onRemove={handlers.remove}><button>Photo</button></ProjectPhotoContextMenu>);
  return handlers;
}

it('offers the review actions in order, with hints only for keys the grid has', async () => {
  const user = userEvent.setup();
  renderFull();
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  const items = await screen.findAllByRole('menuitem');
  expect(items.map(item => item.textContent)).toEqual([
    COPY.menu.open + 'Enter', COPY.menu.pick + 'P', COPY.menu.reject + 'X', COPY.menu.clearFlag + 'U', COPY.menu.rating,
    COPY.renameMenuOne + 'F2', COPY.menu.remove,
  ]);
});

it.each([
  ['open', COPY.menu.open, [] as unknown[]],
  ['flag', COPY.menu.pick, ['pick']],
  ['flag', COPY.menu.reject, ['reject']],
  ['flag', COPY.menu.clearFlag, [null]],
  ['rename', COPY.renameMenuOne, []],
  ['remove', COPY.menu.remove, []],
] as const)('calls %s for %s', async (handler, name, args) => {
  const user = userEvent.setup();
  const handlers = renderFull();
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  await user.click(await screen.findByRole('menuitem', { name: new RegExp('^' + name) }));
  expect(handlers[handler]).toHaveBeenCalledOnce();
  expect(handlers[handler]).toHaveBeenCalledWith(...args);
  for (const [other, fn] of Object.entries(handlers)) if (other !== handler) expect(fn).not.toHaveBeenCalled();
});

it('rates 0-5 from the Rating submenu, where No Rating clears', async () => {
  const user = userEvent.setup();
  const handlers = renderFull();
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  await user.click(await screen.findByRole('menuitem', { name: COPY.menu.rating }));
  const sub = await screen.findAllByRole('menuitem', { name: /Star|No Rating/u });
  expect(sub.map(item => item.textContent)).toEqual([COPY.menu.noRating + '0', ...[1, 2, 3, 4, 5].map(n => COPY.menu.stars(n) + n.toString())]);
  // Radix closes a submenu when the pointer crosses back over its trigger, which jsdom's pointer path does; click directly.
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp('^' + COPY.menu.stars(3)) }));
  expect(handlers.rate).toHaveBeenCalledWith(3);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  await user.click(await screen.findByRole('menuitem', { name: COPY.menu.rating }));
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp('^' + COPY.menu.noRating) }));
  expect(handlers.rate).toHaveBeenLastCalledWith(null);
});

it('sets Remove apart from the other rows, in the danger colour', async () => {
  const user = userEvent.setup();
  render(<ProjectPhotoContextMenu disabled={false} many onRename={vi.fn()} onRemove={vi.fn()}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  const remove = await screen.findByRole('menuitem', { name: COPY.menu.remove });
  expect(remove.className).toContain('text-ai-error-raised');
  expect(remove.previousElementSibling?.getAttribute('role')).toBe('separator');
  expect(screen.getByRole('menuitem', { name: COPY.renameMenu }).className).not.toContain('text-ai-error-raised');
});

it('disables Open for a photo that cannot open', async () => {
  const user = userEvent.setup();
  const handlers = renderFull(false, false);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  const open = await screen.findByRole('menuitem', { name: new RegExp('^' + COPY.menu.open) });
  expect(open.getAttribute('aria-disabled')).toBe('true');
  await user.click(open);
  expect(handlers.open).not.toHaveBeenCalled();
});

it('exposes nothing while project work is running', async () => {
  const user = userEvent.setup();
  const handlers = renderFull(true);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(screen.queryByRole('menu')).toBeNull();
  for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
});

it('renders only Rename when only onRename is given (the product families grid)', async () => {
  const user = userEvent.setup();
  render(<ProjectPhotoContextMenu disabled={false} onRename={vi.fn()}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  const items = await screen.findAllByRole('menuitem');
  expect(items.map(item => item.textContent)).toEqual([COPY.renameMenuOne + 'F2']);
  // No row can carry a mark here, so none keeps a column for one.
  expect(items[0]!.querySelector('.w-3\\.5')).toBeNull();
});

it('offers Photo Info for one photo and not for a selection', async () => {
  const user = userEvent.setup();
  const info = vi.fn();
  const menu = (many: boolean) => <ProjectPhotoContextMenu disabled={false} many={many} onInfo={info} onRename={vi.fn()}><button>Photo</button></ProjectPhotoContextMenu>;
  const view = render(menu(false));
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  const row = await screen.findByRole('menuitem', { name: /Photo Info/ });
  expect(row.textContent).toBe(COPY.menu.info + 'I');
  await user.click(row);
  expect(info).toHaveBeenCalledOnce();
  view.rerender(menu(true));
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(await screen.findByRole('menuitem', { name: /Rename Photos/ })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: /Photo Info/ })).toBeNull();
});

it.each([[true, 'Space'], [false, null]])('names Space beside Quick Look only while Space opens it (%s)', async (opens, key) => {
  const user = userEvent.setup();
  render(<ProjectPhotoContextMenu disabled={false} onRename={vi.fn()} onOpen={vi.fn()} onQuickLook={vi.fn()} quickLookKey={opens}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  const row = await screen.findByRole('menuitem', { name: name => name.startsWith(COPY.quickLook) });
  expect(row.textContent).toBe(COPY.quickLook + (key ?? ''));
});
