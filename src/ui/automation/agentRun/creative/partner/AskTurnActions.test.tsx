// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation } from './AskConversation';
import { AskTurnAgain, AskTurnCopy } from './AskTurnActions';
import { ASK_STEP_COPY } from './askStepCopy';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
function setClipboard(writeText?: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
});


describe('AskTurnAgain', () => {
  it('reads Ask Again, always visible, and calls the reuse path with the message id and itself as the owner', () => {
    const onUseRequestAsDraft = vi.fn();
    render(<AskTurnAgain messageId="r1" onUseRequestAsDraft={onUseRequestAsDraft} />);
    const button = screen.getByRole('button', { name: ASK_STEP_COPY.askAgain });
    expect(button.className).not.toMatch(/opacity-0/u);
    fireEvent.click(button);
    expect(onUseRequestAsDraft).toHaveBeenCalledWith('r1', button);
  });

  it('stays focusable, says why and does nothing while reuse is refused', () => {
    const onUseRequestAsDraft = vi.fn();
    render(<><p id="reuse-reason">Finish typing first.</p>
      <AskTurnAgain messageId="r1" onUseRequestAsDraft={onUseRequestAsDraft} disabledReason="Finish typing first." reasonId="reuse-reason" /></>);
    const button = screen.getByRole('button', { name: ASK_STEP_COPY.askAgain }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe('reuse-reason');
    expect(button.title).toBe('Finish typing first.');
    fireEvent.click(button);
    expect(onUseRequestAsDraft).not.toHaveBeenCalled();
  });

  it('is not described by a reason while reuse is allowed, and names the review path when given it', () => {
    render(<AskTurnAgain messageId="r1" onUseRequestAsDraft={vi.fn()} reasonId="reuse-reason" label={ASK_STEP_COPY.askAgainReview} />);
    const button = screen.getByRole('button', { name: ASK_STEP_COPY.askAgainReview });
    expect(button.hasAttribute('aria-describedby')).toBe(false);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
  });

  it('is never on the turn in progress: no hover control hangs off the request bubble', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} onUseRequestAsDraft={vi.fn()}
      messages={[{ id: 'r1', role: 'user', text: 'Make it warmer', reply: 'Warmer', replyDrafted: true, unkept: true }]} />);
    expect(document.querySelector('[data-ask-turn-again]')).toBeNull();
  });
});

describe('AskTurnCopy', () => {
  it('is omitted when the clipboard API is unavailable', () => {
    setClipboard(undefined);
    render(<AskTurnCopy text="Keep the label crisp" />);
    expect(document.querySelector('[data-ask-turn-copy]')).toBeNull();
  });

  it('says it could not copy, without rejecting, when clipboard.writeText fails', async () => {
    const writeText = vi.fn(async () => { throw new Error('denied'); });
    setClipboard(writeText);
    render(<AskTurnCopy text="Make it brighter" />);
    const button = screen.getByRole('button', { name: ASK_STEP_COPY.copy });
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledOnce();
    expect(button.textContent).toBe(ASK_STEP_COPY.copyFailed);
  });
});
