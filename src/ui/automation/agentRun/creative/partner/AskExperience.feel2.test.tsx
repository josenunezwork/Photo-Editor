// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY, askStageCopy } from './askCopy';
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
const visibleStops = () => screen.queryAllByRole('button', { name: ASK_COPY.stop }).filter(visible);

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
  it('holds each stage on screen instead of flashing three in a row, and leaves at once when the work ends', () => {
    vi.useFakeTimers();
    const line = () => document.querySelector('[data-ask-working="true"] p > span:last-child')?.textContent ?? null;
    const view = render(<AskExperience {...props({ view: running('interpreting') })} />);
    expect(line()).toBe(askStageCopy(running('interpreting')));
    // On the device the next two stages arrive within a few frames.
    act(() => { vi.advanceTimersByTime(20); });
    view.rerender(<AskExperience {...props({ view: running('proposing') })} />);
    act(() => { vi.advanceTimersByTime(20); });
    view.rerender(<AskExperience {...props({ view: running('rendering') })} />);
    expect(line()).toBe(askStageCopy(running('interpreting')));
    // Once the first line has had its time, the line is the stage the work is at now; the one in between is never shown.
    act(() => { vi.advanceTimersByTime(400); });
    expect(line()).toBe(askStageCopy(running('rendering')));
    // The last line stays its own 400 ms once the work ends, then leaves.
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    expect(line()).toBe(askStageCopy(running('rendering')));
    act(() => { vi.advanceTimersByTime(400); });
    expect(line()).toBeNull();
  });

  it('shows no working line for a run that answers within 150 ms of starting', () => {
    vi.useFakeTimers();
    const line = () => document.querySelector('[data-ask-working="true"]');
    const view = render(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    view.rerender(<AskExperience {...props({ view: running('interpreting') })} />);
    act(() => { vi.advanceTimersByTime(120); });
    expect(line()).toBeNull();
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    act(() => { vi.advanceTimersByTime(600); });
    expect(line()).toBeNull();
    view.rerender(<AskExperience {...props({ view: running('interpreting') })} />);
    act(() => { vi.advanceTimersByTime(160); });
    expect(line()).not.toBeNull();
    view.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1() })} />);
    act(() => { vi.advanceTimersByTime(100); });
    expect(line()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(300); });
    expect(line()).toBeNull();
  });
});

describe('Ask feel: a first request is acknowledged', () => {
  it('lists the acknowledged words as the latest request with the working line and its Stop, and no empty-state starters', () => {
    const onStop = vi.fn();
    render(<AskExperience {...props({ messages: [], canAdmitCurrentPhoto: true,
      acknowledged: { id: 'request-1', text: 'Brighter', line: 'Reading your request…', onStop } })} />);
    const request = document.querySelector('[data-ask-request="true"]')!;
    expect(request.textContent).toBe('Brighter');
    const working = document.querySelector('[data-ask-working="true"]')!;
    expect(working.textContent).toContain('Reading your request…');
    expect(request.compareDocumentPosition(working) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[data-ask-starter-tile]')).toBeNull();
    visibleStops()[0]!.click();
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('does not call an open photo that is being checked "no photo"', () => {
    render(<AskExperience {...props({ messages: [], canAdmitCurrentPhoto: false, checkingPhoto: true, draft: { text: 'Brighter', context: null } })} />);
    expect(screen.queryByText(ASK_COPY.noPhoto)).toBeNull();
    expect(screen.queryByText(ASK_COPY.noSourceDraft)).toBeNull();
    expect(document.querySelector('[data-ask-photo-target="true"]')).toBeNull();
  });
});
