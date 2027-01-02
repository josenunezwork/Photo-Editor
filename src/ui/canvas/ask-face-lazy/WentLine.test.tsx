// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { notifyKeptPhotoSettled } from '@/state/projectLongStep';

import { WentLine } from './WentLine';

afterEach(cleanup);

it('leaves on partial Undo of any of its kept photos, and stays while an unrelated photo is undone', () => {
  const onClose = vi.fn();
  const kept = [{ id: 'a', tile: 'tile-a' }, { id: 'b', tile: 'tile-b' }, { id: 'c', tile: 'tile-c' }];
  render(<WentLine className="" kept={kept} onClose={onClose} projectId="p" words="3 photos have a new version each." />);
  expect(screen.getByRole('status').textContent).toBe('3 photos have a new version each.');
  // Unrelated photo or another project does not close it.
  act(() => { notifyKeptPhotoSettled('p', 'other', 'tile-other', 'undone'); });
  act(() => { notifyKeptPhotoSettled('other-project', 'a', 'tile-a', 'undone'); });
  expect(onClose).not.toHaveBeenCalled();
  // Partial Undo takes back just `a` while `b` stays busy: card closes at once.
  act(() => { notifyKeptPhotoSettled('p', 'a', 'tile-a', 'undone'); });
  expect(onClose).toHaveBeenCalledOnce();
});

it('across two Keeps, leaves when Undo All takes back the first Keep while the second stands', () => {
  const onClose = vi.fn();
  const kept = [{ id: 'a', tile: 'tile-a1' }, { id: 'b', tile: 'tile-b2' }, { id: 'c', tile: 'tile-c2' }];
  render(<WentLine className="" kept={kept} onClose={onClose} projectId="p" words="3 photos have a new version each. Undo takes back what is in the project, one Keep at a time." />);
  act(() => { notifyKeptPhotoSettled('p', 'a', 'tile-a1', 'undone'); });
  expect(onClose).toHaveBeenCalledOnce();
});

it('stays while a newer version remains undoable after an older tile settles as changed, and leaves once all settle', () => {
  const onClose = vi.fn();
  const kept = [{ id: 'a', tile: 'tile-a1' }, { id: 'a', tile: 'tile-a2' }];
  render(<WentLine className="" kept={kept} onClose={onClose} projectId="p" words="“a” has a new version." />);
  act(() => { notifyKeptPhotoSettled('p', 'a', 'tile-a1', 'changed'); });
  expect(onClose).not.toHaveBeenCalled();
  act(() => { notifyKeptPhotoSettled('p', 'a', 'tile-a2', 'changed'); });
  expect(onClose).toHaveBeenCalledOnce();
});
