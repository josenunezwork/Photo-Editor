// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskConversation } from './AskConversation';
import { AskDecisionSlot } from './AskDecisionSlot';
import { AskExperience } from './AskExperience';
import { ASK_COPY, ASK_DECISION_COPY } from './askCopy';
import { resetAskAreaState } from './area/askAreaState';
import type { AskBeforeImage, AskExperienceProps, AskMessage, AskPhotoPorts } from './askPresentationTypes';

/**
 * E1-3: the newest exchange sits by the composer. Reading order is request, Ask's reply (with its chips), then the
 * composer; the request is a quiet raised bubble and the reply is unboxed text.
 */
let workspace: HTMLDivElement;
const messages: readonly AskMessage[] = [{ id: 'm1', role: 'user', text: 'Make it warmer', requestOrdinal: 1 }];

function beforeImage(): AskBeforeImage {
  return { image: { close: vi.fn() } as unknown as ImageBitmap, width: 9, height: 5, placement: { left: 10, top: 20, width: 90, height: 50 }, isCurrent: () => true };
}
function ports(): AskPhotoPorts {
  return { audition: vi.fn(), endAudition: vi.fn(), auditioning: false, captureBefore: vi.fn(async () => beforeImage()) };
}
function props(view: CreativeAssignmentViewV1, overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  return { view, draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), messages, ...overrides };
}
const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
});
afterEach(() => { cleanup(); resetAskAreaState(); workspace.remove(); vi.restoreAllMocks(); act(() => useEditorStore.setState({ document: null })); });

describe('E1-3 Ask conversation order and look', () => {
  it('draws the request in progress as a right-aligned raised bubble, and the earlier one as a left-aligned row above it', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: 'First request', reply: 'First reply' },
      { id: 'two', role: 'user', text: 'Latest request' },
    ]} reply="Latest reply" />);
    const earlier = document.querySelector('[data-ask-row-id="one"]')!;
    const latest = document.querySelector('[data-ask-row-id="two"]')!;
    const bubble = screen.getByText('Latest request');
    expect(bubble.className).toContain('ml-auto');
    expect(bubble.className).toContain('bg-panel-raised');
    expect(bubble.className).toContain('rounded-xl');
    expect(bubble.className).not.toContain('bg-input');
    // An earlier turn is a row in the record, not a bubble: left-aligned, one line, above the turn in progress.
    expect(screen.getByText('First request').className).not.toContain('ml-auto');
    expect(screen.getByText('First request').className).not.toContain('bg-panel-raised');
    expect(follows(earlier, latest)).toBe(true);
    expect(document.querySelector('[data-ask-conversation]')!.innerHTML).not.toContain('line-clamp');
    // The reply is Body text on the panel, after its request, with no box.
    const reply = document.querySelector('[data-ask-reply="true"]')!;
    expect(reply.className).toContain('text-[13px]');
    expect(reply.closest('[class*="border"]')).toBeNull();
    expect(follows(latest, reply)).toBe(true);
  });

  it('puts a question from Ask after the request, with its answers as chips under it', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={messages}
      question="Which part should stay?" questionActions={<button type="button">Write a reply</button>} />);
    const question = document.querySelector('[data-ask-question="true"]')!;
    expect(question.textContent).toContain('Which part should stay?');
    expect(follows(screen.getByRole('listitem'), question)).toBe(true);
    expect(within(question as HTMLElement).getByRole('button', { name: 'Write a reply' })).toBeTruthy();
  });

  it('answers a question by the composer: the request, the question and its chips sit above the box, none at the top', () => {
    const view = creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification' });
    render(<AskExperience {...props(view)} />);
    const scroll = document.querySelector('[data-ask-conversation-scroll="true"]')!;
    const question = scroll.querySelector('[data-ask-question="true"]')!;
    expect(question).not.toBeNull();
    const writeReply = within(question as HTMLElement).getByRole('button', { name: ASK_COPY.writeReply });
    expect(follows(scroll.querySelector('li')!, writeReply)).toBe(true);
    expect(follows(writeReply, screen.getByRole('textbox'))).toBe(true);
    // The live region still says it, off the visible line.
    expect(screen.getByRole('status').className).toContain('sr-only');
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.clarification('Make it warmer'));
    expect(document.querySelectorAll('[data-ask-clarification-actions="true"]')).toHaveLength(1);
  });

  it('gives a draft one line and its chips: no Try line, and Keep only on the bar (with a screen-reader route)', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const first = { ...checked, reply: { kind: 'draft' as const, text: 'Warmer', parts: [] } };
    render(<AskExperience {...props(first, { photo: ports() })} />);
    expect(screen.queryByText(ASK_COPY.followUpHint)).toBeNull();
    expect(document.querySelector('[data-ask-follow-up-hint]')).toBeNull();
    const panelKeep = document.querySelector<HTMLButtonElement>('[data-ask-keep="panel"]')!;
    expect(panelKeep).not.toBeNull();
    expect(panelKeep.className).toContain('sr-only');
    expect(panelKeep.className).toContain('focus-visible:not-sr-only');
    const chips = document.querySelector('[data-ask-follow-ups="true"]')!;
    expect(follows(document.querySelector('[data-ask-reply="true"]')!, chips)).toBe(true);
    for (const chip of chips.querySelectorAll('button')) expect(chip.className).toContain('rounded-full');
  });

  it('says a clarification decision as Ask’s next line by the composer: no band border, heading kept for focus only', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'clarify-1', kind: 'clarification' as const, attempt: null, clauseIds: ['clause-1'] };
    const view = { ...checked, decision } as unknown as CreativeAssignmentViewV1;
    const onReply = vi.fn();
    render(<AskDecisionSlot view={view} onKeep={vi.fn()} onUseCurrentPhoto={vi.fn()} onReply={onReply} />);
    const section = document.querySelector('[data-ask-decision="clarification"]')!;
    expect(section.className).not.toContain('border-t');
    const heading = screen.getByRole('heading', { name: ASK_DECISION_COPY.clarification });
    expect(heading.className).toContain('sr-only');
    const text = section.querySelector('p')!;
    expect(text.className).toContain('text-[13px]');
    expect(text.className).toContain('text-primary');
    const reply = screen.getByRole('button', { name: ASK_COPY.writeReply });
    expect(reply.className).toContain('rounded-full');
  });
});
