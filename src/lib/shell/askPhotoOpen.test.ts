// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceAskPhotoOpened, loadAskAtIdle } from './askPhotoOpen';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';

beforeEach(() => {
  useAgentWorkspaceStore.setState({ open: false, retained: false, automatic: false, pendingPhotoId: null, showAskOnPhotoOpen: true, focusRequest: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('photo opening', () => {
  it('reserves without revealing, focusing, or enabling a disabled preference', () => {
    announceAskPhotoOpened('photo');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ pendingPhotoId: 'photo', open: false, focusRequest: 0 });
    useAgentWorkspaceStore.getState().revealPhoto('photo');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ pendingPhotoId: null, open: true, automatic: true, retained: true, focusRequest: 0 });
    useAgentWorkspaceStore.getState().closeWorkspace();
    announceAskPhotoOpened('second');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ pendingPhotoId: null, open: false, showAskOnPhotoOpen: false, retained: true });
  });
  it('ignores stale completions and leaves an existing manual session alone', () => {
    announceAskPhotoOpened('first');
    announceAskPhotoOpened('second');
    useAgentWorkspaceStore.getState().revealPhoto('first');
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    useAgentWorkspaceStore.getState().openWorkspace();
    announceAskPhotoOpened('third');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, automatic: false, pendingPhotoId: null, focusRequest: 1 });
  });
  it('cancels a pending reservation when preference changes', () => {
    announceAskPhotoOpened('first');
    useAgentWorkspaceStore.getState().setShowAskOnPhotoOpen(false);
    useAgentWorkspaceStore.getState().revealPhoto('first');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, pendingPhotoId: null });
  });
  it('waits for idle and successful loading, swallowing failure', async () => {
    let idle: IdleRequestCallback | undefined;
    vi.stubGlobal('requestIdleCallback', vi.fn((callback: IdleRequestCallback) => { idle = callback; return 1; }));
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    const loaded = vi.fn(async () => undefined), settled = vi.fn();
    loadAskAtIdle(loaded, settled);
    expect(loaded).not.toHaveBeenCalled();
    idle!({} as IdleDeadline);
    await Promise.resolve();
    expect(settled).toHaveBeenCalledWith(true);
    loadAskAtIdle(async () => { throw new Error('offline'); }, settled);
    idle!({} as IdleDeadline);
    await Promise.resolve();
    expect(settled).toHaveBeenLastCalledWith(false);
  });
  it('ignores a completion after cancellation', async () => {
    vi.useFakeTimers();
    const settled = vi.fn();
    const cancel = loadAskAtIdle(async () => undefined, settled);
    cancel();
    await vi.runAllTimersAsync();
    expect(settled).not.toHaveBeenCalled();
  });
});
