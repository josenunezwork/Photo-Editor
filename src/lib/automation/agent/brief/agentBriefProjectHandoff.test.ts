import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAgentWorkspaceGoalDraftStore } from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { useAgentWorkspaceStore } from '@/lib/automation/agent/agentWorkspaceLayout';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';

import { compileLibraryProjectBriefGoalBlockV1 } from './agentBriefProjectCompiler';
import { handoffLibraryProjectBriefToAgentRunV1 } from './agentBriefProjectHandoff';

function brief(overrides: Partial<LibraryProjectBriefV1> = {}): LibraryProjectBriefV1 {
  return {
    objective: 'Create warm editorial portraits',
    keep: ['Natural skin tones'],
    avoid: ['Preserve highlight detail'],
    successChecks: ['Balanced exposure'],
    updatedAt: 1,
    ...overrides,
  };
}

beforeEach(() => {
  useAgentWorkspaceGoalDraftStore.setState({
    composerOccupied: false,
    pending: null,
  });
  useAgentWorkspaceStore.setState({ liveRunGuard: false, open: false });
});

describe('standing project brief handoff', () => {
  it('publishes the compiled block byte-identically before opening the workspace', () => {
    const events: string[] = [];
    const expected = compileLibraryProjectBriefGoalBlockV1(
      'Autumn Portraits',
      brief(),
    );

    const result = handoffLibraryProjectBriefToAgentRunV1(
      'Autumn Portraits',
      brief(),
      [],
      {
        publishDraft: (text) => events.push(`publish:${text}`),
        openWorkspace: () => events.push('open'),
      },
    );

    expect(result).toEqual({ code: 'draft-published', text: expected });
    expect(events).toEqual([`publish:${expected}`, 'open']);
  });

  it.each([
    {
      label: 'a live run',
      lock: () => useAgentWorkspaceStore.setState({ liveRunGuard: true }),
    },
    {
      label: 'a pending goal draft',
      lock: () => useAgentWorkspaceGoalDraftStore.setState({
        pending: { goalText: 'Existing draft', seq: 1 },
      }),
    },
    {
      label: 'an occupied composer',
      lock: () => useAgentWorkspaceGoalDraftStore.setState({ composerOccupied: true }),
    },
  ])('queues without direct publication during $label', ({ lock }) => {
    lock();
    const publishDraft = vi.fn();
    const openWorkspace = vi.fn();
    const queueBrief = vi.fn(() => ({ ok: true as const, position: 2 }));
    const expected = compileLibraryProjectBriefGoalBlockV1('Autumn Portraits', brief());

    expect(
      handoffLibraryProjectBriefToAgentRunV1(
        'Autumn Portraits',
        brief(),
        [],
        { publishDraft, openWorkspace, queueBrief },
      ),
    ).toEqual({ code: 'brief-queued', position: 2, text: expected });
    expect(queueBrief).toHaveBeenCalledWith({
      origin: 'workspace',
      goalText: expected,
    });
    expect(publishDraft).not.toHaveBeenCalled();
    expect(openWorkspace).not.toHaveBeenCalled();
  });

  it('refuses when the brief inbox cannot accept a busy-workspace draft', () => {
    useAgentWorkspaceGoalDraftStore.setState({ composerOccupied: true });
    const publishDraft = vi.fn();
    const openWorkspace = vi.fn();

    expect(
      handoffLibraryProjectBriefToAgentRunV1(
        'Autumn Portraits',
        brief(),
        [],
        {
          publishDraft,
          openWorkspace,
          queueBrief: () => ({ ok: false }),
        },
      ),
    ).toEqual({ code: 'resume-required' });
    expect(publishDraft).not.toHaveBeenCalled();
    expect(openWorkspace).not.toHaveBeenCalled();
  });

  it('queues behind an older persisted inbox entry even when volatile gates are clear', () => {
    const publishDraft = vi.fn();
    const openWorkspace = vi.fn();
    const queueBrief = vi.fn(() => ({ ok: true as const, position: 2 }));
    const expected = compileLibraryProjectBriefGoalBlockV1('Autumn Portraits', brief());

    expect(
      handoffLibraryProjectBriefToAgentRunV1(
        'Autumn Portraits',
        brief(),
        [],
        {
          hasQueuedBrief: () => true,
          publishDraft,
          openWorkspace,
          queueBrief,
        },
      ),
    ).toEqual({ code: 'brief-queued', position: 2, text: expected });
    expect(queueBrief).toHaveBeenCalledWith({ origin: 'workspace', goalText: expected });
    expect(publishDraft).not.toHaveBeenCalled();
    expect(openWorkspace).not.toHaveBeenCalled();
  });

  it('refuses an over-cap block without publishing any prefix', () => {
    const publishDraft = vi.fn();
    const longPhrase = 'soft tonal transitions '.repeat(10).trim();
    const oversized = brief({
      objective: 'warm tones '.repeat(35).trim(),
      keep: Array.from({ length: 6 }, () => longPhrase),
      avoid: [],
      successChecks: [],
    });

    expect(
      handoffLibraryProjectBriefToAgentRunV1(
        'Autumn Portraits',
        oversized,
        [],
        { publishDraft },
      ),
    ).toEqual({ code: 'brief-invalid' });
    expect(publishDraft).not.toHaveBeenCalled();
  });

  it('reports focus failure only after the exact draft was published', () => {
    const publishDraft = vi.fn();
    const result = handoffLibraryProjectBriefToAgentRunV1(
      'Autumn Portraits',
      brief(),
      [],
      {
        publishDraft,
        openWorkspace: () => {
          throw new Error('focus unavailable');
        },
      },
    );

    expect(result.code).toBe('draft-published-open-failed');
    expect(publishDraft).toHaveBeenCalledOnce();
    if (result.code === 'draft-published-open-failed') {
      expect(publishDraft).toHaveBeenCalledWith(result.text);
    }
  });
});
