// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { recordNewest, takeBackProjectChange } from '@/state/projectUndoStack';

import { WentLine } from './WentLine';

it('leaves when its own Keep is taken back, and stays while something newer is done and undone', () => {
  const change = (): ProjectChange => ({ projectId: 'p', createdAt: 1, field: 'photos', changes: [] }) as unknown as ProjectChange, onClose = vi.fn(), own = change(), newer = change();
  recordNewest(own);
  render(<WentLine className="" onClose={onClose} projectId="p" words="3 photos have a new version each." />);
  expect(screen.getByRole('status').textContent).toBe('3 photos have a new version each.');
  act(() => { recordNewest(newer); });
  act(() => { takeBackProjectChange(newer); });
  expect(onClose).not.toHaveBeenCalled();
  act(() => { takeBackProjectChange(own); });
  expect(onClose).toHaveBeenCalledOnce();
});
