// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import {
  PRESELECT_MIN_DECIDED, PRESELECT_MIN_JOBS, PRESELECT_MIN_PRECISION,
} from '@/lib/automation/project/context/contextPreselect';
import type { ContextNoteV1, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import type { ScoredDecisionInput } from '@/lib/automation/project/context/shadowNoteScore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { contextPreselectMoreItem, ProjectMethodContextSuggestions, type ProjectMethodContextSuggestionsProps } from './ProjectMethodContextSuggestions';
import { PROJECT_METHOD_CONTEXT_SUGGESTIONS_COPY as COPY } from './projectMethodContextSuggestionsCopy';

afterEach(() => { cleanup(); localStorage.clear(); });

const REASON = 'source-enlargement-required';
const project = { id: 'proj', createdAt: 1, documents: [] } as Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;
const note = (jobId: string, ordinal: number): ContextNoteV1 => ({
  jobId, ordinal, holdReason: REASON, wouldApply: 'keep-size',
  why: { sentence: 's', evidence: { outcome: 'keep-size', reason: REASON, photos: 3, runs: 2 } },
});

/** Earlier jobs as [agreed, contrary] pairs, plus this job's four notes. */
function seed(jobs: readonly (readonly [number, number])[]) {
  const events: ScoredDecisionInput[] = [];
  jobs.forEach(([agreed, against], j) => {
    for (let i = 0; i < agreed + against; i++) {
      recordContextNote(project.id, note(`e${j}`, i), 100);
      const outcome: ContextOutcomeKind = i < agreed ? 'keep-size' : 'original';
      events.push({ jobId: `e${j}`, ordinal: i, outcome, at: 200 });
    }
  });
  for (let i = 0; i < 4; i++) recordContextNote(project.id, note('now', i), 300);
  return events;
}

const row = (ordinal: number) => ({ ordinal, documentRefId: `d${ordinal}`, state: 'needs-check', reason: 'Needs check',
  failure: { failures: [REASON] } } as ProjectMethodResultRow);
const rows = [row(0), row(1), row(2), row(3)];

function mount(events: ScoredDecisionInput[], over: Partial<ProjectMethodContextSuggestionsProps> = {}) {
  const readEvents = vi.fn(async () => events);
  const props: ProjectMethodContextSuggestionsProps = {
    project, jobId: 'now', lookId: 'look', rows, switchOn: true, busy: false, terminal: true, onResolve: vi.fn(), readEvents, ...over,
  };
  return { ...render(<ProjectMethodContextSuggestions {...props} />), readEvents, props };
}

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const BAR = `${PRESELECT_MIN_DECIDED} choices, ${Math.round(PRESELECT_MIN_PRECISION * 10)} in 10 the same, across ${PRESELECT_MIN_JOBS} runs`;

describe('Review: why there is no one-click suggestion yet', () => {
  it('says how close the earlier runs are, with one decisions read and no buttons but Not Now', async () => {
    const { readEvents } = mount(seed([[6, 2]]));
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(
      `No one-click suggestion yet: you chose Keep Own Size 6 of 8 times across 1 earlier run. It offers one after ${BAR}.`);
    expect(status.getAttribute('data-project-method-context-status')).toBe('decided precision jobs');
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['Not Now']);
    expect(screen.queryByRole('group')).toBeNull();
    await settle();
    expect(readEvents).toHaveBeenCalledTimes(1);
  });

  it('says no earlier run has a choice when nothing is decided', async () => {
    mount(seed([]));
    expect((await screen.findByRole('status')).textContent)
      .toContain('No one-click suggestion yet: no earlier run has a choice for photos held for size.');
  });

  it('names only the missing run when one run agrees enough', async () => {
    mount(seed([[20, 0]]));
    const status = await screen.findByRole('status');
    expect(status.getAttribute('data-project-method-context-status')).toBe('jobs');
    expect(status.textContent).toContain('you chose Keep Own Size 20 of 20 times across 1 earlier run.');
  });

  it('shows today\'s strip, not the status, once the bar passes', async () => {
    mount(seed([[6, 0], [5, 1]]));
    expect(await screen.findByRole('group')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing and reads nothing with the switch off or before the job is terminal', async () => {
    for (const over of [{ switchOn: false }, { terminal: false }]) {
      localStorage.clear();
      const { readEvents, unmount } = mount(seed([[6, 2]]), over);
      await settle();
      expect(readEvents).not.toHaveBeenCalled();
      expect(screen.queryByRole('status')).toBeNull();
      unmount();
    }
  });

  it('Not Now hides the status for this job', async () => {
    mount(seed([[6, 2]]));
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('the menu help names the bar from the constants', () => {
    expect(COPY.menuHelp()).toBe(
      `Offers one click once your earlier runs chose the same for photos held for size: ${BAR.replace('the same', 'alike')}.`);
    expect(contextPreselectMoreItem({ on: true, toggle: () => {} }, false).help).toBe(COPY.menuHelp());
  });
});
