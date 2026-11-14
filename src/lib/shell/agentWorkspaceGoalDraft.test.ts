import { beforeEach, describe, expect, it } from 'vitest';

import { AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP, consumeAgentWorkspaceGoalDraft, publishAgentWorkspaceGoalDraft, useAgentWorkspaceGoalDraftStore } from './agentWorkspaceGoalDraft';

describe('agentWorkspaceGoalDraft', () => {
  beforeEach(() => {
    useAgentWorkspaceGoalDraftStore.setState({ pending: null });
  });

  it('publishes a trimmed draft and consumes it exactly once', () => {
    publishAgentWorkspaceGoalDraft('  brighten the photo a little  ');

    expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe(
      'brighten the photo a little',
    );
    expect(consumeAgentWorkspaceGoalDraft()).toBe('brighten the photo a little');
    // One-shot: a consumed draft can never re-apply.
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
  });

  it('ignores empty and whitespace-only publishes', () => {
    publishAgentWorkspaceGoalDraft('');
    publishAgentWorkspaceGoalDraft('   ');

    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
    expect(consumeAgentWorkspaceGoalDraft()).toBeNull();
  });

  it('replaces an unconsumed draft and bumps the sequence', () => {
    publishAgentWorkspaceGoalDraft('first goal');
    const firstSeq = useAgentWorkspaceGoalDraftStore.getState().pending?.seq;

    publishAgentWorkspaceGoalDraft('second goal');
    const pending = useAgentWorkspaceGoalDraftStore.getState().pending;

    expect(pending?.goalText).toBe('second goal');
    expect(pending?.seq).toBe((firstSeq ?? 0) + 1);
    expect(consumeAgentWorkspaceGoalDraft()).toBe('second goal');
  });

  it('bounds oversized text at the cap instead of carrying it', () => {
    publishAgentWorkspaceGoalDraft('x'.repeat(AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP + 500));

    expect(consumeAgentWorkspaceGoalDraft()?.length).toBe(AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP);
  });
});
