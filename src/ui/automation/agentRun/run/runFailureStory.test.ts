// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentRunFailureStory } from './AgentRunStreamPresentation';
import { statusMessage } from '@/ui/automation/agentRun/workspace/copy';
import {
  agentRunFailureStoryV1,
  type AgentRunFailureKindV1,
  type AgentRunFailureStoryInputV1,
} from './runFailureStory';

function input(
  overrides: Partial<AgentRunFailureStoryInputV1> = {},
): AgentRunFailureStoryInputV1 {
  return {
    canRetry: true,
    mutations: 0,
    runSource: 'gemini',
    statusCode: 'timeout',
    turns: null,
    ...overrides,
  };
}

describe('agentRunFailureStoryV1 — the allow-list', () => {
  it('maps each mechanical failure code to its closed kind', () => {
    const expected: ReadonlyArray<readonly [string, AgentRunFailureKindV1]> = [
      ['timeout', 'no-answer'],
      ['rate-limited', 'refused-by-limit'],
      ['busy', 'refused-by-limit'],
      ['provider-unavailable', 'unreachable'],
      ['provider-request-failed', 'unreachable'],
      ['invalid-response', 'unusable-answer'],
      ['invalid-plan', 'unusable-answer'],
      ['stale-response', 'stale'],
      ['invalid-request', 'not-sent'],
      ['local-action-failed', 'local-step-failed'],
    ];
    for (const [statusCode, kind] of expected) {
      expect(agentRunFailureStoryV1(input({ statusCode }))?.kind).toBe(kind);
    }
  });

  it('tells no story for the uncertain-commit family, cancellation, or a code it does not know', () => {
    // The uncertain-commit codes already have dedicated alert copy, and a
    // one-click retry beside "the document may have been changed" would be a
    // safety regression. `cancelled` is the operator's own act. An unknown
    // code fails closed: no story, no new chrome.
    for (const statusCode of [
      'commit-state-uncertain',
      'partial-mutation-needs-attention',
      'pixel-action-unverified',
      'rollback-integrity-failed',
      'reentrant-mutation-needs-attention',
      'cancelled',
      'quantum-flux-inverted',
    ]) {
      expect(agentRunFailureStoryV1(input({ statusCode }))).toBeNull();
    }
  });
});

describe('agentRunFailureStoryV1 — the four parts', () => {
  it('carries the pinned status sentence verbatim, per source', () => {
    expect(
      agentRunFailureStoryV1(input({ statusCode: 'rate-limited' }))?.what,
    ).toBe(statusMessage('rate-limited', { runSource: 'gemini' }));
    // A BYO-key run inherits the recipient-correct sentence unchanged.
    expect(
      agentRunFailureStoryV1(
        input({ runSource: 'openai-browser', statusCode: 'timeout' }),
      )?.what,
    ).toBe(statusMessage('timeout', { runSource: 'openai-browser' }));
  });

  it('states the document state from the mutation count alone', () => {
    expect(agentRunFailureStoryV1(input())?.documentState).toBe(
      'No edits were applied to the document.',
    );
    const applied = agentRunFailureStoryV1(input({ mutations: 2 }));
    expect(applied?.documentState).toContain('2 edits were applied');
    expect(applied?.documentState).toContain('Undo can revert each one');
    const one = agentRunFailureStoryV1(input({ mutations: 1 }));
    expect(one?.documentState).toContain('1 edit was applied');
  });

  it('states the retry cost in turns and consent, with the ledger figures when live', () => {
    const bare = agentRunFailureStoryV1(input());
    expect(bare?.retryCost).toBe(
      'Another attempt costs one turn and needs a fresh exact preview and fresh consent.',
    );
    const counted = agentRunFailureStoryV1(
      input({ turns: { used: 3, cap: 20 } }),
    );
    expect(counted?.retryCost).toContain('(3 of 20 used so far)');
  });

  it('never states a price, token, quota, or currency figure', () => {
    for (const statusCode of ['rate-limited', 'timeout', 'busy']) {
      const story = agentRunFailureStoryV1(
        input({ mutations: 2, statusCode, turns: { used: 5, cap: 20 } }),
      );
      const composed = `${story?.what} ${story?.documentState} ${story?.retryCost}`;
      expect(composed).not.toMatch(/price|token|quota|usd|[$€£]/i);
    }
  });

  it('keeps the whole rate-limited story origin-neutral, promising nothing', () => {
    // Mirrors copy.policy.test.ts's prohibitions across every sentence that
    // renders beside the shared `rate-limited` code — the code covers hosted
    // quota and local companion pacing alike, so no sentence may name a
    // cause, imply that waiting clears it, or promise a retry.
    const story = agentRunFailureStoryV1(
      input({ mutations: 1, statusCode: 'rate-limited', turns: { used: 2, cap: 20 } }),
    );
    const composed = `${story?.what} ${story?.documentState} ${story?.retryCost}`;
    expect(composed).not.toMatch(/provider is rate-limited/i);
    expect(composed).not.toMatch(
      /\b(?:right now|temporary|temporarily|transient|wait a little|wait a moment)\b/i,
    );
    expect(composed).not.toMatch(/(?:continue|resume) (?:this|the) run/i);
    expect(composed).not.toMatch(/will (?:automatically )?retry/i);
  });

  it('passes the retry gate through untouched', () => {
    expect(agentRunFailureStoryV1(input({ canRetry: false }))?.canRetry).toBe(
      false,
    );
    expect(agentRunFailureStoryV1(input({ canRetry: true }))?.canRetry).toBe(
      true,
    );
  });
});

describe('AgentRunFailureStory rendering', () => {
  afterEach(cleanup);

  it('renders nothing without a story', () => {
    const { container } = render(
      createElement(AgentRunFailureStory, {
        onClear: vi.fn(),
        onPrepare: vi.fn(),
        story: null,
      }),
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders all three sentences and wires the existing control pair', async () => {
    const onClear = vi.fn();
    const onPrepare = vi.fn();
    const story = agentRunFailureStoryV1(
      input({ mutations: 1, statusCode: 'rate-limited' }),
    );
    render(
      createElement(AgentRunFailureStory, { onClear, onPrepare, story }),
    );
    const card = screen.getByTestId('agent-run-failure-story');
    expect(card.getAttribute('data-agent-run-failure-kind')).toBe(
      'refused-by-limit',
    );
    expect(card.textContent).toContain(statusMessage('rate-limited'));
    expect(card.textContent).toContain('1 edit was applied');
    expect(card.textContent).toContain('fresh exact preview and fresh consent');
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-failure-retry'));
    expect(onPrepare).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId('agent-run-failure-clear'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('disables retry when no preview can be prepared, and never hides the story for it', () => {
    render(
      createElement(AgentRunFailureStory, {
        onClear: vi.fn(),
        onPrepare: vi.fn(),
        story: agentRunFailureStoryV1(input({ canRetry: false })),
      }),
    );
    expect(
      (screen.getByTestId('agent-run-failure-retry') as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByTestId('agent-run-failure-story')).toBeTruthy();
  });
});
