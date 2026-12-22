// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import { ASK_OPEN_PHOTO_COPY } from './askOpenPhotoCopy';
import { resetAskAreaState } from './area/askAreaState';

/* How asking feels, second pass: no control that does nothing, and a working line that can be read. */

afterEach(() => {
  cleanup();
  resetAskAreaState();
  vi.useRealTimers();
});

const messages = [{ id: 'request-1', role: 'user' as const, text: 'White background with margin' }];

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, ...overrides };
}

function running(execution: CreativeAssignmentViewV1['execution']): CreativeAssignmentViewV1 {
  const view = creativeAssignmentViewFixtureV1({ execution, announcement: { id: 'working', code: 'working' } });
  return { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'busy' }, steer: { enabled: false, reason: 'busy' } } };
}

const visible = (element: Element) => !element.closest('.sr-only') && !element.closest('details:not([open])');
const visibleStops = () => screen.queryAllByRole('button', { name: /^Stop\b/ }).filter(visible);

describe('Ask feel: Stop only while work runs', () => {
  it('shows no Stop beside a draft that is only waiting on the person\'s choice', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const waiting: CreativeAssignmentViewV1 = { ...checked, execution: 'awaiting-choice', actions: { ...checked.actions, stop: { enabled: true } } };
    render(<AskExperience {...props({ view: waiting })} />);
    expect(visibleStops()).toHaveLength(0);
    expect(document.querySelector('[data-ask-working="true"]')).toBeNull();
  });

  it('keeps Stop beside the working line while a request runs', () => {
    render(<AskExperience {...props({ view: running('rendering') })} />);
    expect(visibleStops()).toHaveLength(1);
  });
});

describe('Ask feel: the working line can be read', () => {

  it('shows no working line for a run that answers within 400 ms of starting', () => {
    vi.useFakeTimers();
    const line = () => document.querySelector('[data-ask-working="true"]');
    const view = render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    view.rerender(<AskExperience {...props({ view: running('interpreting') })} />);
    act(() => { vi.advanceTimersByTime(380); });
    expect(line()).toBeNull();
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    act(() => { vi.advanceTimersByTime(600); });
    expect(line()).toBeNull();
    view.rerender(<AskExperience {...props({ view: running('interpreting') })} />);
    // Work that does last is said, and its line leaves with the answer.
    act(() => { vi.advanceTimersByTime(410); });
    expect(line()).not.toBeNull();
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    expect(line()).toBeNull();
  });
});

describe('Ask feel: a first request is acknowledged', () => {

  it('does not call an open photo that is being checked "no photo"', () => {
    render(<AskExperience {...props({ messages: [], canAdmitCurrentPhoto: false, checkingPhoto: true, draft: { text: 'Brighter', context: null } })} />);
    expect(screen.queryByText(ASK_COPY.noPhoto)).toBeNull();
    expect(screen.queryByText(ASK_OPEN_PHOTO_COPY.wordsWaiting)).toBeNull();
    expect(document.querySelector('[data-ask-photo-target="true"]')).toBeNull();
  });
});
