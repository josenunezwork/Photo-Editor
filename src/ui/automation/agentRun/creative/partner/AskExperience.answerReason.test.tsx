// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience } from './AskExperience';
import { ASK_COPY } from './askCopy';

afterEach(cleanup);

function mount(text: string) {
  const base = creativeAssignmentViewFixtureV1();
  const view = { ...base, refusal: 'needs-clarification' as const, reply: { kind: 'hint' as const, reason: 'unclear' as const, text: 'Unclear' } };
  const element = (words: string) => <AskExperience view={view} draft={{ text: words, context: null }} messages={[{ id: 'q', role: 'user', text: 'Make it warmer and cooler' }]}
    onDraftChange={vi.fn()} onInput={vi.fn()} onKeep={vi.fn()} presentation="column" activeBody="conversation" onBodyChange={vi.fn()}
    onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()} onSendToEngine={vi.fn()} onOpenEngineStarter={vi.fn()} />;
  const mounted = render(element(text));
  return { rerender: (words: string) => mounted.rerender(element(words)) };
}

describe('Ask answer chips explain why they are dimmed', () => {
  it('describes each disabled chip by one line while words are typed, and drops it when the box is cleared', () => {
    const { rerender } = mount('something else');
    const actions = document.querySelector('[data-ask-clarification-actions="true"]') as HTMLElement;
    const line = document.querySelector('[data-ask-answers-wait]') as HTMLElement;
    expect(line.textContent).toBe(ASK_COPY.answersWaitForWords);
    const chips = within(actions).getAllByRole('button').filter(button => button.textContent !== ASK_COPY.writeReply);
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect((chip as HTMLButtonElement).disabled).toBe(true);
      expect(chip.getAttribute('aria-describedby')).toBe(line.id);
    }
    expect((screen.getByRole('button', { name: ASK_COPY.writeReply }) as HTMLButtonElement).disabled).toBe(false);
    rerender('');
    expect(document.querySelector('[data-ask-answers-wait]')).toBeNull();
    for (const chip of within(document.querySelector('[data-ask-clarification-actions="true"]') as HTMLElement).getAllByRole('button')) {
      expect(chip.hasAttribute('aria-describedby')).toBe(false);
    }
    for (const chip of chips.map(c => screen.getByRole('button', { name: c.textContent! }))) expect((chip as HTMLButtonElement).disabled).toBe(false);
  });
});
