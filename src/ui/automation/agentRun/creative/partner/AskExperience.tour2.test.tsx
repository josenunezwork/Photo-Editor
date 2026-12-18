// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { useEditorStore } from '@/state/editorStore';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY, ASK_THREAD_COPY, askStageCopy } from './askCopy';
import { ASK_REFUSAL_STARTER_COUNT, askRankedStarters } from './AskStartingPoints';
import { resetAskAreaState } from './area/askAreaState';

/*
 * ASKTOUR2: what Ask says after a request that did not run to a draft (stopped, failed, refused) answers that request:
 * it sits under the person's words, said once in view, and a refusal that suggests a starting point shows some.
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

const visible = (element: Element) => !element.closest('.sr-only') && !element.closest('[aria-hidden="true"]');
const shown = (element: Element) => !element.closest('.sr-only');

function expectUnderRequest(text: string) {
  const lines = screen.getAllByText(text).filter(shown);
  expect(lines).toHaveLength(1);
  const line = lines[0]!;
  expect(line.closest('[data-ask-conversation="true"]')).not.toBeNull();
  const request = document.querySelector('[data-ask-request="true"]')!;
  expect(request.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Still announced once: the live region keeps the words for assistive technology, the visible copy is not read twice.
  expect(screen.getByRole('status').textContent).toContain(text);
  expect(screen.getAllByText(text).filter(visible)).toHaveLength(0);
}

describe('Ask tour 2: a request that ends without a draft', () => {
  it('says Stopped under the request it stopped', () => {
    const view: CreativeAssignmentViewV1 = creativeAssignmentViewFixtureV1({ execution: 'stopped', announcement: { id: 's', code: 'stopped' } });
    render(<AskExperience {...props({ view })} />);
    const line = askStageCopy(view);
    const lines = screen.getAllByText(line).filter(shown);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.closest('[data-ask-conversation="true"]')).not.toBeNull();
    const request = document.querySelector('[data-ask-request="true"]')!;
    expect(request.compareDocumentPosition(lines[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says a failure under the request that failed, announced once', () => {
    const view = creativeAssignmentViewFixtureV1({ refusal: 'provider-unavailable', announcement: null });
    render(<AskExperience {...props({ view })} />);
    expectUnderRequest(ASK_REFUSAL_COPY['provider-unavailable']);
  });

  it('shows the starting points a refusal points at, under it', () => {
    const base = creativeAssignmentViewFixtureV1();
    const view: CreativeAssignmentViewV1 = { ...base, refusal: 'unsupported', brief: { ...base.brief!, clauses: [{ ...base.brief!.clauses[0]!, support: 'unsupported' }] } };
    const onInput = vi.fn();
    render(<AskExperience {...props({ view, onInput })} />);
    expectUnderRequest(ASK_THREAD_COPY.cannot);
    const group = screen.getByRole('group', { name: ASK_COPY.starters });
    expect(group.closest('[data-ask-conversation="true"]')).not.toBeNull();
    const chips = within(group).getAllByRole('button');
    expect(chips.length).toBeGreaterThanOrEqual(2);
    expect(chips.length).toBeLessThanOrEqual(ASK_REFUSAL_STARTER_COUNT);
    expect(chips.map(chip => chip.textContent)).toEqual(askRankedStarters({ area: false }).leadingTiles.slice(0, chips.length).map(starter => starter.label));
    fireEvent.click(chips[0]!);
    expect(onInput).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: askRankedStarters({ area: false }).leadingTiles[0]!.text }));
  });
});

describe('Ask tour 2: More Options names how Ask runs in plain words', () => {
  it('labels the device-or-model group by what it decides in Pro, keeping its data attribute', () => {
    const initialMode = useEditorStore.getState().experienceMode;
    useEditorStore.setState({ experienceMode: 'pro' });
    onTestFinished(() => { useEditorStore.setState({ experienceMode: initialMode }); });
    render(<AskExperience {...props({ slots: { advanced: <p>Device or model</p> } })} />);
    const popover = document.querySelector('[data-ask-options-popover="true"]') as HTMLElement;
    const group = within(popover).getByRole('group', { name: 'How Ask runs' });
    expect(group.getAttribute('data-ask-option-group')).toBe('engine');
    within(group).getByText('Device or model');
  });
});
