// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import { runProjectMethodJob } from '@/lib/automation/project/jobs/projectMethodExecutor';
import {
  readTestSnapshot, realProjectMethodWorkers, realWorkerJobSetup, type ProjectMethodSnapshotPixels,
} from '@/lib/automation/project/jobs/projectMethodBatchWorker.testFixture';
import type { ContextHoldReason, ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { takeProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import {
  AskConversationNotSaved, AskProjectNextStep, askConversationNote, askProjectNeedYouCount, readAskProjectNextStep, useAskProjectStillHeld, type AskProjectNextStepSources,
} from './AskProjectNextStep';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { AskNextWords } from './AskNextWords';
import { AskKeptSeatContext, type AskKeptOffers, type AskKeptSeat } from './askKeptStep';

const link = vi.hoisted(() => vi.fn());
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({ getProjectDocumentLink: link }));
// While set, every photo a project run prepares comes back from the runner as a size hold (no Method runs).
const holdAll = vi.hoisted(() => ({ on: false, snapshots: new Map() as ProjectMethodSnapshotPixels }));
// The real worker reads a snapshot photo's pixels from the library's snapshot store; this serves them.
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentSnapshotResource: async (tileDocumentId: string, _resource: string, maxPixels?: number) =>
    readTestSnapshot(holdAll.snapshots, tileDocumentId, maxPixels),
}));
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return { ...actual, runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => (holdAll.on
    ? { status: 'needs-check' as const, receipt: { methodDigest: null, invocationDigest: null, catalogDigest: null, pixelDigest: null,
      source: { width: args[1].width, height: args[1].height }, checks: [], failures: ['source-enlargement-required'],
      keepSizeEligible: true, requiredEnlargement: 2.5, enlargementLimit: 1.5 } }
    : actual.runLocalMethod(...args))) };
});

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
afterEach(() => { cleanup(); link.mockReset(); holdAll.on = false; holdAll.snapshots.clear(); vi.unstubAllGlobals(); });

describe('readAskProjectNextStep', () => {
  it('reads the newest run that took the photo and leaves out settled photos', async () => {
    const result = await readAskProjectNextStep('doc', new AbortController().signal, sources({
      // A Review decision on ordinal 1 and a fix on ordinal 3 of this run; a fix in the older run does not count.
      decisions: () => [{ jobId: 'run', ordinal: 1 }], fixes: () => [{ jobId: 'run', ordinal: 3 }, { jobId: 'old', ordinal: 4 }],
    }));
    expect(result).toEqual({
      projectId: PROJECT.id, refId: 'r2', step: { label: '2 more photos in this run need you for size.', jobId: 'run', remaining: 2, reason: SIZE },
      // Every other unsettled photo of the run, with its reason; the repeat plan picks the same-reason ones.
      held: [{ refId: 'r0', reason: SIZE }, { refId: 'r4', reason: SIZE }, { refId: 'r5', reason: 'not-separated' }],
    });
  });

  it('reads notes as main stores them, through the default stores', async () => {
    for (let ordinal = 0; ordinal < 4; ordinal++) expect(recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10)).toBe(true);
    const result = await readAskProjectNextStep('doc', new AbortController().signal, { database: database([job('run', 5, REFS)]) });
    expect(result?.step.remaining).toBe(3);
  });

  it('offers the other held photos of a run made on the worker path, from the notes that run stored', async () => {
    const s = await realWorkerJobSetup(holdAll.snapshots, { total: 5, now: () => 5_000 });
    const refIds = s.project.documents.map(doc => doc.id);
    useLibraryStore.setState({ projects: [s.project] });
    link.mockReturnValue({ projectId: s.project.id, refId: refIds[2], projectCreatedAt: s.project.createdAt });
    realProjectMethodWorkers();
    holdAll.on = true;
    const claimed = await s.database.claim('method-job', 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Missing method job');
    // The app's shadow writes to the default notes store; there are no earlier choices, so each note applies nothing.
    await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource,
      browserWorker: { ensureReadPermission: async () => false },
      contextShadow: async run => ({ adjustments: [], recordContextNote: entry => {
        if (entry.jobId === run.jobId) recordContextNote(run.projectId, entry, 10);
      } }) }, async () => s.project, { assertActive() {} });
    expect(s.publication.readSource).not.toHaveBeenCalled();

    const result = await readAskProjectNextStep('doc', new AbortController().signal,
      { database: s.database, decisions: () => [], fixes: () => [] });
    expect(result).toEqual({ projectId: s.project.id, refId: refIds[2],
      step: { label: '4 more photos in this run need you for size.', jobId: 'method-job', remaining: 4, reason: SIZE },
      held: [0, 1, 3, 4].map(ordinal => ({ refId: refIds[ordinal], reason: SIZE })) });
  }, 60_000);

  it('is null for a photo no project knows, and for a photo no run took', async () => {
    link.mockReturnValue(undefined);
    expect(await readAskProjectNextStep('doc', new AbortController().signal, sources())).toBeNull();
    link.mockReturnValue({ projectId: PROJECT.id, refId: 'elsewhere', projectCreatedAt: PROJECT.createdAt });
    expect(await readAskProjectNextStep('doc', new AbortController().signal, sources())).toBeNull();
  });

  it('drops held photos whose saved head moved after the run, and keeps untouched or metadata-only photos', async () => {
    const savedRefs = ['r0', 'r1', 'r2', 'r3', 'r4'].map(id => ({
      id, title: id, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` }, revisionAtAdd: 1, versions: [],
    }));
    // r0: edited and saved (new snapshot head + version); r3: replaced at version cap (new head, same version count);
    // r4: handle promoted to snapshot on save; r1: metadata-only change (title/rating); r2: photo the offer sits under.
    const docs = [
      { ...savedRefs[0]!, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-r0-saved' }, revisionAtAdd: 2,
        versions: [{ id: 'v0', tileDocumentId: 'tile-r0', savedAt: 9, estimatedBytes: 16, revisionAtSave: 1 }] },
      { ...savedRefs[1]!, title: 'Renamed', rating: 5 },
      savedRefs[2]!,
      { ...savedRefs[3]!, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-r3-saved' }, revisionAtAdd: 4 },
      { ...savedRefs[4]!, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-r4-saved' }, revisionAtAdd: 2 },
    ];
    useLibraryStore.setState({ projects: [{ ...PROJECT, documents: docs }] });
    const jobWithHeads = {
      id: 'run', createdAt: 5, plan: {
        kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: PROJECT.id },
        projectMethod: {
          projectCreatedAt: PROJECT.createdAt,
          targets: ['r0', 'r1', 'r2', 'r3', 'r4'].map(documentRefId => ({
            documentRefId,
            headTileDocumentId: documentRefId === 'r4' ? null : `tile-${documentRefId}`,
            revisionAtAdd: documentRefId === 'r4' ? null : 1,
            versionCount: 0,
            sourceJson: '{}',
          })),
        },
      },
    } as unknown as AutomationJobRecord;
    const result = await readAskProjectNextStep('doc', new AbortController().signal, {
      database: database([jobWithHeads]),
      notes: () => [{ jobId: 'run', notes: [0, 1, 2, 3, 4].map(ordinal => note('run', ordinal, SIZE)) }],
      decisions: () => [], fixes: () => [],
    });
    expect(result).toEqual({
      projectId: PROJECT.id, refId: 'r2',
      step: { label: '1 more photo in this run needs you for size.', jobId: 'run', remaining: 1, reason: SIZE },
      held: [{ refId: 'r1', reason: SIZE }],
    });
  });

  it('keeps stale-source holds counted even when their head differs from the plan head, unless explicitly settled', async () => {
    const refs = ['r0', 'r1', 'r2', 'r3'];
    // Every photo's live head differs from the plan-time head because that mismatch is why stale-source fired.
    const docs = refs.map(id => ({
      id, title: id, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}-moved` }, revisionAtAdd: 2, versions: [],
    }));
    useLibraryStore.setState({ projects: [{ ...PROJECT, documents: docs }] });
    const jobWithHeads = {
      id: 'run', createdAt: 5, plan: {
        kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: PROJECT.id },
        projectMethod: {
          projectCreatedAt: PROJECT.createdAt,
          targets: refs.map(documentRefId => ({
            documentRefId, headTileDocumentId: `tile-${documentRefId}`, revisionAtAdd: 1, versionCount: 0, sourceJson: '{}',
          })),
        },
      },
    } as unknown as AutomationJobRecord;
    const result = await readAskProjectNextStep('doc', new AbortController().signal, {
      database: database([jobWithHeads]),
      notes: () => [{ jobId: 'run', notes: refs.map((_, ordinal) => note('run', ordinal, 'stale-source')) }],
      // Explicit Review decision on r1 still drops r1; r0 and r3 stay counted.
      decisions: () => [{ jobId: 'run', ordinal: 1 }],
      fixes: () => [],
    });
    expect(result).toEqual({
      projectId: PROJECT.id, refId: 'r2',
      step: { label: '2 more photos in this run need you for a changed photo.', jobId: 'run', remaining: 2, reason: 'stale-source' },
      held: [{ refId: 'r0', reason: 'stale-source' }, { refId: 'r3', reason: 'stale-source' }],
    });
  });
});

describe('AskProjectNextStep', () => {
  it('shows the line and goes back to the project grid, not to Review, then closes Ask', async () => {
    const onLeave = vi.fn();
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={onLeave} sources={sources()} />);
    expect(await screen.findByText('4 more photos in this run need you for size.')).toBeTruthy();
    // The same return arrow as the arrival row's Back, so the two read as one control; the words carry the name.
    const back = screen.getByRole('button', { name: 'Back to Project' });
    expect(back.querySelector('svg[data-ask-glyph="return"]')?.getAttribute('aria-hidden')).toBe('true');
    // The thread's 12 px quiet action, alone on its line at the right, after the sentence.
    expect(back.className).toContain(ASK_QUIET_ACTION_CLASS);
    expect(back.className).toContain('ml-auto');
    expect(back.parentElement!.className).toBe('flex w-full');
    expect(back.parentElement!.childElementCount).toBe(1);
    expect(screen.getByText('4 more photos in this run need you for size.').compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Try the Same/u })).toBeNull();
    await userEvent.click(back);
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe(PROJECT.id);
    // The run's results are on the project's grid; no Review request waits for ProjectDetail.
    expect(takeProjectMethodReview(PROJECT.id)).toBeNull();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('offers the kept on-device fix on the other photos held for the same reason, once', async () => {
    const onRepeat = vi.fn();
    const onLeave = vi.fn();
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={onLeave} sources={sources()}
      keptRequest={{ words: 'make it bigger', madeBy: 'device' }} onRepeat={onRepeat} />);
    const offer = await screen.findByRole('button', { name: 'Try the Same on 4 Photos' });
    // The offer splits into a plain sentence and a one-line button; the run's count line gives way to it; the way back stays.
    // The count is on the button and the pinned project row, so the sentence names only the reason.
    const sentence = screen.getByText('Same reason: size.');
    expect(sentence.tagName).toBe('P');
    expect(sentence.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText('4 more photos in this run need you for size.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to Project' })).toBeTruthy();
    await userEvent.dblClick(offer);
    expect(onRepeat).toHaveBeenCalledTimes(1);
    expect(onRepeat.mock.calls[0]![0]).toMatchObject({ kind: 'set', needsConsent: false, words: 'make it bigger', refIds: ['r0', 'r1', 'r3', 'r4'], count: 4 });
    expect(offer.getAttribute('aria-disabled')).toBe('true');
    // Ask stays open: the drafts are the host's to make, and nothing is kept.
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('names the image engine on the button when the plan needs consent, and hands over the consent plan', async () => {
    const onRepeat = vi.fn();
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined}
      sources={sources({ fixes: () => [{ jobId: 'run', ordinal: 0 }] })} perPhotoCostMicros={50_000}
      keptRequest={{ words: 'marble background', madeBy: 'engine' }} onRepeat={onRepeat} />);
    const offer = await screen.findByRole('button', { name: 'Try the Same on 3 Photos with the Image Engine…' });
    expect(screen.getByText('Same reason: size.')).toBeTruthy();
    expect(screen.queryByText(/3 more photos/u)).toBeNull();
    await userEvent.click(offer);
    expect(onRepeat).toHaveBeenCalledTimes(1);
    expect(onRepeat.mock.calls[0]![0]).toMatchObject({ kind: 'needs-consent', needsConsent: true, count: 3, total: 150_000, refIds: ['r1', 'r3', 'r4'] });
  });

  it('drops a photo saved after the run from the repeat offer count and total', async () => {
    const refs = ['r0', 'r1', 'r2', 'r3', 'r4'];
    const docs = refs.map(id => ({
      id, title: id, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: id === 'r0' ? 'tile-r0-saved' : `tile-${id}` },
      revisionAtAdd: id === 'r0' ? 2 : 1,
      versions: id === 'r0' ? [{ id: 'v0', tileDocumentId: 'tile-r0', savedAt: 9, estimatedBytes: 16, revisionAtSave: 1 }] : [],
    }));
    useLibraryStore.setState({ projects: [{ ...PROJECT, documents: docs }] });
    const jobWithHeads = {
      id: 'run', createdAt: 5, plan: {
        kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: PROJECT.id },
        projectMethod: {
          projectCreatedAt: PROJECT.createdAt,
          targets: refs.map(documentRefId => ({
            documentRefId, headTileDocumentId: `tile-${documentRefId}`, revisionAtAdd: 1, versionCount: 0, sourceJson: '{}',
          })),
        },
      },
    } as unknown as AutomationJobRecord;
    const onRepeat = vi.fn();
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined}
      sources={{ database: database([jobWithHeads]), notes: () => [{ jobId: 'run', notes: refs.map((_, ordinal) => note('run', ordinal, SIZE)) }],
        decisions: () => [], fixes: () => [] }}
      perPhotoCostMicros={50_000} keptRequest={{ words: 'marble background', madeBy: 'engine' }} onRepeat={onRepeat} />);
    const offer = await screen.findByRole('button', { name: 'Try the Same on 3 Photos with the Image Engine…' });
    await userEvent.click(offer);
    expect(onRepeat).toHaveBeenCalledTimes(1);
    expect(onRepeat.mock.calls[0]![0]).toMatchObject({ kind: 'needs-consent', needsConsent: true, count: 3, total: 150_000, refIds: ['r1', 'r3', 'r4'] });
  });

  it('says it was the last one, with no offer, when every other photo is settled', async () => {
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} keptRequest={{ words: 'bigger', madeBy: 'device' }}
      onRepeat={vi.fn()} sources={sources({ fixes: () => [0, 1, 3, 4].map(ordinal => ({ jobId: 'run', ordinal })) })} />);
    expect(await screen.findByText('That was the last photo that needed you for size in this run.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Try the Same/u })).toBeNull();
  });

  it('hides after Undo, and shows nothing on a photo outside a project or when a read fails', async () => {
    const read = sources();
    const { rerender } = render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={read} />);
    await screen.findByRole('button', { name: 'Back to Project' });
    rerender(<AskProjectNextStep documentId="doc" kept undone onLeave={() => undefined} sources={read} />);
    expect(screen.queryByRole('button', { name: 'Back to Project' })).toBeNull();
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

describe('AskConversationNotSaved', () => {
  it('waits while the kept row says its own line, and is said otherwise', () => {
    const said = 'This conversation is not saved on this device.';
    const { rerender } = render(<AskKeptSeatContext.Provider value={{ seated: true, report: () => undefined }}><AskConversationNotSaved /></AskKeptSeatContext.Provider>);
    expect(screen.queryByText(said)).toBeNull();
    rerender(<AskKeptSeatContext.Provider value={{ seated: false, report: () => undefined }}><AskConversationNotSaved /></AskKeptSeatContext.Provider>);
    expect(screen.getByText(said)).toBeTruthy();
  });
});

describe('askConversationNote (the host slot)', () => {
  const saved = <p>Saved here.</p>;
  it('carries the step only while the photo is kept and not undone', () => {
    const kept = askConversationNote({ savedNote: saved, documentId: 'doc', kept: true, undone: false, onLeave: () => undefined });
    render(<>{kept}</>);
    expect(screen.getByText('Saved here.')).toBeTruthy();
    cleanup();
    expect(askConversationNote({ savedNote: null, documentId: 'doc', kept: false, undone: false, onLeave: () => undefined })).toBeNull();
    expect(askConversationNote({ savedNote: null, documentId: null, kept: true, undone: false, onLeave: () => undefined })).toBeNull();
    expect(askConversationNote({ savedNote: saved, documentId: 'doc', kept: false, undone: false, onLeave: () => undefined })).not.toBeNull();
  });

  it('after Undo keeps only the way back on a project photo, at once, and it leaves Ask for the project', async () => {
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    const list = vi.spyOn(automationJobsDatabase, 'list').mockResolvedValue({ jobs: [job('run', 5, REFS)] } as never);
    for (let ordinal = 0; ordinal < 3; ordinal++) recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10);
    const onLeave = vi.fn();
    // The host passes kept: false once the Keep is no longer the newest command; either way an undone photo keeps the way back.
    for (const kept of [false, true]) {
      render(<>{askConversationNote({ savedNote: null, documentId: 'doc', kept, undone: true, onLeave })}</>);
      const back = screen.getByRole('button', { name: 'Back to Project' });
      expect(back.closest('[data-ask-project-back-after-undo="true"]')).not.toBeNull();
      expect(back.className).toContain(ASK_QUIET_ACTION_CLASS);
      expect(screen.queryByText(/need you/u)).toBeNull();
      expect(screen.queryByRole('button', { name: /Try the Same/u })).toBeNull();
      if (!kept) {
        await userEvent.click(back);
        expect(useEditorStore.getState().hubOpen).toBe(true);
        expect(useLibraryStore.getState().hubProjectId).toBe(PROJECT.id);
        expect(onLeave).toHaveBeenCalledTimes(1);
        useEditorStore.getState().setHubOpen(false);
      }
      cleanup();
    }
    // The way back reads no run.
    expect(list).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('after Undo draws no way back on a photo outside a project or of a deleted project', () => {
    link.mockReturnValue(undefined);
    const { container } = render(<>{askConversationNote({ savedNote: null, documentId: 'doc', kept: false, undone: true, onLeave: () => undefined })}</>);
    expect(container.textContent).toBe('');
    cleanup();
    link.mockReturnValue({ projectId: PROJECT.id, refId: 'r2', projectCreatedAt: PROJECT.createdAt });
    useLibraryStore.setState({ projects: [{ ...PROJECT, deletedAt: 1 } as LibraryProject] });
    const deleted = render(<>{askConversationNote({ savedNote: null, documentId: 'doc', kept: false, undone: true, onLeave: () => undefined })}</>);
    expect(deleted.container.textContent).toBe('');
  });

  it('renders the step inside the slot for a kept held project photo', async () => {
    link.mockReturnValue({ projectId: PROJECT.id, refId: 'r2', projectCreatedAt: PROJECT.createdAt });
    // The default sources: notes written as the run writes them; no decisions or fixes yet.
    for (let ordinal = 0; ordinal < 3; ordinal++) recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10);
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    vi.spyOn(automationJobsDatabase, 'list').mockResolvedValue({ jobs: [job('run', 5, REFS)] } as never);
    render(<>{askConversationNote({ savedNote: saved, documentId: 'doc', kept: true, undone: false, onLeave: () => undefined })}</>);
    expect(await screen.findByText('2 more photos in this run need you for size.')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('passes the kept request and onRepeat through to the offer', async () => {
    for (let ordinal = 0; ordinal < 3; ordinal++) recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10);
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    vi.spyOn(automationJobsDatabase, 'list').mockResolvedValue({ jobs: [job('run', 5, REFS)] } as never);
    const onRepeat = vi.fn();
    render(<>{askConversationNote({ savedNote: saved, documentId: 'doc', kept: true, undone: false, onLeave: () => undefined,
      keptRequest: { words: 'bigger', madeBy: 'device' }, onRepeat })}</>);
    await userEvent.click(await screen.findByRole('button', { name: 'Try the Same on 2 Photos' }));
    expect(onRepeat).toHaveBeenCalledWith(expect.objectContaining({ refIds: ['r0', 'r1'], count: 2 }));
    vi.restoreAllMocks();
  });
  it('reports the repeat offer up to the host while it shows, and not when there is only the run line', async () => {
    const onOfferShown = vi.fn();
    const { rerender } = render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={sources()}
      keptRequest={{ words: 'make it bigger', madeBy: 'device' }} onRepeat={vi.fn()} onOfferShown={onOfferShown} />);
    await screen.findByRole('button', { name: 'Try the Same on 4 Photos' });
    expect(onOfferShown).toHaveBeenLastCalledWith(true);
    // Undo takes the offer away; the host hears it is gone so the Next row's Apply can come back.
    rerender(<AskProjectNextStep documentId="doc" kept undone onLeave={() => undefined} sources={sources()}
      keptRequest={{ words: 'make it bigger', madeBy: 'device' }} onRepeat={vi.fn()} onOfferShown={onOfferShown} />);
    expect(onOfferShown).toHaveBeenLastCalledWith(false);
    cleanup();
    const lineOnly = vi.fn();
    render(<AskProjectNextStep documentId="doc" kept undone={false} onLeave={() => undefined} sources={sources()} onOfferShown={lineOnly} />);
    await screen.findByText('4 more photos in this run need you for size.');
    expect(lineOnly).not.toHaveBeenCalledWith(true);
  });

  it('passes onOfferShown through the slot', async () => {
    for (let ordinal = 0; ordinal < 3; ordinal++) recordContextNote(PROJECT.id, note('run', ordinal, SIZE), 10);
    const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
    vi.spyOn(automationJobsDatabase, 'list').mockResolvedValue({ jobs: [job('run', 5, REFS)] } as never);
    const onOfferShown = vi.fn();
    render(<>{askConversationNote({ savedNote: saved, documentId: 'doc', kept: true, undone: false, onLeave: () => undefined,
      keptRequest: { words: 'bigger', madeBy: 'device' }, onRepeat: vi.fn(), onOfferShown })}</>);
    await screen.findByRole('button', { name: 'Try the Same on 2 Photos' });
    await waitFor(() => expect(onOfferShown).toHaveBeenLastCalledWith(true));
    vi.restoreAllMocks();
  });
});

describe('useAskProjectStillHeld', () => {
  it('counts the run\'s other held photos, plus the open photo until its Keep stands', async () => {
    const read = sources({ fixes: () => [{ jobId: 'run', ordinal: 0 }] });
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useAskProjectStillHeld(id, read), { initialProps: { id: 'doc' as string | null } });
    // r1, r3, r4 (size) and r5 (another reason) are still held; r0 is fixed and r2 is the open photo.
    await waitFor(() => expect(result.current).toBe(4));
    expect(askProjectNeedYouCount(result.current, false)).toBe(5);
    expect(askProjectNeedYouCount(result.current, true)).toBe(4);
    rerender({ id: null });
    expect(result.current).toBeNull();
    expect(askProjectNeedYouCount(null, false)).toBe(0);
  });

  it('is null for a photo no run held', async () => {
    link.mockReturnValue(undefined);
    const read = sources();
    const { result } = renderHook(() => useAskProjectStillHeld('doc', read));
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toBeNull();
  });
});

describe('AskProjectNextStep under the kept row', () => {
  function SeatedRow({ children }: Readonly<{ children: ReactNode }>) {
    const [offers, setOffers] = useState<AskKeptOffers>({});
    const report = useCallback<AskKeptSeat['report']>((key, value) => setOffers(current => ({ ...current, [key]: value })), []);
    const seat = useMemo(() => ({ seated: true, report }), [report]);
    return <AskKeptSeatContext.Provider value={seat}>{children}
      <AskNextWords turnId="t" graph={{ operations: [] }} moment="kept" disabled={false} onSend={vi.fn()} onEdit={vi.fn()} onExport={vi.fn()} exportQuiet offers={offers} />
    </AskKeptSeatContext.Provider>;
  }

  it('hands the consent offer to the row as its one filled step, once, through the same onRepeat', async () => {
    const onRepeat = vi.fn();
    const onLeave = vi.fn();
    const { container } = render(<SeatedRow><AskProjectNextStep documentId="doc" kept undone={false} onLeave={onLeave} sources={sources()}
      perPhotoCostMicros={50_000} keptRequest={{ words: 'marble background', madeBy: 'engine' }} onRepeat={onRepeat} /></SeatedRow>);
    const offer = await screen.findByRole('button', { name: 'Try the Same on 4 Photos with the Image Engine…' });
    expect(container.querySelector('[data-ask-project-next-step]')).toBeNull();
    expect(offer.closest('[data-ask-next-words]')).not.toBeNull();
    expect(offer.className).toContain('bg-ask-action');
    expect(offer.getAttribute('data-ask-project-repeat')).toBe('needs-consent');
    expect(screen.getAllByText('Same reason: size.')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Try the Same/u })).toHaveLength(1);
    expect(container.querySelectorAll('[data-ask-kept-step="primary"]')).toHaveLength(1);
    await userEvent.dblClick(offer);
    expect(onRepeat).toHaveBeenCalledTimes(1);
    expect(onRepeat.mock.calls[0]![0]).toMatchObject({ kind: 'needs-consent', needsConsent: true, count: 4 });
    expect(offer.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Back to Project' }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
