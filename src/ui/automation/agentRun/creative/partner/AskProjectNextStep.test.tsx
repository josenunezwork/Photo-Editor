// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import type { ContextHoldReason, ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { takeProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { AskProjectNextStep, askConversationNote, readAskProjectNextStep, type AskProjectNextStepSources } from './AskProjectNextStep';

const link = vi.hoisted(() => vi.fn());
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({ getProjectDocumentLink: link }));

const PROJECT = { id: 'proj', createdAt: 100, name: 'P', documents: [] } as unknown as LibraryProject;
const SIZE = 'source-enlargement-required' as const;

const job = (id: string, createdAt: number, refIds: readonly string[]) => ({
  id, createdAt, plan: {
    kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: PROJECT.id },
    projectMethod: { projectCreatedAt: PROJECT.createdAt, targets: refIds.map(documentRefId => ({ documentRefId })) },
  },
}) as unknown as AutomationJobRecord;

const note = (jobId: string, ordinal: number, holdReason: ContextHoldReason): ContextNoteV1 => ({
  jobId, ordinal, holdReason, wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'keep-size', reason: holdReason, photos: 0, runs: 0 } },
});

const REFS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5'];
const database = (jobs: AutomationJobRecord[]) => ({ list: vi.fn(async () => ({ jobs })) }) as unknown as NonNullable<AskProjectNextStepSources['database']>;
const sources = (over: Partial<AskProjectNextStepSources> = {}): AskProjectNextStepSources => ({
  database: database([job('old', 1, ['r2']), job('run', 5, REFS)]),
  notes: () => [{ jobId: 'run', notes: REFS.map((_, ordinal) => note('run', ordinal, ordinal === 5 ? 'not-separated' : SIZE)) }],
  decisions: () => [], fixes: () => [], ...over,
});

beforeEach(() => {
  localStorage.clear();
  link.mockReturnValue({ projectId: PROJECT.id, refId: 'r2', projectCreatedAt: PROJECT.createdAt });
  useLibraryStore.setState({ projects: [PROJECT], hubProjectId: null, hubSection: 'recents' });
  useEditorStore.getState().setHubOpen(false);
  takeProjectMethodReview(PROJECT.id);
});
afterEach(() => { cleanup(); link.mockReset(); });

describe('readAskProjectNextStep', () => {
  it('reads the newest run that took the photo and leaves out settled photos', async () => {
    const result = await readAskProjectNextStep('doc', new AbortController().signal, sources({
      // A Review decision on ordinal 1 and a fix on ordinal 3 of this run; a fix in the older run does not count.
      decisions: () => [{ jobId: 'run', ordinal: 1 }], fixes: () => [{ jobId: 'run', ordinal: 3 }, { jobId: 'old', ordinal: 4 }],
    }));
    expect(result).toEqual({ projectId: PROJECT.id, step: { label: '2 more photos in this run are held for size.', jobId: 'run', remaining: 2, reason: SIZE } });
  });

  it('reads notes as main stores them, through the default stores', async () => {
    for (let ordinal = 0; ordinal < 4; ordinal++) expect(recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10)).toBe(true);
    const result = await readAskProjectNextStep('doc', new AbortController().signal, { database: database([job('run', 5, REFS)]) });
    expect(result?.step.remaining).toBe(3);
  });

  it('is null for a photo no project knows, and for a photo no run took', async () => {
    link.mockReturnValue(undefined);
    expect(await readAskProjectNextStep('doc', new AbortController().signal, sources())).toBeNull();
    link.mockReturnValue({ projectId: PROJECT.id, refId: 'elsewhere', projectCreatedAt: PROJECT.createdAt });
    expect(await readAskProjectNextStep('doc', new AbortController().signal, sources())).toBeNull();
  });
});

describe('AskProjectNextStep', () => {
  it('shows the line and goes back to that run\'s Review, then closes Ask', async () => {
    const onLeave = vi.fn();
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={onLeave} sources={sources()} />);
    expect(await screen.findByText('4 more photos in this run are held for size.')).toBeTruthy();
    // The same return arrow as the arrival row's Back, so the two read as one control; the words carry the name.
    const back = screen.getByRole('button', { name: 'Back to Review' });
    expect(back.querySelector('svg[data-ask-glyph="return"]')?.getAttribute('aria-hidden')).toBe('true');
    await userEvent.click(back);
    // The hub is on the project page, and the Review request is waiting for it: ProjectDetail takes it on mount
    // (`takeProjectMethodReview`) or through its listener when it is already mounted.
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe(PROJECT.id);
    expect(takeProjectMethodReview(PROJECT.id)).toBe('run');
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('says it was the last one when every other photo is settled', async () => {
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined}
      sources={sources({ fixes: () => [0, 1, 3, 4].map(ordinal => ({ jobId: 'run', ordinal })) })} />);
    expect(await screen.findByText('That was the last photo held for size in this run.')).toBeTruthy();
  });

  it('hides after Undo, and shows nothing on a photo outside a project or when a read fails', async () => {
    const read = sources();
    const { rerender } = render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={read} />);
    await screen.findByRole('button', { name: 'Back to Review' });
    rerender(<AskProjectNextStep documentId="doc" kept undone onLeave={() => undefined} sources={read} />);
    expect(screen.queryByRole('button', { name: 'Back to Review' })).toBeNull();
    cleanup();

    link.mockReturnValue(undefined);
    const list = vi.fn(async () => ({ jobs: [] }));
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={sources({ database: { list } as never })} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();

    link.mockReturnValue({ projectId: PROJECT.id, refId: 'r2', projectCreatedAt: PROJECT.createdAt });
    const failing = sources({ database: { list: vi.fn(async () => { throw new Error('closed'); }) } as never });
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={failing} />);
    await waitFor(() => expect(failing.database!.list).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('stops its read when it unmounts', async () => {
    let release!: () => void;
    const list = vi.fn(() => new Promise<{ jobs: AutomationJobRecord[] }>(resolve => { release = () => resolve({ jobs: [job('run', 5, REFS)] }); }));
    const { unmount } = render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={sources({ database: { list } as never })} />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    const errors = vi.spyOn(console, 'error');
    unmount();
    release();
    await act(async () => { await Promise.resolve(); });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('askConversationNote (the host slot)', () => {
  const saved = <p>Saved here.</p>;
  it('carries the step only while the photo is kept and not undone', () => {
    const kept = askConversationNote({ savedNote: saved, documentId: 'doc', kept: true, undone: false, onLeave: () => undefined });
    render(<>{kept}</>);
    expect(screen.getByText('Saved here.')).toBeTruthy();
    cleanup();
    for (const [kept, undone] of [[false, false], [true, true]] as const) {
      const note = askConversationNote({ savedNote: null, documentId: 'doc', kept, undone, onLeave: () => undefined });
      expect(note).toBeNull();
    }
    expect(askConversationNote({ savedNote: null, documentId: null, kept: true, undone: false, onLeave: () => undefined })).toBeNull();
    expect(askConversationNote({ savedNote: saved, documentId: 'doc', kept: false, undone: false, onLeave: () => undefined })).not.toBeNull();
  });

  it('renders the step inside the slot for a kept held project photo', async () => {
    link.mockReturnValue({ projectId: PROJECT.id, refId: 'r2', projectCreatedAt: PROJECT.createdAt });
    // The default sources: notes written as the run writes them; no decisions or fixes yet.
    for (let ordinal = 0; ordinal < 3; ordinal++) recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10);
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    vi.spyOn(automationJobsDatabase, 'list').mockResolvedValue({ jobs: [job('run', 5, REFS)] } as never);
    render(<>{askConversationNote({ savedNote: saved, documentId: 'doc', kept: true, undone: false, onLeave: () => undefined })}</>);
    expect(await screen.findByText('2 more photos in this run are held for size.')).toBeTruthy();
    vi.restoreAllMocks();
  });
});
