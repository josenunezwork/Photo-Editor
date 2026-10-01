// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { agentRunAutomaticSourceSentence } from '@/ui/automation/agentRun/workspace/copy';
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

  it.each([
    ['companion', 'local-planner', false, 'Local planner'],
    ['companion', 'gemini', true, 'Gemini (companion)'],
    ['hosted', 'local-planner', false, 'Local planner'],
    ['hosted', 'gemini', true, 'Gemini (hosted service)'],
  ] as const)('keeps the %s automatic %s note on its retained source when readiness changes', (
    providerVariant,
    effective,
    companionReady,
    effectiveLabel,
  ) => {
    const onChoose = vi.fn();
    const { rerender } = render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={companionReady}
        disabled={false}
        effective={effective}
        onChoose={onChoose}
        providerVariant={providerVariant}
        showCompanion
      />,
    );

    expect(screen.getByTestId('agent-run-source-summary').textContent).toBe(effectiveLabel);
    expect(screen.getByText(/chosen automatically/i).textContent)
      .toBe(agentRunAutomaticSourceSentence(effectiveLabel));
    expect(screen.getByText(/chosen automatically/i).textContent).toContain(effectiveLabel);
    expect(screen.getByTestId('agent-run-source-gemini')).toBeTruthy();
    for (const source of ['local-planner', 'gemini']) {
      expect(screen.getByTestId<HTMLInputElement>(`agent-run-source-${source}`).checked)
        .toBe(false);
    }
    expect(onChoose).not.toHaveBeenCalled();

    rerender(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={!companionReady}
        disabled
        effective={effective}
        onChoose={onChoose}
        providerVariant={providerVariant}
        showCompanion
      />,
    );

    expect(screen.getByTestId('agent-run-source-summary').textContent).toBe(effectiveLabel);
    expect(screen.getByText(/chosen automatically/i).textContent)
      .toBe(agentRunAutomaticSourceSentence(effectiveLabel));
    expect(screen.getByText(/chosen automatically/i).textContent).toContain(effectiveLabel);
    expect(screen.getByTestId<HTMLFieldSetElement>('agent-run-source-selector').disabled)
      .toBe(true);
    for (const source of ['local-planner', 'gemini']) {
      expect(screen.getByTestId<HTMLInputElement>(`agent-run-source-${source}`).checked)
        .toBe(false);
    }
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('keeps a defensive empty-label automatic note neutral without offering a browser provider', () => {
    const onChoose = vi.fn();
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="openai-browser"
        onChoose={onChoose}
        showCompanion
      />,
    );

    expect(screen.getByTestId('agent-run-source-summary').textContent).toBe('');
    expect(screen.getByText(/chosen automatically/i).textContent)
      .toBe(agentRunAutomaticSourceSentence(''));
    expect(screen.queryByTestId('agent-run-source-openai-browser')).toBeNull();
    expect(screen.queryByTestId('agent-run-source-gemini-browser')).toBeNull();
    expect(screen.queryByText(/OpenAI|your API key/i)).toBeNull();
    expect(onChoose).not.toHaveBeenCalled();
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
    expect(summary?.getAttribute('aria-label')).toBe('Run source — Local planner');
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

  /*
    CR8c-wire follow-up — the radios render the operator's RETAINED CHOICE.

    The defect these four cases close: `checked` was rendered from the
    EFFECTIVE source, which `resolveAgentRunSourceV1` derives from `'auto'` the
    moment no provider transport answers. On the free/offline static artifact
    the local planner is the only card and is always the effective source, so it
    rendered pre-checked, a press on it changed no checkedness and therefore
    fired no change event, and `runSourceChoice` could never leave `'auto'` —
    which is precisely the fact CR8 §2.1 constraint 1 binds the editor Guard to,
    and it made that surface unreachable on the artifact with the fewest other
    options. These cases hold the fixed rendering from both directions: nothing
    is checked until a press, and a press on the already-effective source is a
    real selection.
  */
  it('checks nothing while the choice is auto, and registers a press on the already-effective source', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <AgentRunSourceSelector
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={onChoose}
        showCompanion={false}
      />,
    );

    // The keyless-only artifact: one card, and the operator has chosen nothing.
    // A checked radio here would be the picker claiming a selection nobody made
    // — and would swallow the very press that makes it true.
    const localPlanner = screen.getByTestId<HTMLInputElement>(
      'agent-run-source-local-planner',
    );
    expect(localPlanner.checked).toBe(false);

    await user.click(localPlanner);
    expect(onChoose.mock.calls).toEqual([['local-planner']]);
  });

  it('fills the card once the keyless choice is the retained one', () => {
    render(
      <AgentRunSourceSelector
        choice="local-planner"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    expect(
      screen.getByTestId<HTMLInputElement>('agent-run-source-local-planner')
        .checked,
    ).toBe(true);
  });

  it('leaves an explicit provider seat exactly as it rendered before', () => {
    // Where the operator HAS chosen, `resolveAgentRunSourceV1` returns that
    // choice unchanged, so choice and effective already agreed and this seat is
    // byte-identical to the pre-fix rendering: Gemini filled, local planner not.
    render(
      <AgentRunSourceSelector
        choice="gemini"
        companionReady
        disabled={false}
        effective="gemini"
        onChoose={vi.fn()}
        showCompanion
      />,
    );

    expect(
      screen.getByTestId<HTMLInputElement>('agent-run-source-gemini').checked,
    ).toBe(true);
    expect(
      screen.getByTestId<HTMLInputElement>('agent-run-source-local-planner')
        .checked,
    ).toBe(false);
    // An explicit choice also retires the automatic-choice note, which is
    // the auto state's only visible form on this seat.
    expect(screen.queryByText(/chosen automatically/i)).toBeNull();
  });

  it('never pre-checks a BYO-key source that auto could not have selected', () => {
    // ADR 0046: `auto` can never resolve to a browser provider. The rendering
    // must not imply otherwise on the seat where one is merely offered.
    render(
      <AgentRunSourceSelector
        browserProviderSources={['openai-browser']}
        choice="auto"
        companionReady={false}
        disabled={false}
        effective="local-planner"
        onChoose={vi.fn()}
        showCompanion={false}
      />,
    );

    for (const testId of [
      'agent-run-source-local-planner',
      'agent-run-source-openai-browser',
    ]) {
      expect(screen.getByTestId<HTMLInputElement>(testId).checked).toBe(false);
    }
    // The summary still names the source actually in use, so an empty group is
    // never an unanswered question about what a run would do.
    expect(screen.getByTestId('agent-run-source-summary').textContent).toBe(
      'Local planner',
    );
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
