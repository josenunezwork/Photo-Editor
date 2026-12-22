// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskConversation, AskRefusalChips } from './AskConversation';
import { AskStepRow } from './AskStepRow';
import { ASK_STEP_COPY } from './askStepCopy';
import { askTurnSummary } from './askTurnSummary';

afterEach(cleanup);

const view = creativeAssignmentViewFixtureV1();
const NONE = { standing: new Set<string>(), undone: new Set<string>() };
const LONG = `${'This reply runs on for a long while so that two lines could never hold it. '.repeat(6)}`.trim().slice(0, 399).concat('.');

describe('AskStepRow', () => {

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
