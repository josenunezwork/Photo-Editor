// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { AGENT_TURN_STREAM_STAGES } from '@/lib/automation/agent/agentRunProtocol';

import { AgentRunStatusPanel } from './AgentRunStatusPanel';
import { STREAM_STAGE_COPY, statusMessage } from '@/ui/automation/agentRun/workspace/copy';
import { agentRunWaitEstimateV1 } from './runWaitEstimate';
import type { AgentRunWaitEstimateV1 } from './runWaitEstimate';
import type { AgentRunStage, TimelineOutcome } from '@/ui/automation/agentRun/workspace/types';

afterEach(cleanup);

const ALL_STAGES: readonly AgentRunStage[] = [
  'idle',
  'preparing-preview',
  'awaiting-consent',
  'requesting',
  'executing',
  'paused',
  'finished',
  'stopped',
];

/** Stages that mean "the agent is doing something right now". */
const WORKING_STAGES: readonly AgentRunStage[] = [
  'preparing-preview',
  'requesting',
  'executing',
];

/** Stages that mean "this run cannot move until you act". */
const WAITING_STAGES: readonly AgentRunStage[] = ['awaiting-consent', 'paused'];

const STATUS_CODE = 'agent-completed';

function renderPanel(
  overrides: {
    readonly latestOutcome?: TimelineOutcome;
    readonly runSource?: 'gemini' | 'local-planner' | 'openai-browser';
    readonly spatialGoal?: boolean;
    readonly stage?: AgentRunStage;
    readonly statusCode?: string;
    readonly streamStage?: (typeof AGENT_TURN_STREAM_STAGES)[number] | null;
    readonly waitEstimate?: AgentRunWaitEstimateV1 | null;
  } = {},
) {
  return render(
    <AgentRunStatusPanel
      latestOutcome={overrides.latestOutcome}
      runSource={overrides.runSource ?? 'gemini'}
      spatialGoal={overrides.spatialGoal ?? false}
      stage={overrides.stage ?? 'idle'}
      statusCode={overrides.statusCode ?? STATUS_CODE}
      streamStage={overrides.streamStage ?? null}
      subscribeAgentSaysLive={() => () => {}}
      waitEstimate={overrides.waitEstimate ?? null}
    />,
  );
}

it('describes an exact local preview without implying provider transfer', () => {
  renderPanel({
    runSource: 'local-planner',
    stage: 'awaiting-consent',
    statusCode: 'exact-preview-prepared',
  });
  expect(panel().textContent).toContain('on-device planner will use');
  expect(panel().textContent).toContain('Nothing leaves this browser');
  expect(panel().textContent).not.toContain('what will be sent');
});

function panel(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-agent-run-stage]');
  if (!found) throw new Error('status panel is not mounted');
  return found;
}

describe('AgentRunStatusPanel mounting', () => {
  it('renders nothing for a spatial goal, exactly as before', () => {
    const { container } = renderPanel({ spatialGoal: true });
    expect(container.firstChild).toBeNull();
  });

  it('hides a known local refusal only after its goal returns to idle', () => {
    const knownRefusal = 'local-planner-goal-unmatched';
    const idle = renderPanel({ stage: 'idle', statusCode: knownRefusal });
    expect(idle.container.firstChild).toBeNull();
    cleanup();

    renderPanel({ stage: 'finished', statusCode: knownRefusal });
    expect(screen.getByText(statusMessage(knownRefusal))).toBeTruthy();
    cleanup();

    renderPanel({ stage: 'idle', statusCode: 'local-planner-future-refusal' });
    expect(screen.getByText(statusMessage('local-planner-future-refusal'))).toBeTruthy();
    cleanup();

    renderPanel({ stage: 'idle', statusCode: 'profile-changed-recapture-required' });
    expect(screen.getByText(statusMessage('profile-changed-recapture-required'))).toBeTruthy();
  });

  it('renders nothing while idle on a companion-probe status code', () => {
    for (const statusCode of [
      'checking-companion',
      'companion-incompatible',
      'companion-unavailable',
      'companion-ready',
    ]) {
      const { container } = renderPanel({ stage: 'idle', statusCode });
      expect(container.firstChild).toBeNull();
      cleanup();
    }
  });

  it('keeps the stage, status-code, and live-region contract the host relies on', () => {
    renderPanel({ stage: 'paused' });
    expect(panel().getAttribute('data-agent-run-stage')).toBe('paused');
    expect(panel().getAttribute('data-agent-run-status-code')).toBe(STATUS_CODE);
    expect(panel().getAttribute('role')).toBe('status');
    expect(panel().getAttribute('aria-live')).toBe('polite');
  });

  it('still escalates to an alert when the latest step failed', () => {
    renderPanel({ latestOutcome: 'failed', stage: 'paused' });
    expect(panel().getAttribute('role')).toBe('alert');
    expect(panel().getAttribute('aria-live')).toBeNull();
  });

  it.each(['proposal-review-ready', 'plan-review-ready'])(
    'presents the current %s as waiting after an earlier failed step',
    (statusCode) => {
      renderPanel({ latestOutcome: 'failed', stage: 'paused', statusCode });
      expect(panel().getAttribute('data-agent-run-activity')).toBe('waiting');
      expect(panel().getAttribute('role')).toBe('status');
      expect(panel().getAttribute('aria-live')).toBe('polite');
      expect(panel().className).not.toContain('border-l-danger');
      expect(screen.getByText(statusMessage(statusCode))).toBeTruthy();
    },
  );

  it('exposes exactly one element carrying each host-read attribute', () => {
    renderPanel({ stage: 'requesting', streamStage: 'validating' });
    expect(document.querySelectorAll('[data-agent-run-stage]')).toHaveLength(1);
    expect(
      document.querySelectorAll('[data-agent-run-status-code]'),
    ).toHaveLength(1);
    expect(
      document.querySelectorAll('[data-agent-run-stream-stage]'),
    ).toHaveLength(1);
  });
});

describe('AgentRunStatusPanel says which state it is in, in words', () => {
  it('gives every stage a visible state label', () => {
    const labels = new Map<AgentRunStage, string>([
      ['idle', 'Idle'],
      ['preparing-preview', 'Working'],
      ['awaiting-consent', 'Waiting for you'],
      ['requesting', 'Working'],
      ['executing', 'Working'],
      ['paused', 'Waiting for you'],
      ['finished', 'Finished'],
      ['stopped', 'Stopped'],
    ]);
    for (const stage of ALL_STAGES) {
      renderPanel({ stage });
      expect(screen.getByText(labels.get(stage) as string)).toBeTruthy();
      cleanup();
    }
  });

  it('names the failed state rather than leaving a red border to say it', () => {
    renderPanel({ latestOutcome: 'failed', stage: 'stopped' });
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(panel().getAttribute('data-agent-run-activity')).toBe('failed');
    expect(panel().className).toContain('border-l-danger');
  });

  it("lets an in-flight stage outrank the previous step's failure", () => {
    renderPanel({ latestOutcome: 'failed', stage: 'requesting' });
    expect(panel().getAttribute('data-agent-run-activity')).toBe('working');
    expect(panel().getAttribute('role')).toBe('status');
    expect(panel().getAttribute('aria-live')).toBe('polite');
    expect(screen.getByText('Working')).toBeTruthy();
    expect(panel().className).not.toContain('border-l-danger');
  });

  it('still shows the status sentence as its own readable line', () => {
    renderPanel({ stage: 'finished' });
    expect(screen.getByText(statusMessage(STATUS_CODE)).tagName).toBe('P');
  });
});

describe('AgentRunStatusPanel separates working from waiting', () => {
  it('spends the accent border only on the states blocked on the operator', () => {
    for (const stage of ALL_STAGES) {
      renderPanel({ stage });
      const accented = panel().className.includes('border-accent');
      expect(accented).toBe(WAITING_STAGES.includes(stage));
      cleanup();
    }
  });

  it('shows the single in-flight indicator only while the agent is working', () => {
    for (const stage of ALL_STAGES) {
      renderPanel({ stage });
      const indicators = document.querySelectorAll(
        '[data-agent-run-inflight]',
      );
      expect(indicators).toHaveLength(WORKING_STAGES.includes(stage) ? 1 : 0);
      cleanup();
    }
  });

  it('animates nothing but that one indicator, and hides it from assistive technology', () => {
    renderPanel({ stage: 'executing' });
    const animated = Array.from(panel().querySelectorAll('*')).filter((node) =>
      (node.getAttribute('class') ?? '').split(/\s+/).includes('animate-spin'),
    );
    expect(animated).toHaveLength(1);
    expect(animated[0]?.getAttribute('data-agent-run-inflight')).toBe('true');
    expect(animated[0]?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('AgentRunStatusPanel turn progress', () => {
  it('names the company the bytes actually go to while an OpenAI turn streams', () => {
    // AX12: the stream sentence is source-scoped, so a BYO-key OpenAI run
    // never reads that its request went to Gemini.
    renderPanel({
      runSource: 'openai-browser',
      stage: 'requesting',
      streamStage: 'request-sent',
    });
    expect(screen.getByText('Request sent to OpenAI…')).toBeTruthy();
    expect(panel().textContent).not.toContain('Gemini');
  });

  it('shows the closed stream copy and one tick per wire stage while requesting', () => {
    renderPanel({ stage: 'requesting', streamStage: 'request-sent' });
    expect(screen.getByText(STREAM_STAGE_COPY['request-sent'])).toBeTruthy();
    expect(panel().getAttribute('data-agent-run-stream-stage')).toBe(
      'request-sent',
    );
    const ticks = panel().querySelectorAll("[aria-hidden='true'] > span");
    expect(ticks).toHaveLength(AGENT_TURN_STREAM_STAGES.length);
  });

  it('marks exactly the stages the turn has reached, in wire order', () => {
    for (const [index, stage] of AGENT_TURN_STREAM_STAGES.entries()) {
      renderPanel({ stage: 'requesting', streamStage: stage });
      const ticks = Array.from(
        panel().querySelectorAll<HTMLElement>("[aria-hidden='true'] > span"),
      ).map((tick) =>
        tick.className.includes('bg-accent-muted')
          ? 'done'
          : tick.className.includes('bg-accent')
            ? 'current'
            : 'pending',
      );
      expect(ticks).toEqual(
        AGENT_TURN_STREAM_STAGES.map((_, position) =>
          position < index ? 'done' : position === index ? 'current' : 'pending',
        ),
      );
      cleanup();
    }
  });

  it('draws no turn progress outside a streaming request', () => {
    renderPanel({ stage: 'executing', streamStage: 'validating' });
    expect(panel().getAttribute('data-agent-run-stream-stage')).toBeNull();
    expect(screen.getByText(statusMessage(STATUS_CODE))).toBeTruthy();
    expect(panel().querySelectorAll("[aria-hidden='true'] > span")).toHaveLength(
      0,
    );
  });
});

describe('AgentRunStatusPanel wait estimate (AX12)', () => {
  // Built through the real derivation on purpose: these renders are the
  // surface half of the module's honesty proof, so a module that starts
  // inventing numbers turns them red without any test edit.
  function latency(recentLatenciesMs: readonly number[]) {
    return {
      requestCount: recentLatenciesMs.length,
      totalLatencyMs: recentLatenciesMs.reduce((sum, ms) => sum + ms, 0),
      maxLatencyMs: recentLatenciesMs.reduce((max, ms) => Math.max(max, ms), 0),
      lastLatencyMs: recentLatenciesMs[recentLatenciesMs.length - 1] ?? null,
      recentLatenciesMs,
    };
  }
  const TYPICAL = agentRunWaitEstimateV1(latency([1_000, 1_000, 1_000]), 1_500);
  const LONGER = agentRunWaitEstimateV1(latency([1_000, 1_000, 1_000]), 5_000);
  const FIRST_TURN = agentRunWaitEstimateV1(latency([]), 3_000);

  function waitText(): string | null {
    return (
      document.querySelector('[data-testid="agent-run-wait-estimate"]')
        ?.textContent ?? null
    );
  }

  it('renders the measured figure only while a request is streaming', () => {
    renderPanel({
      stage: 'requesting',
      streamStage: 'request-sent',
      waitEstimate: TYPICAL,
    });
    expect(waitText()).toContain('Usually about 1s in this session');
    expect(waitText()).toContain('(3 turns so far)');
    expect(waitText()).toContain('2s on this one');
    cleanup();
    // Same estimate, non-streaming stage: nothing renders.
    renderPanel({
      stage: 'executing',
      streamStage: 'validating',
      waitEstimate: TYPICAL,
    });
    expect(waitText()).toBeNull();
    cleanup();
    // Streaming stage but no stream progress yet: nothing renders.
    renderPanel({ stage: 'requesting', streamStage: null, waitEstimate: TYPICAL });
    expect(waitText()).toBeNull();
  });

  it('renders only the elapsed figure on a first turn with no samples', () => {
    renderPanel({
      stage: 'requesting',
      streamStage: 'request-sent',
      waitEstimate: FIRST_TURN,
    });
    // The whole sentence, pinned: one measured figure and no invented one.
    expect(waitText()).toBe(
      '3s so far. This session has no earlier turn to compare it with.',
    );
    expect(waitText()).not.toContain('Usually about');
  });

  it('never renders a countdown, a percentage, or a future-tense estimate', () => {
    for (const waitEstimate of [TYPICAL, LONGER, FIRST_TURN]) {
      renderPanel({
        stage: 'requesting',
        streamStage: 'provider-response',
        waitEstimate,
      });
      const text = waitText() ?? '';
      expect(text).not.toMatch(/\d+\s*%/);
      expect(text).not.toMatch(
        /\b(?:left|remaining|should (?:be )?(?:done|finish))\b/i,
      );
      cleanup();
    }
  });

  it('states the deadline with both halves of its meaning once a wait runs long', () => {
    renderPanel({
      stage: 'requesting',
      streamStage: 'provider-response',
      waitEstimate: LONGER,
    });
    const text = waitText() ?? '';
    // docs/AUTOMATION.md: the 45-second deadline is client-side cancellation
    // and local settlement only. Naming the limit without the second half
    // would claim a power the app does not have.
    expect(text).toMatch(/45-second/);
    expect(text).toMatch(/cannot stop work already started at the provider/i);
    cleanup();
    // A wait inside the typical band does not raise the deadline at all.
    renderPanel({
      stage: 'requesting',
      streamStage: 'provider-response',
      waitEstimate: TYPICAL,
    });
    expect(waitText()).not.toMatch(/45-second/);
  });

  it('labels every comparison as this session’s and counts its samples', () => {
    renderPanel({
      stage: 'requesting',
      streamStage: 'request-sent',
      waitEstimate: LONGER,
    });
    expect(waitText()).toContain('in this session');
    expect(waitText()).toContain('(3 turns so far)');
  });
});
