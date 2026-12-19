// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { readSource, useProjectLookAuthoring, type ProjectLookSaved } from './useProjectLookAuthoring';

// Drives Look authoring with no dialog mounted, through the same calls the Make These Consistent dialog makes:
// choose samples, Continue, Try on Samples, replace one sample, try the newcomer, accept, Save.
const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSource: vi.fn(), accept: vi.fn(), prove: vi.fn(), save: vi.fn(),
  learnBrandMarks: vi.fn() }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  tryProjectMethodOnSamples: mocks.tryOnSamples, acceptProjectSample: mocks.accept, proveProjectMethod: mocks.prove,
  saveProvenProjectMethod: mocks.save,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;

beforeEach(() => {
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  mocks.learnBrandMarks.mockResolvedValue(null);
  mocks.tryOnSamples.mockImplementation(async (_project, _version, _parameters, refIds: readonly string[], _read,
    onProgress: (done: number, trial: ProjectSampleTrial) => void) => refIds.map((refId, index) => {
    const trial = { refId, witness: { id: refId }, trial: { sample: { id: refId }, result: { status: 'checks-passed', receipt: { checks: [] } } },
      reason: null } as unknown as ProjectSampleTrial;
    onProgress(index + 1, trial);
    return trial;
  }));
  mocks.accept.mockResolvedValue(true);
  mocks.prove.mockImplementation(async (version, parameters, trials: readonly ProjectSampleTrial[]) => ({
    context: { version, parameters } as never, proof: { trials: trials.map(trial => ({ sample: { id: trial.refId } })) } }));
  mocks.save.mockResolvedValue('saved');
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function renderAuthoring() {
  const onLookSaved = vi.fn<(saved: ProjectLookSaved) => void>();
  const rereadSaved = vi.fn(async () => ({ methods: [] }));
  const hook = renderHook(() => {
    const [view, setView] = useState<string>('samples');
    const [message, setMessage] = useState<string | null>(null);
    return { view, message, ...useProjectLookAuthoring({ project, selectedIds: [], view, setView, setMessage, rereadSaved, onLookSaved }) };
  });
  return { ...hook, onLookSaved };
}

it('authors a Look without the dialog: samples, try, replace one, accept, save', async () => {
  const { result, onLookSaved } = renderAuthoring();
  // Choose samples, as the picker does, then Continue to the settings step.
  act(() => result.current.setManualSamples(['a', 'b', 'c']));
  act(() => result.current.continueFromSamples());
  expect(result.current.view).toBe('request');

  // Try on Samples builds the hand-made Look from the settings and tries every chosen sample.
  await act(async () => { await result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
  expect(result.current.view).toBe('proof');
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
  const [firstProject, version, parameters, firstIds, reader] = mocks.tryOnSamples.mock.calls[0]!;
  expect(firstProject).toBe(project);
  expect(version).toBe(result.current.version);
  expect(parameters).toEqual({});
  expect(firstIds).toEqual(['a', 'b', 'c']);
  expect(reader).toBe(readSource);
  expect(result.current.trials.map(trial => trial.refId)).toEqual(['a', 'b', 'c']);

  // Replace b: the others keep their results; only the newcomer is tried.
  act(() => result.current.replaceSample('b'));
  expect(result.current.view).toBe('samples');
  expect(result.current.replacing).toBe('b');
  expect(result.current.samples).toEqual(['a', 'c']);
  act(() => result.current.setManualSamples([...result.current.samples, 'd']));
  const { tryVersion, samples, engineSpend, keptTrials } = result.current;
  expect(keptTrials.map(trial => trial.refId)).toEqual(['a', 'c']);
  await act(async () => { await tryVersion(version, samples, readSource, engineSpend, keptTrials); });
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(2);
  expect(mocks.tryOnSamples.mock.calls[1]![1]).toBe(version);
  expect(mocks.tryOnSamples.mock.calls[1]![3]).toEqual(['d']);
  expect(result.current.trials.map(trial => trial.refId)).toEqual(['a', 'c', 'd']);

  // Accept the remaining samples; the Look is then proved on the accepted ones.
  await act(async () => { await result.current.acceptSamples(result.current.remaining); });
  expect(mocks.accept.mock.calls.map(([trial]) => (trial as ProjectSampleTrial).refId)).toEqual(['a', 'c', 'd']);
  await waitFor(() => expect(result.current.proof).not.toBeNull());
  expect(mocks.prove).toHaveBeenCalledWith(version, {}, result.current.trials);

  // Save persists the proved Look once and hands it to the host to open Apply.
  await act(async () => { await result.current.save(); });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  const [projectId, context, proof] = mocks.save.mock.calls[0]!;
  expect(projectId).toBe(project.id);
  expect(context).toMatchObject({ version });
  expect(proof).toEqual({ trials: [{ sample: { id: 'a' } }, { sample: { id: 'c' } }, { sample: { id: 'd' } }] });
  expect(onLookSaved).toHaveBeenCalledTimes(1);
  expect(onLookSaved.mock.calls[0]![0]).toMatchObject({ version, proof, reproof: false });
  expect(result.current.message).toMatch(/saved/i);
});

it('passes useWorkers to learnProjectBrandMarks and unblocks brandMarksReady on onPreliminary without aborting the full pass', async () => {
  let resolveFull!: (value: { templates: []; photos: number; distinctPhotos: number }) => void;
  let capturedSignal: AbortSignal | undefined;
  let capturedOptions: { useWorkers?: boolean; onPreliminary?: (markSet: { templates: []; photos: number; distinctPhotos: number }) => void } | undefined;
  mocks.learnBrandMarks.mockImplementation((_proj, _read, signal, _digest, options) => {
    capturedSignal = signal;
    capturedOptions = options;
    return new Promise(resolve => { resolveFull = resolve; });
  });

  const { result } = renderAuthoring();
  await waitFor(() => expect(mocks.learnBrandMarks).toHaveBeenCalledTimes(1));
  expect(capturedOptions?.useWorkers).toBe(true);
  expect(typeof capturedOptions?.onPreliminary).toBe('function');
  expect(result.current.brandMarksReady).toBe(false);
  expect(result.current.brandMarksLearning).toBe(true);

  act(() => {
    capturedOptions?.onPreliminary?.({ templates: [], photos: 32, distinctPhotos: 32 });
  });
  expect(result.current.brandMarksReady).toBe(true);
  expect(result.current.brandMarksLearning).toBe(true);
  expect(capturedSignal?.aborted).toBe(false);
  expect(mocks.learnBrandMarks).toHaveBeenCalledTimes(1);

  await act(async () => {
    resolveFull({ templates: [], photos: 256, distinctPhotos: 256 });
  });
  await waitFor(() => expect(result.current.brandMarksLearning).toBe(false));
  expect(result.current.brandMarksReady).toBe(true);
  expect(mocks.learnBrandMarks).toHaveBeenCalledTimes(1);
});

it('exposes startingTrial and waitingForLogos while Try waits for the first logo pass', async () => {
  let resolveMarks!: (value: { templates: []; photos: number; distinctPhotos: number }) => void;
  mocks.learnBrandMarks.mockImplementation(() => new Promise(resolve => { resolveMarks = resolve; }));

  const { result } = renderAuthoring();
  act(() => result.current.setManualSamples(['a', 'b', 'c']));
  act(() => result.current.continueFromSamples());
  expect(result.current.startingTrial).toBe(false);
  expect(result.current.waitingForLogos).toBe(false);

  let pendingTry!: Promise<void>;
  act(() => { pendingTry = result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.startingTrial).toBe(true));
  expect(result.current.waitingForLogos).toBe(true);
  expect(mocks.tryOnSamples).not.toHaveBeenCalled();

  await act(async () => {
    resolveMarks({ templates: [], photos: 6, distinctPhotos: 6 });
    await pendingTry;
  });
  expect(result.current.startingTrial).toBe(false);
  expect(result.current.waitingForLogos).toBe(false);
  expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1);
});

it('stopTrial aborts an in-flight trial, ignores late progress, and never touches saved data', async () => {
  let capturedSignal = null as AbortSignal | null;
  let capturedProgress = null as ((done: number, trial: ProjectSampleTrial) => void) | null;
  mocks.tryOnSamples.mockImplementation((_project, _version, _parameters, _refIds, _read, onProgress, signal) => {
    capturedProgress = onProgress;
    capturedSignal = signal ?? null;
    return new Promise(() => {});
  });

  const { result } = renderAuthoring();
  act(() => result.current.setManualSamples(['a', 'b', 'c']));
  act(() => result.current.continueFromSamples());

  act(() => { void result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.trialProgress).toBe(0));
  expect(result.current.view).toBe('proof');
  expect(capturedSignal?.aborted).toBe(false);

  const firstTrial = { refId: 'a', witness: { id: 'a' }, trial: { sample: { id: 'a' }, result: { status: 'checks-passed', receipt: { checks: [] } } },
    reason: null } as unknown as ProjectSampleTrial;
  act(() => capturedProgress?.(1, firstTrial));
  expect(result.current.trialProgress).toBe(1);
  expect(result.current.trials.map(t => t.refId)).toEqual(['a']);

  act(() => result.current.stopTrial());
  expect(capturedSignal?.aborted).toBe(true);
  expect(result.current.trialProgress).toBeNull();
  expect(result.current.startingTrial).toBe(false);
  expect(result.current.view).toBe('proof');
  expect(result.current.message).toBe(COPY.trialStopped);

  // A late partial callback from a slow worker after Stop must not overwrite state.
  const lateTrial = { refId: 'b', witness: { id: 'b' }, trial: { sample: { id: 'b' }, result: { status: 'checks-passed', receipt: { checks: [] } } },
    reason: null } as unknown as ProjectSampleTrial;
  act(() => capturedProgress?.(2, lateTrial));
  expect(result.current.trialProgress).toBeNull();
  expect(result.current.trials.map(t => t.refId)).toEqual(['a']);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.prove).not.toHaveBeenCalled();
});

it('sets quotaBlocked when saving hits the 12-version limit and clears it on a successful retry', async () => {
  mocks.save.mockResolvedValueOnce('quota').mockResolvedValueOnce('saved');
  const { result, onLookSaved } = renderAuthoring();
  act(() => result.current.setManualSamples(['a', 'b', 'c']));
  act(() => result.current.continueFromSamples());
  await act(async () => { await result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
  await act(async () => { await result.current.acceptSamples(result.current.remaining); });
  await waitFor(() => expect(result.current.proof).not.toBeNull());

  await act(async () => { await result.current.save(); });
  expect(result.current.quotaBlocked).toBe(true);
  expect(result.current.message).toBe(COPY.saveQuota);
  expect(onLookSaved).not.toHaveBeenCalled();

  await act(async () => { await result.current.save(); });
  expect(result.current.quotaBlocked).toBe(false);
  expect(onLookSaved).toHaveBeenCalledTimes(1);
});
