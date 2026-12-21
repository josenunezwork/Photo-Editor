// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY, ASK_THREAD_COPY } from './askCopy';
import { resetAskAreaState } from './area/askAreaState';

/*
 * A request that ends without a draft says "Try again" or "Try saying it another way"; the row under it gives that step.
 * Try Again sends the same words through the box's own path, once, and only on a click. Edit Words puts them back.
 */

afterEach(() => {
  cleanup();
  resetAskAreaState();
});

const messages = [{ id: 'request-1', role: 'user' as const, text: 'warmer' }];

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, ...overrides };
}

const failed = (refusal: CreativeAssignmentViewV1['refusal'], patch: Partial<CreativeAssignmentViewV1> = {}) =>
  creativeAssignmentViewFixtureV1({ execution: 'idle', refusal, announcement: null, ...patch });
const outcome = () => document.querySelector('[data-ask-outcome="true"]') as HTMLElement | null;
const tryAgain = () => within(outcome()!).queryByRole('button', { name: ASK_COPY.tryAgain });
const sends = (onInput: ReturnType<typeof vi.fn>) => onInput.mock.calls.filter(([input]) => input.type === 'submit' || input.type === 'steer');

describe('Ask: Try Again under a failed or stopped request', () => {
  it.each(['internal-failure', 'provider-unavailable', 'cancelled'] as const)('offers Try Again after %s and sends the words once', refusal => {
    const onInput = vi.fn();
    render(<AskExperience {...props({ view: failed(refusal), onInput })} />);
    expect(within(outcome()!).getByText(ASK_REFUSAL_COPY[refusal])).toBeTruthy();
    const chip = tryAgain()!;
    expect(chip).not.toBeNull();
    expect(chip.getAttribute('data-ask-outcome-retry')).toBe('true');
    // Nothing is sent until the person clicks.
    expect(sends(onInput)).toHaveLength(0);
    fireEvent.click(chip);
    expect(sends(onInput)).toHaveLength(1);
    expect(sends(onInput)[0]![0]).toEqual(expect.objectContaining({ text: 'warmer' }));
    // A second click before the view moves sends nothing, and the chip says it is waiting.
    fireEvent.click(chip);
    fireEvent.click(chip);
    expect(sends(onInput)).toHaveLength(1);
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it('can be used again when the send was refused, so the chip is not dim for good', () => {
    const onInput = vi.fn(() => ({ code: 'refused' as const, reason: 'busy' as const }));
    render(<AskExperience {...props({ view: failed('internal-failure'), onInput })} />);
    fireEvent.click(tryAgain()!);
    expect(tryAgain()!.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(tryAgain()!);
    expect(sends(onInput)).toHaveLength(2);
  });

  it('can be used again when sending threw', () => {
    const onInput = vi.fn(() => { throw new Error('lost'); });
    render(<AskExperience {...props({ view: failed('internal-failure'), onInput })} />);
    fireEvent.click(tryAgain()!);
    expect(tryAgain()!.hasAttribute('aria-disabled')).toBe(false);
  });

  it('can be used again when the same request runs and fails a second time', () => {
    const onInput = vi.fn(() => ({ code: 'accepted' as const }));
    const mounted = render(<AskExperience {...props({ view: failed('internal-failure'), onInput })} />);
    fireEvent.click(tryAgain()!);
    fireEvent.click(tryAgain()!);
    expect(sends(onInput)).toHaveLength(1);
    mounted.rerender(<AskExperience {...props({ view: creativeAssignmentViewFixtureV1({ execution: 'interpreting', viewRevision: 2 }), onInput })} />);
    mounted.rerender(<AskExperience {...props({ view: failed('internal-failure', { viewRevision: 3 }), onInput })} />);
    expect(tryAgain()!.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(tryAgain()!);
    expect(sends(onInput)).toHaveLength(2);
  });

  it('never opens or connects the engine', () => {
    const onInput = vi.fn(), onOpenEngine = vi.fn(), onConnectEngine = vi.fn();
    render(<AskExperience {...props({ view: failed('internal-failure'), onInput, onOpenEngine, onConnectEngine })} />);
    fireEvent.click(tryAgain()!);
    expect(onOpenEngine).not.toHaveBeenCalled();
    expect(onConnectEngine).not.toHaveBeenCalled();
    expect(onInput.mock.calls.every(([input]) => input.type === 'submit' || input.type === 'steer')).toBe(true);
  });

  it('stays focusable but refuses the click while the box cannot send', () => {
    const base = failed('internal-failure');
    const view: CreativeAssignmentViewV1 = { ...base, actions: { ...base.actions, submit: { enabled: false, reason: 'busy' }, steer: { enabled: false, reason: 'busy' } } };
    const onInput = vi.fn();
    render(<AskExperience {...props({ view, onInput })} />);
    const chip = tryAgain()! as HTMLButtonElement;
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(chip.disabled).toBe(false);
    fireEvent.click(chip);
    expect(sends(onInput)).toHaveLength(0);
  });

  it.each(['stopping', 'stopped'] as const)('offers no Try Again while %s: only Continue is accepted then', execution => {
    render(<AskExperience {...props({ view: failed('cancelled', { execution }) })} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.tryAgain })).toBeNull();
  });

  it('offers Edit Words for a request it could not plan: the box gets the words, nothing is sent', async () => {
    const onInput = vi.fn();
    function Harness() {
      const [draft, setDraft] = useState<AskExperienceProps['draft']>({ text: '', context: null });
      return <AskExperience {...props({ view: failed('invalid-plan'), onInput, draft, onDraftChange: setDraft })} />;
    }
    render(<Harness />);
    expect(tryAgain()).toBeNull();
    fireEvent.click(within(outcome()!).getByRole('button', { name: ASK_COPY.editWords }));
    const box = document.querySelector('textarea')!;
    expect(box.value).toBe('warmer');
    expect(document.activeElement).toBe(box);
    expect(onInput).not.toHaveBeenCalled();
  });

  it('leaves an unsupported request with its starters and no Try Again', () => {
    const base = creativeAssignmentViewFixtureV1();
    const view: CreativeAssignmentViewV1 = { ...base, refusal: 'unsupported', brief: { ...base.brief!, clauses: [{ ...base.brief!.clauses[0]!, support: 'unsupported' }] } };
    render(<AskExperience {...props({ view })} />);
    expect(within(outcome()!).getByText(ASK_THREAD_COPY.cannot)).toBeTruthy();
    expect(screen.getByRole('group', { name: ASK_COPY.starters })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ASK_COPY.tryAgain })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.editWords })).toBeNull();
  });
});

describe('Ask: one way to run a failed request again', () => {
  const stubClipboard = () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => undefined) } });
    onTestFinished(() => {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    });
  };
  // Every retry-like control a failed request can show: the outcome's Try Again or Edit Words, and Ask Again under the bubble.
  const retryControls = () => Array.from(document.querySelectorAll('[data-ask-outcome-retry], [data-ask-outcome-edit], [data-ask-latest-actions] [data-ask-turn-again]'));
  const unsupported = () => {
    const base = creativeAssignmentViewFixtureV1();
    return { ...base, refusal: 'unsupported', brief: { ...base.brief!, clauses: [{ ...base.brief!.clauses[0]!, support: 'unsupported' }] } } as CreativeAssignmentViewV1;
  };
  it.each([
    ['internal-failure', () => failed('internal-failure'), '[data-ask-outcome-retry]'],
    ['provider-unavailable', () => failed('provider-unavailable'), '[data-ask-outcome-retry]'],
    ['cancelled', () => failed('cancelled'), '[data-ask-outcome-retry]'],
    ['invalid-plan', () => failed('invalid-plan'), '[data-ask-outcome-edit]'],
    ['stopped', () => failed('cancelled', { execution: 'stopped' }), '[data-ask-latest-actions] [data-ask-turn-again]'],
    ['unsupported', unsupported, '[data-ask-latest-actions] [data-ask-turn-again]'],
  ] as const)('%s shows exactly one retry control, and Copy stays', (_state, view, shown) => {
    stubClipboard();
    const onUseRequestAsDraft = vi.fn();
    render(<AskExperience {...props({ view: view(), onUseRequestAsDraft })} />);
    const controls = retryControls();
    expect(controls).toHaveLength(1);
    expect(controls[0]!.matches(shown)).toBe(true);
    expect(document.querySelector('[data-ask-latest-actions] [data-ask-turn-copy]')).not.toBeNull();
  });

  it('the one Try Again is the chip that sends the words, not Ask Again', () => {
    stubClipboard();
    const onInput = vi.fn(), onUseRequestAsDraft = vi.fn();
    render(<AskExperience {...props({ view: failed('internal-failure'), onInput, onUseRequestAsDraft })} />);
    fireEvent.click(tryAgain()!);
    expect(sends(onInput)).toHaveLength(1);
    expect(onUseRequestAsDraft).not.toHaveBeenCalled();
  });
});

