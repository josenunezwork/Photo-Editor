// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { askEditorCommands } from './askEditorCommands';

vi.mock('./askEditorCommands', async importOriginal => ({
  ...(await importOriginal<typeof import('./askEditorCommands')>()),
  askEditorCommands: vi.fn(),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('consults tool offers only for an unserved clause while retaining the supported draft', async () => {
  vi.mocked(askEditorCommands).mockReturnValue([]);
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const props = {
    view: checked, draft: { text: '', context: null }, messages: [],
    onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column' as const,
    activeBody: 'conversation' as const, onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
    editorCommands: [],
  };
  const { rerender } = render(<AskExperience {...props} />);
  expect(askEditorCommands).not.toHaveBeenCalled();
  const clause = { ...checked.brief!.clauses[0]!, clauseId: 'crop', wording: 'crop to square',
    support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
  rerender(<AskExperience {...props} view={{ ...checked, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, clause] } }} />);
  expect(askEditorCommands).toHaveBeenCalled();
  expect(vi.mocked(askEditorCommands).mock.calls.every(([, words]) => words === clause.wording)).toBe(true);
  expect(document.querySelector('[data-ask-keep]')).not.toBeNull();
});
