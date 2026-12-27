// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { warmAskOnStart } from './askPhotoOpen';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', undefined);
  useAgentWorkspaceStore.setState({ showAskOnPhotoOpen: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('fetches Ask once from a quiet Start screen, and never under data saver, with Ask closed, or after leaving', () => {
  const load = vi.fn(() => Promise.resolve());
  warmAskOnStart(load, () => true);
  vi.runAllTimers();
  useAgentWorkspaceStore.setState({ showAskOnPhotoOpen: false });
  warmAskOnStart(load, () => false);
  vi.runAllTimers();
  useAgentWorkspaceStore.setState({ showAskOnPhotoOpen: true });
  warmAskOnStart(load, () => false)();
  vi.runAllTimers();
  expect(load).not.toHaveBeenCalled();
  warmAskOnStart(load, () => false);
  vi.runAllTimers();
  expect(load).toHaveBeenCalledTimes(1);
});
