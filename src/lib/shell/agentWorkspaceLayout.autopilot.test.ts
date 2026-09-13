// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_WORKSPACE_DEFAULT_WIDTH,
  acquireAgentAutopilotPreparationV1,
  useAgentWorkspaceStore,
} from '@/lib/shell/agentWorkspaceLayout';

beforeEach(() => {
  useAgentWorkspaceStore.setState({
    askLegacyNavigation: null,
    autopilotPreparationCount: 0,
    editorPanelsVisible: false,
    ledgerHost: null,
    ledgerOpen: false,
    liveRunGuard: false,
    open: false,
    requestedLiveRunGuard: false,
    surface: 'legacy',
    width: AGENT_WORKSPACE_DEFAULT_WIDTH,
  });
});

describe('Autopilot preparation leases', () => {
  it('keeps the guard until every acquired lease releases, with an idempotent release', () => {
    const releaseFirst = acquireAgentAutopilotPreparationV1();
    const releaseSecond = acquireAgentAutopilotPreparationV1();

    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      autopilotPreparationCount: 2,
      liveRunGuard: true,
    });

    releaseFirst();
    releaseFirst();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      autopilotPreparationCount: 1,
      liveRunGuard: true,
    });

    releaseSecond();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      autopilotPreparationCount: 0,
      liveRunGuard: false,
    });
  });

  it('keeps the effective guard while Stop clears only the ordinary requested guard', () => {
    const release = acquireAgentAutopilotPreparationV1();

    useAgentWorkspaceStore.getState().setLiveRunGuard(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      requestedLiveRunGuard: false,
      autopilotPreparationCount: 1,
      liveRunGuard: true,
    });

    release();
    expect(useAgentWorkspaceStore.getState().liveRunGuard).toBe(false);
  });

  it('retains the preparation guard across a workspace close and reopen', () => {
    const release = acquireAgentAutopilotPreparationV1();
    const store = useAgentWorkspaceStore.getState();

    store.closeWorkspace();
    store.openWorkspace();

    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: true,
      autopilotPreparationCount: 1,
      liveRunGuard: true,
    });

    release();
  });

  it('restores the ordinary guard after the final preparation lease releases', () => {
    useAgentWorkspaceStore.getState().setLiveRunGuard(true);
    const release = acquireAgentAutopilotPreparationV1();

    release();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      requestedLiveRunGuard: true,
      autopilotPreparationCount: 0,
      liveRunGuard: true,
    });

    useAgentWorkspaceStore.getState().setLiveRunGuard(false);
    expect(useAgentWorkspaceStore.getState().liveRunGuard).toBe(false);
  });
});
