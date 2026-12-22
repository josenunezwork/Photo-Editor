// @vitest-environment jsdom
//
// What every menu does alike, driven through the shared Dropdown and through the menus built on Radix directly.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectPhotoContextMenu } from '@/ui/projects/ProjectPhotoContextMenu';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { PROJECT_PLACEHOLDER_REFUSAL } from '@/ui/projects/refusedProjectControlCopy';

import { Dropdown, type DropdownItem } from './Dropdown';

afterEach(cleanup);

const REASON = 'Select a layer first';

async function openDropdown(items: DropdownItem[]) {
  const user = userEvent.setup();
  render(<Dropdown items={items} trigger={<button type="button">Image</button>} />);
  screen.getByRole('button', { name: 'Image' }).focus();
  await user.keyboard('{Enter}');
  await screen.findByRole('menu');
  return user;
}

it('closes one level per Escape: the submenu, then the menu, with focus on what opened each', async () => {
  const user = await openDropdown([{ label: 'Rotate', children: [{ label: 'Left' }, { label: 'Right' }] }, { label: 'Trim' }]);
  await user.keyboard('{ArrowRight}');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Left' })));

  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Left' })).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rotate' }));

  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Image' })));
});

it('reaches an unavailable row with the arrows and by typing, says why, and does nothing when chosen', async () => {
  const onSelect = vi.fn();
  const user = await openDropdown([{ label: 'Trim' }, { label: 'Flatten', disabled: true, disabledReason: REASON, onSelect }]);
  const row = screen.getByRole('menuitem', { name: `Flatten, unavailable: ${REASON}` });

  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(row);
  expect((await screen.findByRole('tooltip')).textContent).toBe(REASON);

  await user.keyboard('{Enter}');
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.getByRole('menu')).toBeTruthy();

  await user.keyboard('{Home}');
  await user.keyboard('f');
  await waitFor(() => expect(document.activeElement).toBe(row));
});

it('closes the menu on the first Escape while a reason is showing', async () => {
  const user = await openDropdown([{ label: 'Flatten', disabled: true, disabledReason: REASON }]);
  await screen.findByRole('tooltip');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
});

it('does not open an unavailable submenu from the keyboard or the pointer', async () => {
  const user = await openDropdown([{ label: 'Rotate', disabled: true, disabledReason: REASON, children: [{ label: 'Left' }] }]);
  await user.keyboard('{ArrowRight}{Enter}');
  await user.click(screen.getByRole('menuitem'));
  expect(screen.queryByRole('menuitem', { name: 'Left' })).toBeNull();
});

it('gives every row of a menu the tick column once one row can be ticked', async () => {
  await openDropdown([{ label: 'Show Rulers', checked: true, standaloneToggle: true }, { label: 'New Guide…' }]);
  expect(screen.getByRole('menuitemcheckbox').querySelector('[data-menu-mark="on"]')).not.toBeNull();
  const slot = (row: HTMLElement) => row.querySelector('span > span[aria-hidden="true"].w-3\\.5');
  expect(slot(screen.getByRole('menuitemcheckbox'))).not.toBeNull();
  expect(slot(screen.getByRole('menuitem', { name: 'New Guide…' }))).not.toBeNull();
});

async function openPhotoMenu(props: Partial<Parameters<typeof ProjectPhotoContextMenu>[0]> = {}) {
  const handlers = { onOpen: vi.fn(), onFlag: vi.fn(), onRate: vi.fn(), onRename: vi.fn(), onRemove: vi.fn() };
  render(<ProjectPhotoContextMenu disabled={false} flag={null} {...handlers} {...props}><button type="button">Photo</button></ProjectPhotoContextMenu>);
  const photo = screen.getByRole('button', { name: 'Photo' });
  photo.focus();
  fireEvent.contextMenu(photo, { clientX: 5, clientY: 5 });
  await screen.findByRole('menu');
  return handlers;
}

it('says why Open and Clear Flag are unavailable on a photo, and refuses them', async () => {
  const handlers = await openPhotoMenu({ canOpen: false });
  const open = screen.getByRole('menuitem', { name: `${PROJECT_GRID_COPY.menu.open}, unavailable: ${PROJECT_PLACEHOLDER_REFUSAL}` });
  const clear = screen.getByRole('menuitem', { name: `${PROJECT_GRID_COPY.menu.clearFlag}, unavailable: ${PROJECT_GRID_COPY.menu.noFlag}` });
  fireEvent.click(open);
  fireEvent.click(clear);
  expect(handlers.onOpen).not.toHaveBeenCalled();
  expect(handlers.onFlag).not.toHaveBeenCalled();
});

it('ends the photo menu with Remove in the danger tone, and Escape in Rating returns to Rating', async () => {
  await openPhotoMenu();
  const rows = screen.getAllByRole('menuitem');
  expect(rows[rows.length - 1].dataset.tone).toBe('danger');

  const rating = screen.getByRole('menuitem', { name: PROJECT_GRID_COPY.menu.rating });
  act(() => rating.focus());
  fireEvent.keyDown(rating, { key: 'ArrowRight' });
  const none = await screen.findByRole('menuitem', { name: /^No Rating/ });
  await waitFor(() => expect(document.activeElement?.closest('[role="menu"]')?.contains(none)).toBe(true));
  await userEvent.setup().keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menuitem', { name: /^No Rating/ })).toBeNull());
  expect(document.activeElement).toBe(rating);
});
