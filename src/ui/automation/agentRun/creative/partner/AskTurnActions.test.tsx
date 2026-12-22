// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation } from './AskConversation';
import { ASK_TURN_COPY_CONFIRM_MS, AskTurnAgain, AskTurnCopy } from './AskTurnActions';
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

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query,
    addEventListener: () => undefined, removeEventListener: () => undefined }));
}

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

  it('twinkles its spark on hover, and under reduced motion the spark stays still', () => {
    stubReducedMotion(false);
    const moving = render(<AskTurnAgain messageId="r1" onUseRequestAsDraft={vi.fn()} />);
    expect(document.querySelector('[data-ask-turn-action="again"] path:last-child')!.getAttribute('class')).toContain('rotate-45');
    moving.unmount();
    stubReducedMotion(true);
    render(<AskTurnAgain messageId="r1" onUseRequestAsDraft={vi.fn()} />);
    expect(document.querySelector('[data-ask-turn-action="again"] path:last-child')!.hasAttribute('class')).toBe(false);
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

  it('writes exact text, flips to Copied for 1.5 s, and cleans up its timer on unmount', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => undefined);
    setClipboard(writeText);
    const rendered = render(<AskTurnCopy text="Keep the label crisp and warm up the backdrop" />);
    const button = screen.getByRole('button', { name: ASK_STEP_COPY.copy });
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Keep the label crisp and warm up the backdrop');
    expect(button.textContent).toBe(ASK_STEP_COPY.copied);
    expect(button.getAttribute('data-ask-turn-copied')).toBe('true');

    act(() => { vi.advanceTimersByTime(ASK_TURN_COPY_CONFIRM_MS - 1); });
    expect(button.textContent).toBe(ASK_STEP_COPY.copied);
    act(() => { vi.advanceTimersByTime(1); });
    expect(button.textContent).toBe(ASK_STEP_COPY.copy);
    expect(button.hasAttribute('data-ask-turn-copied')).toBe(false);

    // Clicking again and unmounting before the timer expires does not leak or throw.
    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(button.textContent).toBe(ASK_STEP_COPY.copied);
    rendered.unmount();
    expect(() => { act(() => { vi.advanceTimersByTime(ASK_TURN_COPY_CONFIRM_MS); }); }).not.toThrow();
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

  it('says it could not copy, without throwing, when clipboard.writeText throws synchronously', async () => {
    const writeText = vi.fn(() => { throw new Error('blocked'); });
    setClipboard(writeText);
    render(<AskTurnCopy text="Make it brighter" />);
    const button = screen.getByRole('button', { name: ASK_STEP_COPY.copy });
    expect(() => { fireEvent.click(button); }).not.toThrow();
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledOnce();
      expect(button.textContent).toBe(ASK_STEP_COPY.copyFailed);
    });
  });
});
