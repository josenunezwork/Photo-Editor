// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience, preloadAskOpenSurfaces, type AskExperienceProps } from './AskExperience';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { resetAskAreaState } from './area/askAreaState';
import { ASK_DRAFT_REPLACEMENT_COPY as COPY } from './host/askDraftReplacementCopy';
import type { AskDraftReplacementControls } from './askPresentationTypes';

beforeAll(() => preloadAskOpenSurfaces());
afterEach(() => { cleanup(); resetAskAreaState(); });

function props(draftReplacement: AskDraftReplacementControls): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1(), draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
    messages: [], draftReplacement };
}

const held = (overrides: Partial<AskDraftReplacementControls> = {}): AskDraftReplacementControls => ({ hasPrevious: true, notice: null, announcement: null,
  replacementDisabledReason: null, restoreDisabledReason: null, onReviewReplacement: vi.fn(), onReviewRestore: vi.fn(), onDiscard: vi.fn(() => true), ...overrides });

describe('earlier words above the box', () => {
  it('is one 28 px row: what is held on the left, Bring Back… and Discard as quiet actions on the right', () => {
    const controls = held();
    render(<AskExperience {...props(controls)} />);
    const section = screen.getByRole('region', { name: COPY.previousWords });
    expect(section.className).not.toContain('border-t');
    expect(section.className).toContain('px-3');
    const row = section.querySelector<HTMLElement>('[data-ask-earlier-words="true"]')!;
    expect(row.className).toContain('h-7');
    // The words live in memory only (the lifetime sentence says they are not saved), so the row says held, not saved.
    expect(row.querySelector('p')!.textContent).toBe('Earlier words held');
    expect(row.querySelector('p')!.textContent).not.toMatch(/saved/iu);
    expect(row.querySelector('p')!.className).toContain('text-[12px]');
    const bringBack = screen.getByRole('button', { name: 'Bring Back…' });
    const discard = screen.getByRole('button', { name: COPY.discard });
    expect(discard.textContent).toBe('Discard');
    for (const button of [bringBack, discard]) {
      expect(row.contains(button)).toBe(true);
      expect(button.className).toBe(ASK_QUIET_ACTION_CLASS);
      expect(button.getAttribute('aria-describedby')).toMatch(/-draft-lifetime$/u);
    }
    // The lifetime sentence still describes both actions, for screen readers only.
    const lifetime = document.getElementById(bringBack.getAttribute('aria-describedby')!)!;
    expect(lifetime.textContent).toBe(COPY.lifetime);
    expect(lifetime.className).toBe('sr-only');
    fireEvent.click(bringBack);
    expect(controls.onReviewRestore).toHaveBeenCalledTimes(1);
  });

  it('keeps the reason Bring Back is off on screen', () => {
    render(<AskExperience {...props(held({ restoreDisabledReason: 'Finish typing first.' }))} />);
    expect(screen.getByText('Finish typing first.').className).not.toContain('sr-only');
    expect(screen.getByRole('button', { name: 'Bring Back…' }).hasAttribute('disabled')).toBe(true);
  });
});
