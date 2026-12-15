// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createAskSetPreviewTabs } from './askSetPreviewTabs';

afterEach(() => { vi.useRealTimers(); });

/** StrictMode mounts, unmounts and mounts a sheet at once; the second preparation must not wait out the grace period. */
it('a sheet mounted again at once starts without waiting for the preparation limit', async () => {
  vi.useFakeTimers();
  const tabs = createAskSetPreviewTabs(() => ({}) as CanvasActions);
  tabs.mount();
  tabs.trackPreparation(tabs.start());
  tabs.leave(() => undefined);
  tabs.mount();
  const second = tabs.start();
  tabs.trackPreparation(second);
  let started = false;
  void second.then(() => { started = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(started).toBe(true);
});
