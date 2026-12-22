// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation, AskRefusalChips } from './AskConversation';
import { AskStepRow } from './AskStepRow';
import { AskWaitingRow } from './AskWaitingRow';
import { ASK_STEP_COPY } from './askStepCopy';
import { askTurnSummary, type AskTurnMessage } from './askTurnSummary';

afterEach(cleanup);

const view = creativeAssignmentViewFixtureV1();
const NONE = { standing: new Set<string>(), undone: new Set<string>() };
const LONG = `${'This reply runs on for a long while so that two lines could never hold it. '.repeat(6)}`.trim().slice(0, 399).concat('.');

describe('AskStepRow', () => {
  it('is one 24 px line when closed, and shows the exact words and the whole 400-character reply when open', () => {
    const step = askTurnSummary({ id: 't', role: 'user', text: 'add a balloon\nover the door', reply: LONG, replyDrafted: false }, NONE);
    const onToggle = vi.fn();
    const shown = render(<ol><AskStepRow step={step} open={false} onToggle={onToggle} /></ol>);
    const toggle = screen.getByRole('button');
    expect(toggle.className).toContain('h-6');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-ask-step-open]')).toBeNull();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledOnce();
    shown.rerender(<ol><AskStepRow step={step} open onToggle={onToggle} /></ol>);
    expect(LONG).toHaveLength(400);
    expect(document.querySelector('[data-ask-step-reply]')!.textContent).toBe(LONG);
    expect(document.querySelector('[data-ask-step-words]')!.textContent).toBe('“add a balloon\nover the door”');
    expect(screen.getByRole('button', { expanded: true })).toBe(toggle);
    expect(shown.container.innerHTML).not.toContain('line-clamp');
  });

  it('shows it opens: a chevron on hover and focus, turned down and always there while open', () => {
    const step = askTurnSummary({ id: 't', role: 'user', text: 'blur it' }, NONE);
    const shown = render(<ol><AskStepRow step={step} open={false} onToggle={vi.fn()} /></ol>);
    const chevron = () => document.querySelector('[data-ask-step-toggle] svg')!.getAttribute('class')!;
    expect(chevron()).toContain('opacity-0 group-hover/step:opacity-100 group-focus-visible/step:opacity-100');
    shown.rerender(<ol><AskStepRow step={step} open onToggle={vi.fn()} /></ol>);
    expect(chevron()).toContain('rotate-90');
    expect(chevron()).not.toContain('opacity-0');
  });

  it('is a real button, so Enter opens it from the keyboard', () => {
    const step = askTurnSummary({ id: 't', role: 'user', text: 'blur it' }, NONE);
    render(<ol><AskStepRow step={step} open={false} onToggle={vi.fn()} /></ol>);
    const toggle = document.querySelector('[data-ask-step-toggle]')!;
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('type')).toBe('button');
  });

  it('offers Copy beside Ask Again in an opened user row, and omits Copy on assistant notes', async () => {
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      const userStep = askTurnSummary({ id: 'u1', role: 'user', text: 'Warm shadows and keep label crisp', reply: 'Warmer', replyDrafted: true }, NONE);
      const noteStep = askTurnSummary({ id: 'a1', role: 'assistant', text: 'Kept 1 photo.' }, NONE);
      render(<ol>
        <AskStepRow step={userStep} open onToggle={vi.fn()} again={{ onAgain: vi.fn(), review: false, disabledReason: null }} />
        <AskStepRow step={noteStep} open onToggle={vi.fn()} />
      </ol>);
      const copyButton = document.querySelector<HTMLButtonElement>('[data-ask-row-id="u1"] [data-ask-turn-copy]')!;
      expect(copyButton).not.toBeNull();
      expect(document.querySelector('[data-ask-row-id="u1"] [data-ask-turn-again]')).not.toBeNull();
      expect(document.querySelector('[data-ask-row-id="a1"] [data-ask-turn-copy]')).toBeNull();
      fireEvent.click(copyButton);
      expect(writeText).toHaveBeenCalledExactlyOnceWith('Warm shadows and keep label crisp');
      await waitFor(() => {
        expect(copyButton.textContent).toBe(ASK_STEP_COPY.copied);
      });
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });
});

describe('the thread never cuts a line short', () => {
  it('has no line-clamp anywhere with a long earlier reply, an open row and a long reply in progress', () => {
    const { container } = render(<AskConversation view={view} messages={[
      { id: 'one', role: 'user', text: 'add a balloon', reply: LONG, replyDrafted: false },
      { id: 'two', role: 'user', text: 'a long request '.repeat(40) },
    ]} reply={LONG} />);
    fireEvent.click(container.querySelector('[data-ask-row-id="one"] [data-ask-step-toggle]')!);
    expect(container.querySelector('[data-ask-row-id="one"] [data-ask-step-reply]')!.textContent).toBe(LONG);
    expect(container.querySelector('[data-ask-reply="true"]')!.textContent).toBe(LONG);
    for (const element of container.querySelectorAll('*')) expect(element.getAttribute('class') ?? '').not.toContain('line-clamp');
  });
});

describe('the turn in progress', () => {
  const picked: AskTurnMessage = { id: 'p', role: 'user', text: 'Make the background white', via: 'picked', label: 'White Background' };

  it('draws a picked request as the outlined chip with its glyph, not as a bubble', () => {
    render(<AskConversation view={view} messages={[picked]} reply={null} />);
    const pill = document.querySelector<HTMLElement>('[data-ask-turn-pill]')!;
    expect(pill.textContent).toBe('White Background');
    expect(pill.className).toContain('rounded-full');
    expect(pill.className).toContain('bg-button-fill');
    expect(pill.className).not.toContain('bg-panel-raised');
    expect(pill.querySelector('svg')).not.toBeNull();
    expect(document.querySelector('[data-ask-turn-bubble]')).toBeNull();
  });

  it('draws a typed request as a bubble, not a pill', () => {
    render(<AskConversation view={view} messages={[{ id: 't', role: 'user', text: 'Make it warmer' }]} reply={null} />);
    expect(document.querySelector('[data-ask-turn-bubble]')!.textContent).toBe('Make it warmer');
    expect(document.querySelector('[data-ask-turn-pill]')).toBeNull();
  });

  it('shows the waiting prompt with Cancel in the reply\'s seat, and offers nothing under it', () => {
    const onCancel = vi.fn();
    const chips = <AskRefusalChips point={() => undefined} removal={false} heal={null} engine={null} starters={[]} />;
    render(<AskConversation view={view} messages={[{ id: 't', role: 'user', text: 'Keep only the product' }]}
      waiting={{ sentence: 'Click the product you want to keep.', onCancel }} reply="Click the subject to keep · Esc cancels"
      outcome={{ line: 'I can’t tell which part you mean yet.', action: chips, retry: false }} followUps={chips} nowBelow={chips} />);
    const row = document.querySelector<HTMLElement>('[data-ask-waiting]')!;
    expect(row.textContent).toContain('Click the product you want to keep.');
    expect(document.querySelector('[data-ask-refusal-starters]')).toBeNull();
    expect(document.querySelector('[data-ask-reply="true"]')).toBeNull();
    expect(document.querySelector('[data-ask-outcome]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_STEP_COPY.cancel }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('gives the reply\'s seat to a caller\'s reply, with a caller\'s row under it', () => {
    render(<AskConversation view={view} messages={[{ id: 't', role: 'user', text: 'A beach behind it' }]} reply="Ask's own line"
      working={{ line: 'Reading…', action: null }} nowReply={<p>Drafting the new background</p>} nowBelow={<button type="button">White Background</button>} />);
    const seat = document.querySelector('[data-ask-now-reply]')!;
    expect(seat.textContent).toBe('Drafting the new background');
    expect(document.querySelector('[data-ask-reply="true"]')).toBeNull();
    expect(document.querySelector('[data-ask-working]')).toBeNull();
    expect(seat.compareDocumentPosition(screen.getByRole('button', { name: 'White Background' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('leaves the thread as it was when none of the new seats is given', () => {
    render(<AskConversation view={view} messages={[{ id: 't', role: 'user', text: 'Make it warmer' }]} reply="Warmer, +38 %." />);
    expect(document.querySelector('[data-ask-reply="true"]')!.textContent).toBe('Warmer, +38 %.');
    expect(document.querySelector('[data-ask-waiting], [data-ask-now-reply]')).toBeNull();
  });
});

describe('AskWaitingRow', () => {
  it('is a prompt with a pointer mark in Ask\'s hue and a Cancel that names Esc', () => {
    const onCancel = vi.fn();
    render(<AskWaitingRow sentence="Click the product you want to keep." onCancel={onCancel} />);
    expect(document.querySelector('[data-ask-waiting-mark]')!.getAttribute('class')).toContain('text-ask');
    const cancel = screen.getByRole('button', { name: ASK_STEP_COPY.cancel });
    expect(cancel.getAttribute('aria-keyshortcuts')).toBe('Escape');
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe('a turn drops into the stack', () => {
  it('keeps its row id when the next request is sent, so the glide can carry it from the turn in progress into the record', () => {
    const first = { id: 'one', role: 'user' as const, text: 'Blur it', reply: 'Blurred, 7.2 px', replyDrafted: true, unkept: true };
    const shown = render(<AskConversation view={view} messages={[first]} reply="Blurred, 7.2 px." />);
    expect(document.querySelector('[data-ask-now] [data-ask-row-id="one"]')).not.toBeNull();
    expect(document.querySelector('[data-ask-step-stack]')).toBeNull();
    shown.rerender(<AskConversation view={view} messages={[first, { id: 'two', role: 'user', text: 'Warm it' }]} reply={null} />);
    expect(document.querySelectorAll('[data-ask-row-id="one"]')).toHaveLength(1);
    const row = document.querySelector<HTMLElement>('[data-ask-step-stack] [data-ask-row-id="one"]')!;
    expect(row.dataset.askStep).toBe('draft');
    // The row arrives by the glide alone: it has no entrance of its own to fight it, so reduced motion ends at rest.
    expect(row.className).not.toContain('animate-');
  });
});
