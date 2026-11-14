// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { ASK_PHOTO_OPEN_KEY, loadShowAskOnPhotoOpen, useAgentWorkspaceStore } from './agentWorkspaceLayout';

beforeEach(() => {
  localStorage.clear();
  useAgentWorkspaceStore.setState({ open: false, showAskOnPhotoOpen: true });
});

describe('Ask photo-open preference', () => {
  it('defaults on and preserves a remembered closed or open choice', () => {
    expect(loadShowAskOnPhotoOpen()).toBe(true);
    localStorage.setItem(ASK_PHOTO_OPEN_KEY, 'false');
    expect(loadShowAskOnPhotoOpen()).toBe(false);
    localStorage.setItem(ASK_PHOTO_OPEN_KEY, 'true');
    expect(loadShowAskOnPhotoOpen()).toBe(true);
    localStorage.setItem(ASK_PHOTO_OPEN_KEY, 'false');
    expect(loadShowAskOnPhotoOpen()).toBe(false);
  });

  it('remembers manual closing and reopening', () => {
    const state = useAgentWorkspaceStore.getState();
    state.closeWorkspace();
    expect(loadShowAskOnPhotoOpen()).toBe(false);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    state.openWorkspace();
    expect(loadShowAskOnPhotoOpen()).toBe(true);
    expect(useAgentWorkspaceStore.getState().open).toBe(true);
  });

  it('changes the preference without opening or closing the current workspace', () => {
    const state = useAgentWorkspaceStore.getState();
    state.setShowAskOnPhotoOpen(false);
    expect(loadShowAskOnPhotoOpen()).toBe(false);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    state.setShowAskOnPhotoOpen(true);
    expect(loadShowAskOnPhotoOpen()).toBe(true);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
  });
});

