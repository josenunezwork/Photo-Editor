// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_CONVERSATION_VERSION,
  type AgentConversationInputV1,
} from '@/lib/automation/agent/run/agentConversation';
import { AgentConversationThread } from '@/ui/automation/agentRun/AgentConversationThread';

import { AgentSaysLiveStream } from './AgentSaysLiveStream';

afterEach(cleanup);

const NARRATION = 'Slightly soften the portrait background.';

const conversation: AgentConversationInputV1 = {
  version: AGENT_CONVERSATION_VERSION,
  goal: 'Soften the active layer while keeping the result reviewable.',
  agentIntent: NARRATION,
  state: {
    phase: 'review-result',
    hydrated: false,
    actions: {
      approve: false,
      revise: true,
      stop: false,
      keepResult: true,
      revert: true,
      undo: true,
      continueFreshSegment: false,
    },
  },
  proposal: [
    {
      kind: 'effect',
      predictedEffect: 'add-or-change-effect',
      reviewReason: 'one-reversible-local-edit',
    },
  ],
  milestone: { kind: 'result-review', before: null, after: null },
  receipt: { status: 'applied', mutationCount: 1, undoAvailable: true },
  capabilityGap: null,
  lintHints: [],
};

/** Label line and narration line of the one labeled "Agent says" block on screen. */
function agentSaysLines(): readonly string[] {
  const block = screen.getByLabelText('Agent says');
  return Array.from(block.querySelectorAll('p')).map((node) => node.className);
}

describe('Agent says presentation', () => {
  it('renders the in-flight stream and the finalized transcript entry with identical typography', () => {
    render(<AgentSaysLiveStream subscribe={(listener) => {
      listener(NARRATION);
      return () => {};
    }} />);
    const live = agentSaysLines();
    cleanup();

    render(
      <AgentConversationThread conversation={conversation} onKeepResult={vi.fn()} />,
    );
    const finalized = agentSaysLines();

    // Both states share AgentSaysBlock, so the type must not shift when a turn
    // settles from streaming into the transcript.
    expect(live).toEqual([
      'text-[11px] font-medium uppercase tracking-wide text-muted',
      'mt-1 break-words text-[12px] italic leading-5 text-secondary',
    ]);
    expect(finalized).toEqual(live);
  });

  it('keeps the surrounding margin with the caller rather than the shared block', () => {
    render(<AgentSaysLiveStream subscribe={(listener) => {
      listener(NARRATION);
      return () => {};
    }} />);
    expect(screen.getByLabelText('Agent says').className).toBe(
      'min-w-0 border-l-2 border-border pl-3 mt-2',
    );
    cleanup();

    render(
      <AgentConversationThread conversation={conversation} onKeepResult={vi.fn()} />,
    );
    expect(screen.getByLabelText('Agent says').className).toBe(
      'min-w-0 border-l-2 border-border pl-3 mt-3',
    );
  });
});
