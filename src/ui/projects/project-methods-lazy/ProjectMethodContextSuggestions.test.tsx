// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import type { ContextNoteV1, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import { contextPreselectKey, readContextPreselect } from '@/lib/automation/project/context/contextPreselectSetting';
import type { ScoredDecisionInput } from '@/lib/automation/project/context/shadowNoteScore';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import {
  contextPreselectMoreItem, ProjectMethodContextSuggestions, useContextPreselect, type ProjectMethodContextSuggestionsProps,
} from './ProjectMethodContextSuggestions';

afterEach(() => { cleanup(); localStorage.clear(); });

const REASON = 'source-enlargement-required';
const project = { id: 'proj', createdAt: 1, documents: [] } as Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;

const note = (jobId: string, ordinal: number): ContextNoteV1 => ({
  jobId, ordinal, holdReason: REASON, wouldApply: 'keep-size',
  why: { sentence: 's', evidence: { outcome: 'keep-size', reason: REASON, photos: 3, runs: 2 } },
});

/** Two earlier jobs with `agreedA + agreedB` Keep Own Size decisions and `contrary` other choices (in job b). */
function seed(agreedA: number, agreedB: number, contrary: number, currentJobs = ['now']) {
  const events: ScoredDecisionInput[] = [];
  const add = (jobId: string, agreed: number, against: number) => {
    for (let i = 0; i < agreed + against; i++) {
      recordContextNote(project.id, note(jobId, i), 100);
      const outcome: ContextOutcomeKind = i < agreed ? 'keep-size' : 'original';
      events.push({ jobId, ordinal: i, outcome, at: 200 });
    }
  };
  add('a', agreedA, 0);
  add('b', agreedB, contrary);
  for (const jobId of currentJobs) for (let i = 0; i < 4; i++) recordContextNote(project.id, note(jobId, i), 300);
  return events;
}

const row = (ordinal: number, over: Partial<ProjectMethodResultRow> = {}) => ({
  ordinal, documentRefId: `d${ordinal}`, state: 'needs-check', reason: 'Needs check',
  failure: { failures: [REASON] }, ...over,
} as ProjectMethodResultRow);
const rows = [row(0), row(1), row(2), row(3)];

function mount(events: ScoredDecisionInput[], over: Partial<ProjectMethodContextSuggestionsProps> = {}) {
  const onResolve = vi.fn();
  const readEvents = vi.fn(async () => events);
  const props: ProjectMethodContextSuggestionsProps = {
    project, jobId: 'now', lookId: 'look', rows, switchOn: true, busy: false, terminal: true, onResolve, readEvents, ...over,
  };
  const view = render(<ProjectMethodContextSuggestions {...props} />);
  return { ...view, onResolve, readEvents, props };
}

const LINE = 'From your past choices: Keep Own Size for 4 photos held for size · you chose it 11 of 12 times';

describe('Review: suggestions from past choices', () => {
  it('shows one strip and applies only on the button, once, with the exact held ordinals', async () => {
    const events = seed(6, 5, 1);
    const { onResolve, rerender, props } = mount(events, { switchOn: false });
    expect(screen.queryByRole('group')).toBeNull();
    rerender(<ProjectMethodContextSuggestions {...props} />);
    rerender(<ProjectMethodContextSuggestions {...props} switchOn />);
    expect(await screen.findByText(LINE)).toBeTruthy();
    expect(onResolve).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Own Size (4)' }));
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith('keep-size', [0, 1, 2, 3]);
  });

  it('never applies on mount, switch on, or a job change', async () => {
    const events = seed(6, 5, 1, ['now', 'next']);
    const { onResolve, rerender, props } = mount(events);
    await screen.findByText(LINE);
    rerender(<ProjectMethodContextSuggestions {...props} jobId="next" />);
    await screen.findByText(LINE);
    await act(async () => { await Promise.resolve(); });
    expect(onResolve).not.toHaveBeenCalled();
  });

  it('drops rows resolved since and hides with none left', async () => {
    const events = seed(6, 5, 1);
    const { rerender, props } = mount(events, { rows: [row(0), row(1, { state: 'changed' }), row(3)] });
    expect(await screen.findByRole('button', { name: 'Keep Own Size (2)' })).toBeTruthy();
    rerender(<ProjectMethodContextSuggestions {...props} rows={[row(0, { state: 'changed' })]} />);
    await waitFor(() => expect(screen.queryByRole('group')).toBeNull());
  });

  it('Not Now hides it for this job', async () => {
    mount(seed(6, 5, 1));
    await screen.findByText(LINE);
    fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('stays hidden at 9 decided, below 0.9 agreement, and from one earlier job', async () => {
    for (const [a, b, c] of [[5, 4, 0], [8, 8, 2], [12, 0, 0]] as const) {
      localStorage.clear();
      const { readEvents, unmount } = mount(seed(a, b, c));
      await waitFor(() => expect(readEvents).toHaveBeenCalled());
      await act(async () => { await Promise.resolve(); });
      expect(screen.queryByRole('group')).toBeNull();
      unmount();
    }
  });

  it('reads no decisions while the switch is off', async () => {
    const { readEvents } = mount(seed(6, 5, 1), { switchOn: false });
    await act(async () => { await Promise.resolve(); });
    expect(readEvents).not.toHaveBeenCalled();
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('offers the switch only for a job with a held photo a note could suggest for', () => {
    seed(6, 5, 1);
    let latest = null as ReturnType<typeof useContextPreselect> | null;
    function Probe({ jobId, held }: { jobId: string; held: readonly ProjectMethodResultRow[] }) { latest = useContextPreselect('proj', jobId, held); return null; }
    const { rerender } = render(<Probe held={rows} jobId="now" />);
    expect(latest!.offered).toBe(true);
    rerender(<Probe held={[row(0, { state: 'changed' })]} jobId="now" />);
    expect(latest!.offered).toBe(false);
    rerender(<Probe held={rows} jobId="other" />);
    expect(latest!.offered).toBe(false);
  });

  it('offers the switch once this job records its first note while Review stays mounted', () => {
    let latest = null as ReturnType<typeof useContextPreselect> | null;
    function Probe() { latest = useContextPreselect('proj', 'now', rows); return null; }
    const { rerender } = render(<Probe />);
    expect(latest!.offered).toBe(false);
    recordContextNote(project.id, note('now', 0), 300);
    rerender(<Probe />);
    expect(latest!.offered).toBe(true);
  });

  it('shows the strip once this job records its notes while Review stays mounted', async () => {
    const events = seed(6, 5, 1, []);
    const { rerender, props } = mount(events);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('group')).toBeNull();
    for (let i = 0; i < 4; i++) recordContextNote(project.id, note('now', i), 300);
    rerender(<ProjectMethodContextSuggestions {...props} />);
    expect(await screen.findByText(LINE)).toBeTruthy();
  });

  it('the More item shows the stored switch and toggles it', () => {
    let latest = null as ReturnType<typeof useContextPreselect> | null;
    function Probe() { latest = useContextPreselect('proj', 'now', []); return null; }
    render(<Probe />);
    expect(contextPreselectMoreItem(latest!, false)).toMatchObject({ label: 'Suggest From My Past Choices', checked: false });
    act(() => latest!.toggle());
    expect(readContextPreselect('proj')).toBe(true);
    expect(JSON.parse(localStorage.getItem(contextPreselectKey('proj'))!)).toMatchObject({ v: 1, on: true });
    expect(contextPreselectMoreItem(latest!, false).checked).toBe(true);
    act(() => latest!.toggle());
    expect(latest!.on).toBe(false);
  });
});
