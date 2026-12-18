// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY, askStageCopy } from './askCopy';
import { AskOptionAction } from './askOptionsClose';
import { resetAskAreaState } from './area/askAreaState';

/*
 * ASKTOUR: one Ask request walked state by state. Each case pins what a person sees in one glance: where the work is
 * said, that it is visibly alive, what to do next, and that it is said once in plain words.
 */

afterEach(() => {
  cleanup();
  resetAskAreaState();
});

const messages = [{ id: 'request-1', role: 'user' as const, text: 'Make it warmer and brighter' }];

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, ...overrides };
}

function running(execution: CreativeAssignmentViewV1['execution']): CreativeAssignmentViewV1 {
  const view = creativeAssignmentViewFixtureV1({ execution, announcement: { id: 'working', code: 'working' } });
  return { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'busy' }, steer: { enabled: false, reason: 'busy' } } };
}

const visible = (element: Element) => !element.closest('.sr-only');

describe('Ask tour: a running request', () => {
  it.each(['interpreting', 'proposing', 'rendering', 'evaluating'] as const)('narrates %s under the request with a live mark; the send button is its Stop', execution => {
    const onInput = vi.fn();
    render(<AskExperience {...props({ view: running(execution), onInput })} />);
    const working = document.querySelector('[data-ask-working="true"]');
    expect(working).not.toBeNull();
    // It answers the request: it follows the person's words in the conversation, not a band at the top of the column.
    const request = document.querySelector('[data-ask-request="true"]')!;
    expect(request.compareDocumentPosition(working!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(working!.closest('[data-ask-conversation="true"]')).not.toBeNull();
    expect(working!.textContent).toContain(askStageCopy(running(execution)));
    expect(working!.querySelector('[data-ask-working-mark="true"]')).not.toBeNull();
    // Said once in view: the band's copy of the stage leaves the view.
    expect(screen.getAllByText(askStageCopy(running(execution))).filter(visible)).toHaveLength(1);
    expect(within(working as HTMLElement).queryByRole('button')).toBeNull();
    fireEvent.click(document.querySelector('[data-testid="drive-ask-stop"]')!);
    expect(onInput).toHaveBeenCalledWith({ type: 'stop' });
    expect(document.querySelectorAll('[data-ask-stop="true"]')).toHaveLength(1);
  });

  it('says the running stages in plain sentence case', () => {
    for (const execution of ['interpreting', 'proposing', 'rendering', 'evaluating', 'pause-requested', 'paused', 'stopping', 'stopped', 'awaiting-choice'] as const) {
      const line = askStageCopy(creativeAssignmentViewFixtureV1({ execution }));
      const capitalised = line.split(/(?<=[.?!])\s+/u).flatMap(sentence => sentence.split(' ').slice(1))
        .filter(word => /^[A-Z][a-z]/u.test(word) && word !== 'Continue' && word !== 'Stop');
      expect(capitalised, line).toEqual([]);
    }
  });

  it('tells a person what they can do after a pause or a stop', () => {
    expect(askStageCopy(creativeAssignmentViewFixtureV1({ execution: 'paused' }))).toContain(ASK_COPY.resume);
    // Both work after Stop: new words start at once, and Continue goes back to what was stopped.
    expect(askStageCopy(creativeAssignmentViewFixtureV1({ execution: 'stopped' }))).toBe('Stopped. Type a new request, or choose Continue to pick up where you left off.');
  });

  it('does not read a busy box as a failure', () => {
    expect(ASK_REFUSAL_COPY.busy).not.toMatch(/try again/iu);
  });
});

describe('Ask tour: failures and keeping', () => {
  it('says what failed and what to do in plain words', () => {
    for (const reason of ['provider-unavailable', 'proof-unavailable', 'cancelled'] as const) {
      expect(ASK_REFUSAL_COPY[reason], reason).not.toMatch(/retained|exact draft|selected model/iu);
    }
    expect(ASK_REFUSAL_COPY['provider-unavailable']).toMatch(/try again/iu);
  });

  it('says Keeping once while a Keep settles', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    render(<AskExperience {...props({ view: { ...checked, publication: 'committing' } })} />);
    const band = document.querySelector(`[id$="-stage"]`)!;
    expect(band.textContent).toBe(ASK_COPY.keeping);
    expect(band.className).toContain('sr-only');
  });
});

describe('Ask tour: More Options reads as a menu (Pro)', () => {
  const initialMode = useEditorStore.getState().experienceMode;
  beforeEach(() => { useEditorStore.setState({ experienceMode: 'pro' }); });
  afterEach(() => { useEditorStore.setState({ experienceMode: initialMode }); });
  it('groups its rows under labels and keeps every action and its name, with no Use as Draft rows', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    render(<AskExperience {...props({ view: checked, onMarkArea: vi.fn(), onUseRequestAsDraft: vi.fn(),
      slots: { optionActions: <AskOptionAction onAction={vi.fn()}>Follow This Edit…</AskOptionAction>, advanced: <p>Device or model</p> } })} />);
    const popover = document.querySelector('[data-ask-options-popover="true"]') as HTMLElement;
    const groups = [...popover.querySelectorAll('[data-ask-option-group]')].map(group => group.getAttribute('data-ask-option-group'));
    expect(groups).toEqual(['essentials', 'request', 'reuse', 'engine']);
    const request = within(popover).getByRole('group', { name: ASK_COPY.optionGroups.request });
    for (const name of [ASK_COPY.latestRequest, ASK_COPY.interpretation]) within(request).getByRole('button', { name });
    expect(within(request).queryByRole('button', { name: /Use as Draft/u })).toBeNull();
    within(within(popover).getByRole('group', { name: ASK_COPY.optionGroups.reuse })).getByRole('button', { name: 'Follow This Edit…' });
    within(within(popover).getByRole('group', { name: ASK_COPY.optionGroups.engine })).getByText('Device or model');
    // Launchers are menu rows: left-aligned, one height, no standing border.
    for (const name of [ASK_COPY.latestRequest, 'Follow This Edit…', ASK_COPY.interpretation]) {
      const row = within(popover).getByRole('button', { name });
      expect(row.className.split(/\s+/)).toEqual(expect.arrayContaining(['text-left', 'justify-start', 'min-h-7', 'border-transparent']));
    }
  });

  it('lists no Stop for a settled request', () => {
    render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    const popover = document.querySelector('[data-ask-options-popover="true"]') as HTMLElement;
    expect(within(popover).queryByRole('button', { name: ASK_COPY.stop })).toBeNull();
  });
});
