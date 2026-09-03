// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from '@/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation';
import { AgentRunSourceSelector } from './AgentRunSourceSelector';

// Without this, every render in this file accumulated in one document, so a
// `getByTestId` that should match one disclosure matched all of them.
afterEach(cleanup);

describe('Agent Run source selector presentations', () => {
  it('renders the shipped keyless presentation without provider controls or copy', () => {
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    expect(screen.getAllByText('Local planner').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Gemini/i)).toBeNull();
    expect(screen.queryByText(/chosen automatically/i)).toBeNull();
    expect(screen.queryByTestId('agent-run-source-gemini')).toBeNull();
  });

  it('keeps the development companion presentation intact', () => {
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion
      />,
    );

    expect(screen.getByText(/chosen automatically/i)).toBeTruthy();
    expect(screen.getByTestId('agent-run-source-gemini')).toBeTruthy();
  });

  // IMP30 lane B: the disclosure now states that it opens, and the effective
  // source line wraps instead of being clipped by `truncate`.
  it('marks itself as expandable and keeps the effective source unclipped', () => {
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    const disclosure = screen.getByTestId('agent-run-source-disclosure');
    expect(disclosure.tagName).toBe('DETAILS');
    const summary = disclosure.querySelector('summary');
    expect(summary?.getAttribute('aria-label')).toBe('Run source');
    expect(summary?.querySelector('svg')).toBeTruthy();
    const effective = screen.getByTestId('agent-run-source-summary');
    expect(effective.textContent).toBe('Local planner');
    expect(effective.className).not.toContain('truncate');
  });

  it('offers no BYO-key source when the caller supplies none', () => {
    // ADR 0046. The default artifact passes an empty list because the transports
    // are not compiled into it at all; an agentic build with no stored key
    // passes an empty list too. Both must look exactly like today.
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    expect(screen.queryByTestId('agent-run-source-openai-browser')).toBeNull();
    expect(screen.queryByTestId('agent-run-source-gemini-browser')).toBeNull();
    expect(screen.queryByText(/your API key/i)).toBeNull();
  });

  it('names the destination and the operator’s own key on every BYO-key option', () => {
    render(
      <AgentRunSourceSelector
        browserProviderSources={['openai-browser', 'gemini-browser']}
        choice="openai-browser"
        companionReady={false}
        disabled={false}
        effective="openai-browser"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    // The local planner stays offered alongside; a BYO-key build does not lose
    // the keyless path.
    expect(screen.getByTestId('agent-run-source-local-planner')).toBeTruthy();
    expect(screen.getByTestId('agent-run-source-openai-browser')).toBeTruthy();
    expect(screen.getByTestId('agent-run-source-gemini-browser')).toBeTruthy();
    // The consequential facts must be on the card itself, not buried elsewhere:
    // where the bytes go, whose key pays, and that review is unchanged.
    expect(screen.getByText(/directly to OpenAI/)).toBeTruthy();
    expect(screen.getByText(/directly to Google/)).toBeTruthy();
    expect(screen.getAllByText(/API key stored on this device/)).toHaveLength(2);
    expect(screen.getAllByText(/still needs your review/)).toHaveLength(2);
    // Selecting a source is not consent to spend the key; the run's own arming
    // gesture is. This renderer must never imply otherwise.
    expect(screen.getByTestId('agent-run-source-summary').textContent)
      .toBe('OpenAI (your API key)');
  });

  it('locks the BYO-key options while a run is live, like every other source', () => {
    render(
      <AgentRunSourceSelector
        browserProviderSources={['openai-browser']}
        choice="openai-browser"
        companionReady={false}
        disabled
        effective="openai-browser"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    // The lock is the enclosing fieldset, which is how every source is locked
    // uniformly. `input.disabled` reflects only the input's own attribute, so
    // asserting on it would pass whether or not the BYO option were inside.
    const fieldset = screen.getByTestId<HTMLFieldSetElement>('agent-run-source-selector');
    expect(fieldset.disabled).toBe(true);
    expect(fieldset.contains(screen.getByTestId('agent-run-source-openai-browser'))).toBe(true);
  });

  it('projects starters from the planner intent identities rather than a copied list', () => {
    const singleEditStarters = KEYLESS_LOCAL_PLANNER_STARTERS_V1.filter(
      (starter) => starter.kind === 'single-edit',
    );
    expect(singleEditStarters).toHaveLength(
      KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length,
    );
    for (const starter of singleEditStarters) {
      expect(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1).toContain(starter.intent);
      expect(starter.goal).toEqual(expect.any(String));
    }
  });
});
