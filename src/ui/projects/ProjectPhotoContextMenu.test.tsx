// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
  expect(await screen.findByRole('menuitem', { name: COPY.renameOne })).toBeTruthy();
  expect(rename).not.toHaveBeenCalled();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(rename).toHaveBeenCalledOnce();
});

it('says Photos when the rename covers a selection', async () => {
  const user = userEvent.setup();
  render(<ProjectPhotoContextMenu disabled={false} many onRename={vi.fn()}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(await screen.findByRole('menuitem', { name: COPY.rename })).toBeTruthy();
});

it('does not expose Rename while project work is running', async () => {
  const user = userEvent.setup();
  const rename = vi.fn();
  render(<ProjectPhotoContextMenu disabled onRename={rename}><button>Photo</button></ProjectPhotoContextMenu>);
  await user.pointer({ target: screen.getByRole('button'), keys: '[MouseRight]' });
  expect(screen.queryByRole('menuitem')).toBeNull();
  expect(rename).not.toHaveBeenCalled();
});
