// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useRestoreAfterPhotoChange } from './useRestoreAfterPhotoChange';

// 2026-12-28: a display that came back during a change of photo was refused once and never asked for again: Reload, Undo gone.
it('asks for the restore again once the change of photo that refused it is over, and only then', () => {
  const again = vi.fn();
  const { rerender, result } = renderHook(({ changing }) => useRestoreAfterPhotoChange(changing, again), { initialProps: { changing: true } });
  expect(result.current({ kind: 'none', reason: 'tab-transition' })).toBe(true);
  expect(again).not.toHaveBeenCalled();
  rerender({ changing: false });
  expect(again).toHaveBeenCalledTimes(1);

  rerender({ changing: true });
  expect(result.current({ kind: 'none', reason: 'no-checkpoint' })).toBe(false);
  rerender({ changing: false });
  expect(again).toHaveBeenCalledTimes(1);
});
