// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DELIVERED_MARKS_NOT_SAVED, sayIfMarksAreNotSaved, useDeliveredMarksNotice } from './deliveredMarksNotice';

it('says so when the Delivered marks could not be saved, and nothing when they were', async () => {
  const show = vi.fn();
  const { unmount } = renderHook(() => { useDeliveredMarksNotice(show); });
  sayIfMarksAreNotSaved(Promise.resolve(true));
  await Promise.resolve();
  expect(show).not.toHaveBeenCalled();
  sayIfMarksAreNotSaved(Promise.resolve(false));
  await vi.waitFor(() => { expect(show).toHaveBeenCalledTimes(1); });
  expect(show.mock.calls[0]?.slice(0, 2)).toEqual([DELIVERED_MARKS_NOT_SAVED, 'error']);
  unmount();
  sayIfMarksAreNotSaved(Promise.resolve(false));
  await Promise.resolve();
  expect(show).toHaveBeenCalledTimes(1);
});
