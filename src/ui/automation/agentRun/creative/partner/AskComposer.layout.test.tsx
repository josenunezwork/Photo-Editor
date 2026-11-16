// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience, type AskExperienceProps } from './AskExperience';

afterEach(cleanup);

it('anchors conversation content at the bottom only after a request and preserves the composer', () => {
  const props: AskExperienceProps = {
    view: creativeAssignmentViewFixtureV1({ brief: null }), draft: { text: '', context: null },
    onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
  };
  const mounted = render(<AskExperience {...props} />);
  const field = screen.getByRole('textbox');
  const scroll = document.querySelector('[data-ask-conversation-scroll]')!;
  expect(scroll.className).toContain('min-h-0');
  expect(scroll.firstElementChild?.className).toBe('contents');
  mounted.rerender(<AskExperience {...props} messages={[{ id: 'request-1', role: 'user', text: 'warmer' }]} />);
  expect(scroll.firstElementChild?.className).toBe('mt-auto min-w-0 shrink-0');
  expect(screen.getByRole('textbox')).toBe(field);
  mounted.rerender(<AskExperience {...props} />);
  expect(scroll.firstElementChild?.className).toBe('contents');
  expect(screen.getByRole('textbox')).toBe(field);
});
