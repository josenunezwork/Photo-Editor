// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';

import { AGENT_CONVERSATION_VERSION, type AgentConversationInputV1 } from '@/lib/automation/agent/run/agentConversation';
import {
  AGENT_RESULT_EXAMPLE_SAVING_LABEL_COPY,
  agentRunProposalFeedbackDetailSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';

import { AgentConversationThread, type AgentConversationThreadProps } from './AgentConversationThread';
import { useProposalFeedbackDraft } from '@/ui/automation/agentRun/proposal/useProposalFeedbackDraft';

const feedbackIdentity = { reviewIdentity: Symbol(), proposalVersion: Symbol() };

function FeedbackConversation(props: AgentConversationThreadProps) {
  const { begin, bind } = useProposalFeedbackDraft();
  useEffect(() => begin(feedbackIdentity), [begin]);
  return <AgentConversationThread {...props} feedbackDraft={bind(feedbackIdentity, () => true)} />;
}

const conversation: AgentConversationInputV1 = {
  version: AGENT_CONVERSATION_VERSION,
  goal: 'Soften the active layer while keeping the result reviewable.',
  state: { phase: 'review-result', hydrated: false, actions: { approve: false, revise: true, stop: false, keepResult: true, revert: true, undo: true, continueFreshSegment: false } },
  proposal: [{ kind: 'effect', predictedEffect: 'add-or-change-effect', reviewReason: 'one-reversible-local-edit' }],
  milestone: { kind: 'result-review', before: null, after: null },
  receipt: { status: 'applied', mutationCount: 1, undoAvailable: true },
  capabilityGap: { code: 'manual-editor-required' },
  lintHints: [{ code: 'review-boundary-required' }],
};

afterEach(cleanup);

describe('AgentConversationThread', () => {
  it('renders approachable review facts and exposes only state-allowed callbacks', async () => {
    const user = userEvent.setup();
    const revise = vi.fn(); const keep = vi.fn(); const revert = vi.fn(); const undo = vi.fn();
    const stop = vi.fn();
    const { rerender } = render(<AgentConversationThread conversation={conversation} onApprove={vi.fn()} onRevise={revise} onKeepResult={keep} onRevert={revert} onUndo={undo} onStop={stop} />);
    // This is deliberately not named just "Agent Run": the outer workspace
    // owns that landmark, while this nested review surface needs its own
    // navigation target.
    expect(screen.getAllByRole('region', { name: 'Agent Run Conversation' })).toHaveLength(1);
    expect(screen.queryAllByRole('region', { name: 'Interactive Agent Run' })).toHaveLength(0);
    expect(screen.getByText(/Predicted effect: Adds or changes/i)).toBeTruthy();
    expect(screen.getByText(/Plan repair hints/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Keep Result' }));
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(keep).toHaveBeenCalledOnce(); expect(revert).toHaveBeenCalledOnce(); expect(undo).toHaveBeenCalledOnce();
    rerender(<AgentConversationThread conversation={{ ...conversation, state: { ...conversation.state, actions: { ...conversation.state.actions, stop: true } } }} onKeepResult={keep} onUndo={undo} onStop={stop} resultSettlementBusy />);
    const saving = screen.getByRole('button', { name: AGENT_RESULT_EXAMPLE_SAVING_LABEL_COPY });
    saving.focus();
    expect(saving.getAttribute('aria-disabled')).toBe('true');
    expect(saving.getAttribute('aria-busy')).toBe('true');
    await user.keyboard(' ');
    await user.click(saving);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(keep).toHaveBeenCalledOnce(); expect(undo).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stop).toHaveBeenCalledOnce();
  });

  /*
    R6-H item 5 — each step's `reviewReason` sits inside a `bg-panel-raised`
    <li>, where the repo's own CARRIES_PROSE table records `text-muted` at
    4.27:1 and NOT admissible for prose. It is the sentence that tells the
    operator why a step needs their review, on the surface where they decide.
  */
  it('carries each step’s review reason in a token the raised row admits for prose', () => {
    render(<AgentConversationThread conversation={conversation} onKeepResult={vi.fn()} />);
    const reasons = screen.getAllByTestId('agent-run-conversation-step-review-reason');
    expect(reasons.length).toBe(conversation.proposal.length);
    for (const reason of reasons) {
      expect(reason.className).toContain('text-secondary');
      expect(reason.className).not.toContain('text-muted');
    }
  });

  it('renders hydrated data as interrupted and only permits an explicit fresh segment callback', () => {
    const fresh = vi.fn();
    render(<AgentConversationThread conversation={{ ...conversation, state: { phase: 'running', hydrated: true, actions: { ...conversation.state.actions, continueFreshSegment: true } } }} onKeepResult={vi.fn()} onContinueFreshSegment={fresh} />);
    expect(screen.getByText('Interrupted — Needs Fresh Review')).toBeTruthy();
    expect(screen.getByText(/cannot resume edit authority/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Keep Result' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue Fresh Segment' })).toBeTruthy();
  });

  it('renders model narration only inside the labeled Agent says block and renders nothing when absent', () => {
    const withNarration: AgentConversationInputV1 = { ...conversation, agentIntent: 'Slightly soften the portrait background.' };
    const { unmount } = render(<AgentConversationThread conversation={withNarration} onKeepResult={vi.fn()} />);
    const block = screen.getByLabelText('Agent says');
    expect(block.textContent).toContain('Slightly soften the portrait background.');
    // Narration never enters headings, buttons, or status copy.
    for (const heading of screen.getAllByRole('heading')) expect(heading.textContent).not.toContain('Slightly soften');
    for (const button of screen.queryAllByRole('button')) expect(button.textContent).not.toContain('Slightly soften');
    for (const status of screen.getAllByRole('status')) expect(status.textContent).not.toContain('Slightly soften');
    unmount();
    render(<AgentConversationThread conversation={conversation} onKeepResult={vi.fn()} />);
    expect(screen.queryByLabelText('Agent says')).toBeNull();
    expect(screen.queryByText('Agent says')).toBeNull();
  });

  it('renames the full-teardown action to Start Over and offers bounded reject-with-feedback on the proposal card only', async () => {
    const user = userEvent.setup();
    const sendFeedback = vi.fn();
    const proposalReview: AgentConversationInputV1 = {
      ...conversation,
      state: { phase: 'proposal-review', hydrated: false, actions: { approve: true, revise: true, stop: true, keepResult: false, revert: false, undo: false, continueFreshSegment: false } },
    };
    const { unmount } = render(<FeedbackConversation conversation={proposalReview} feedbackNotice={null} feedbackRecipientLabel="OpenAI" onApprove={vi.fn()} onRevise={vi.fn()} onSendFeedback={sendFeedback} onStop={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Start Over' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revise' })).toBeNull();
    const input = screen.getByRole('textbox', { name: 'Reject with feedback' }) as HTMLTextAreaElement;
    expect(input.maxLength).toBe(500);
    const submit = screen.getByRole('button', { name: 'Send Feedback & Continue' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await user.type(input, '   ');
    expect(submit.disabled).toBe(true);
    await user.clear(input);
    await user.type(input, 'Prefer a subtler change.');
    expect(submit.disabled).toBe(false);
    await user.click(submit);
    expect(sendFeedback).toHaveBeenCalledExactlyOnceWith('Prefer a subtler change.');
    const disclosure = screen.getByText(agentRunProposalFeedbackDetailSentenceV1('OpenAI'));
    expect(disclosure.textContent).toContain('OpenAI');
    expect(disclosure.textContent).not.toMatch(/Gemini|Google/u);
    unmount();
    // The result card never offers the feedback channel even when the callback is passed.
    render(<AgentConversationThread conversation={conversation} onKeepResult={vi.fn()} onSendFeedback={sendFeedback} />);
    expect(screen.queryByRole('textbox', { name: 'Reject with feedback' })).toBeNull();
  });

  it('publishes the exact proposal action id on Approve and omits it without proposal identity', () => {
    const proposalReview: AgentConversationInputV1 = {
      ...conversation,
      state: { phase: 'proposal-review', hydrated: false, actions: { approve: true, revise: true, stop: true, keepResult: false, revert: false, undo: false, continueFreshSegment: false } },
    };
    const { rerender } = render(<AgentConversationThread conversation={proposalReview} onApprove={vi.fn()} proposalActionId="proposal-action-7" />);
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect((approve as HTMLButtonElement).dataset.agentProposalActionId).toBe('proposal-action-7');

    rerender(<AgentConversationThread conversation={proposalReview} onApprove={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).dataset.agentProposalActionId).toBeUndefined();
  });

  it("surfaces the host's enum-driven feedback rejection copy as a status", () => {
    const proposalReview: AgentConversationInputV1 = {
      ...conversation,
      capabilityGap: null,
      state: { phase: 'proposal-review', hydrated: false, actions: { approve: true, revise: true, stop: true, keepResult: false, revert: false, undo: false, continueFreshSegment: false } },
    };
    render(<FeedbackConversation conversation={proposalReview} feedbackNotice="No Gemini turns remain in this run for feedback." onApprove={vi.fn()} onSendFeedback={vi.fn()} />);
    const notice = screen.getByText('No Gemini turns remain in this run for feedback.');
    expect(notice.getAttribute('role')).toBe('status');
  });

  it('renders a before-and-after milestone through the diff viewer with the contract alt texts', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
    render(<div className="w-[360px]"><AgentConversationThread conversation={{ ...conversation, milestone: { kind: 'result-review', before: { dataUrl: png, alt: 'Before local edit' }, after: { dataUrl: png, alt: 'After local edit' } } }} /></div>);
    // The static two-up is replaced by the interactive comparator, keeping the
    // exact contract alt texts for both rasters.
    expect(screen.getByRole('heading', { name: 'Checkpoint Visual Diff' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Before local edit' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'After local edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Wipe' })).toBeTruthy();
    // Without milestoneDiff evidence the heatmap mode stays unavailable.
    expect((screen.getByRole('button', { name: 'Heatmap' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('feeds the milestone diff heatmap and validated parameter captions into the comparator', async () => {
    const user = userEvent.setup();
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
    render(<AgentConversationThread conversation={{ ...conversation, milestone: { kind: 'result-review', before: { dataUrl: png, alt: 'Before local edit' }, after: { dataUrl: png, alt: 'After local edit' } } }} milestoneDiff={{ heatmapDataUrl: 'data:image/png;base64,heat', parameterDeltas: [{ parameter: 'opacityBps', afterValue: 6000 }], width: 4, height: 3 }} />);
    expect(screen.getByText('Opacity: 60%')).toBeTruthy();
    const heatmapButton = screen.getByRole('button', { name: 'Heatmap' }) as HTMLButtonElement;
    expect(heatmapButton.disabled).toBe(false);
    await user.click(heatmapButton);
    expect((screen.getByRole('img', { name: 'Change heatmap' }) as HTMLImageElement).src).toContain('base64,heat');
  });

  it('keeps the plain thumbnail rendering for a single-image milestone', () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
    render(<AgentConversationThread conversation={{ ...conversation, milestone: { kind: 'exact-preview', before: null, after: { dataUrl: png, alt: 'Exact reviewed preview' } } }} />);
    expect(screen.getByRole('img', { name: 'Exact reviewed preview' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Checkpoint Visual Diff' })).toBeNull();
  });
});
