// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { readValidPhotoPreps } from '@/lib/library/projectPhotoPrepStore';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { takeClosedProjectMethodRun } from '@/ui/projects/projectMethodsRequest';
import type { ProjectLookAuthoringHost, ProjectLookSaved } from './useProjectLookAuthoring';
import { readSource } from './useProjectLookAuthoring';
import { ALL_PHOTOS_LEFT_ALONE, proposalRunIds, useCatalogueLookProposal } from './useCatalogueLookProposal';

// The page's suggested look drives the authoring hook (faked here, its own test covers it) and starts the run through
// the dialog's own Apply (`useProjectLookApply`, real here) with the dialog's whole-project scope.
const mocks = vi.hoisted(() => ({ authoring: {} as Record<string, unknown>, host: null as ProjectLookAuthoringHost | null,
  submission: vi.fn(), submit: vi.fn(), saved: vi.fn(), plain: vi.fn(async () => false) }));
vi.mock('@/ui/projects/away/plainPhotoCheck', () => ({ everyPhotoIsPlain: mocks.plain, lookRunsWithoutObjectModel: async () => false }));
vi.mock('./useProjectLookAuthoring', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectLookAuthoring')>(),
  useProjectLookAuthoring: (host: ProjectLookAuthoringHost) => { mocks.host = host; return mocks.authoring; },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: mocks.saved, projectMethodRunSubmission: mocks.submission,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodPlan', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodPlan')>(),
  requireCurrentProjectLook: vi.fn(async () => undefined),
}));
vi.mock('@/lib/automation/generalImage/methodSampleSelection', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/methodSampleSelection')>(),
  methodSampleSelectionView: () => ({ canTry: true }),
}));
// A version here may carry the settings it was built from (the chips compare them with the settings shown).
vi.mock('@/ui/projects/project-methods-lazy/projectMethodHandBuilt', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt')>(),
  handBuiltSettingsOf: (v: { settings?: unknown }) => v.settings ?? null,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: mocks.submit }) }));

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const project = { id: 'shop', documents: [] } as unknown as LibraryProject;
const version = { methodId: 'look', provenance: { model: 'on-device' }, definition: { name: 'White' } };
const proof = { trials: [] };
const passed = (refId: string) => ({ refId, trial: { result: { status: 'checks-passed' } } });

function authoring(change: Record<string, unknown> = {}) {
  Object.assign(mocks.authoring, change);
}

beforeEach(() => {
  mocks.saved.mockResolvedValue({ methods: [] });
  mocks.submission.mockResolvedValue({ submission: { kind: 'run' }, unreadable: [] });
  mocks.submit.mockResolvedValue({ status: 'created', job: { id: 'job-1' } });
  mocks.authoring = {
    projectPhotoIds: ids, version: null, trials: [], samples: ['a', 'b', 'c'], previousTrials: [], trialProgress: null,
    failedSuggestedTrials: [], substituteId: undefined, checkedSubstitute: undefined, sizingFix: undefined, assessedOptions: [{}],
    choosingSizeGroup: false, allChosenChecked: true, brandMarksReady: true, tooFewPassed: false, allAccepted: false, proof: null,
    saving: false, remaining: [], sizeChoice: null, settings: { name: '', request: '', margin: 0.1, background: '#ffffff', shadow: 'keep' },
    documentById: new Map(), sampleTitle: (id: string) => id, engineSpend: null, photoDefaults: { size: { width: 4000, height: 3000 } },
    sampleTrial: { current: null }, usePhotoSize: vi.fn(), updateSettings: vi.fn(),
    chooseOneSizeForAll: vi.fn(), pinSamples: vi.fn(), tryOnSamples: vi.fn(async () => { mocks.host!.setView('proof'); }), retryWithSizingFix: vi.fn(),
    tryVersion: vi.fn(async () => undefined), trySubstitute: vi.fn(), acceptSamples: vi.fn(async () => undefined), save: vi.fn(async () => undefined),
  };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('tries the default look on its own, then one click saves it and starts the dialog’s Apply on every photo', async () => {
  const onStarted = vi.fn();
  const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted }));
  // On a project with no saved look, the suggested samples are pinned and tried without a click.
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.authoring.pinSamples).toHaveBeenCalledTimes(1);
  expect(mocks.host?.selectedIds).toEqual([]);
  expect(result.current.ready).toBe(false);

  // The trial runs and all three samples pass: the one button is offered. Nothing has been accepted or saved.
  authoring({ trialProgress: 0 }); rerender();
  authoring({ trialProgress: null, version, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.runCount).toBe(6);
  expect(mocks.authoring.acceptSamples).not.toHaveBeenCalled();
  expect(mocks.authoring.save).not.toHaveBeenCalled();

  // Use This Look on All 6: accept the samples the person saw, then save once the proof is made.
  await act(async () => { await result.current.applyToAll(); });
  expect(mocks.authoring.acceptSamples).toHaveBeenCalledWith(['a', 'b', 'c'].map(passed));
  const saved: ProjectLookSaved = { version: version as never, proof: proof as never, reproof: false, proofMarkScope: null };
  (mocks.authoring.save as ReturnType<typeof vi.fn>).mockImplementation(async () => { mocks.host!.onLookSaved(saved); });
  authoring({ allAccepted: true, proof: { version, proof } }); rerender();
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('job-1'));
  expect(mocks.authoring.save).toHaveBeenCalledTimes(1);
  // Save's own busy flag settling again must not store a second version of the look.
  authoring({ saving: true }); rerender(); authoring({ saving: false }); rerender();
  expect(mocks.authoring.save).toHaveBeenCalledTimes(1);
  // The button stays off once the run is on its way; a second press would start a second run.
  expect(result.current.ready).toBe(false);

  // The same call the dialog's Apply Look makes for an on-device Look on the whole project.
  expect(mocks.submission).toHaveBeenCalledTimes(1);
  expect(mocks.submission.mock.calls[0]).toEqual([project, version, proof, ids, readSource, expect.any(Function),
    { browserOnly: true, offlineOnly: undefined, reviewDrafts: true }, expect.any(AbortSignal), readValidPhotoPreps, ensureReadPermission]);
  expect(mocks.submit).toHaveBeenCalledWith({ kind: 'run' });
  // Review and the band find the run the way they find one started from the dialog.
  expect(takeClosedProjectMethodRun(project.id)).toBe('job-1');
});

it('offers nothing on a project that already has a saved look', async () => {
  mocks.saved.mockResolvedValue({ methods: [{ methodId: 'look' }] });
  const onAvailability = vi.fn();
  const { result } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn(), onAvailability }));
  await waitFor(() => expect(onAvailability).toHaveBeenCalledWith(false));
  expect(result.current.availability).toBe('unavailable');
  expect(mocks.authoring.tryOnSamples).not.toHaveBeenCalled();
  expect(mocks.host?.view).toBe('idle');
});

it('replaces a failed sample automatically, at most twice, then shows it as it is', async () => {
  const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn() }));
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  const failed = { refId: 'c', trial: { result: { status: 'needs-check' } }, reason: 'The background is too busy.' };
  const round = async (replacement: string, expected: number) => {
    authoring({ trialProgress: 0 }); rerender();
    authoring({ trialProgress: null, version, trials: [passed('a'), passed('b'), failed], failedSuggestedTrials: [failed],
      substituteId: replacement, checkedSubstitute: replacement }); rerender();
    await waitFor(() => expect(mocks.authoring.trySubstitute).toHaveBeenCalledTimes(expected));
  };
  await round('d', 1);
  expect(mocks.authoring.trySubstitute).toHaveBeenLastCalledWith('c', 'd');
  await round('e', 2);
  // The third failure is not chased: the suggestion says three samples did not pass and the button stays off.
  authoring({ trialProgress: 0 }); rerender();
  authoring({ trialProgress: null, substituteId: 'f', checkedSubstitute: 'f' }); rerender();
  await waitFor(() => expect(result.current.step.kind).toBe('stuck'));
  expect(mocks.authoring.trySubstitute).toHaveBeenCalledTimes(2);
  expect(result.current.ready).toBe(false);
});

it('a chip change takes the button away until the same samples pass with the new settings, then hands those on', async () => {
  const settings = { name: '', request: '', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 4000, height: 3000 } };
  const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn() }));
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  authoring({ trialProgress: 0, settings }); rerender();
  authoring({ trialProgress: null, version: { ...version, settings }, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.canAdjust).toBe(true);

  let finish!: () => void;
  authoring({
    updateSettings: vi.fn(next => { authoring({ settings: next }); }),
    tryOnSamples: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })),
  });
  act(() => { result.current.adjust({ kind: 'background', value: '#f2f2f2' }); });
  rerender();
  // The look line and the selected chip follow at once; the old samples can no longer be used for the new look.
  expect(result.current.chips.view.background).toBe('#f2f2f2');
  expect(result.current.ready).toBe(false);
  await act(async () => { await result.current.applyToAll(); });
  expect(mocks.authoring.acceptSamples).not.toHaveBeenCalled();
  expect(result.current.handoff.settings.background).toBe('#f2f2f2');

  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  const grey = { ...settings, background: '#f2f2f2' };
  authoring({ trialProgress: 0, version: { ...version, settings: grey }, trials: [] }); rerender();
  authoring({ trialProgress: null, trials: ['a', 'b', 'c'].map(passed) }); rerender();
  act(() => finish());
  await waitFor(() => expect(result.current.ready).toBe(true));
  // No automatic repair runs over the person's change.
  expect(mocks.authoring.retryWithSizingFix).not.toHaveBeenCalled();
  expect(mocks.authoring.trySubstitute).not.toHaveBeenCalled();
});

it('takes the chip-visible settings left in the dialog, tries them, and leaves a look it already shows alone', async () => {
  const settings = { name: '', request: '', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 4000, height: 3000 }, logos: { policy: 'keep' } };
  const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn() }));
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  authoring({ trialProgress: 0, settings }); rerender();
  authoring({ trialProgress: null, version: { ...version, settings }, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender();
  await waitFor(() => expect(result.current.ready).toBe(true));

  authoring({ updateSettings: vi.fn(next => { authoring({ settings: next }); }), tryOnSamples: vi.fn(async () => undefined) });
  // The dialog also holds its own derived choices (here a different logo policy); only the four the chips show are taken.
  const fromDialog = { ...settings, margin: 0.3, background: '#f2f2f2', shadow: 'add', logos: { policy: 'remove' }, name: 'x', marginSetByPerson: true };
  act(() => { result.current.adoptSettings(fromDialog as never); });
  rerender();
  expect(mocks.authoring.updateSettings).toHaveBeenCalledWith({ ...settings, margin: 0.3, background: '#f2f2f2', shadow: 'add' });
  expect(result.current.chips.adjusted).toBe(true);
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  // The same settings again change nothing.
  act(() => { result.current.adoptSettings(fromDialog as never); });
  expect(mocks.authoring.updateSettings).toHaveBeenCalledTimes(1);
});

it('keeps its own margin when the dialog hands back an automatic one, and takes a margin the person set there once', async () => {
  const settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 4000, height: 3000 } };
  const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn() }));
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  authoring({ trialProgress: 0, settings }); rerender();
  authoring({ trialProgress: null, version: { ...version, settings }, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender();
  await waitFor(() => expect(result.current.ready).toBe(true));
  authoring({ updateSettings: vi.fn(next => { authoring({ settings: next }); }), tryOnSamples: vi.fn(async () => undefined) });

  // The dialog measured its own samples and holds 29%: nothing the person chose, so the card's look and try stay.
  act(() => { result.current.adoptSettings({ ...settings, margin: 0.29, marginSetByPerson: false } as never); });
  rerender();
  expect(mocks.authoring.updateSettings).not.toHaveBeenCalled();
  expect(result.current.chips.adjusted).toBe(false);
  expect(result.current.ready).toBe(true);
  // Without the flag (an older caller) the margin is not taken either.
  act(() => { result.current.adoptSettings({ ...settings, margin: 0.29 } as never); });
  expect(mocks.authoring.updateSettings).not.toHaveBeenCalled();

  // The person moved the margin in the dialog: the card takes it and tries it, once.
  act(() => { result.current.adoptSettings({ ...settings, margin: 0.12, marginSetByPerson: true } as never); });
  rerender();
  expect(mocks.authoring.updateSettings).toHaveBeenCalledTimes(1);
  expect(mocks.authoring.updateSettings).toHaveBeenCalledWith({ ...settings, margin: 0.12 });
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
});

describe('photos the person left alone', () => {
  const many = Array.from({ length: 200 }, (_, i) => `p${i}`);
  const leftAlone = new Set(many.slice(0, 36));
  const saved: ProjectLookSaved = { version: version as never, proof: proof as never, reproof: false, proofMarkScope: null };

  async function pressUse(host: { leftAloneIds?: ReadonlySet<string>; onLookUsed?: (id: string) => void; onStarted?: (id: string) => void }) {
    authoring({ projectPhotoIds: many });
    const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: host.onStarted ?? vi.fn(), ...host }));
    await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
    authoring({ trialProgress: 0 }); rerender();
    authoring({ trialProgress: null, version, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender();
    await waitFor(() => expect(result.current.ready).toBe(true));
    (mocks.authoring.save as ReturnType<typeof vi.fn>).mockImplementation(async () => { mocks.host!.onLookSaved(saved); });
    await act(async () => { await result.current.applyToAll(); });
    authoring({ allAccepted: true, proof: { version, proof } }); rerender();
    return { result, rerender };
  }

  it('runs the look on the other 164 only, and records the look once the run is submitted', async () => {
    const onLookUsed = vi.fn();
    const onStarted = vi.fn(() => expect(onLookUsed).toHaveBeenCalledTimes(1));
    const { result } = await pressUse({ leftAloneIds: leftAlone, onLookUsed, onStarted });
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('job-1'));
    expect(result.current.runCount).toBe(164);
    const runIds = mocks.submission.mock.calls[0]![3] as readonly string[];
    expect(runIds).toEqual(many.slice(36));
    expect(runIds.filter(id => leftAlone.has(id))).toHaveLength(0);
    expect(onLookUsed.mock.calls).toEqual([['look']]);
  });

  it('keeps the counts the button named at the press while the run starts, though the left-alone photos are read again', async () => {
    let leftAloneIds: ReadonlySet<string> = leftAlone;
    authoring({ projectPhotoIds: many });
    (mocks.authoring.acceptSamples as ReturnType<typeof vi.fn>).mockImplementation(async () => undefined);
    const { result, rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn(), leftAloneIds }));
    await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
    authoring({ trialProgress: 0 }); rerender();
    authoring({ trialProgress: null, version, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender();
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => { await result.current.applyToAll(); });
    leftAloneIds = new Set(); rerender();
    expect(result.current.committing).toBe(true);
    expect(result.current.pressed).toEqual({ run: 164, total: 200 });
  });

  it('does not record the look when the run is not submitted', async () => {
    mocks.submit.mockResolvedValue({ status: 'rejected', reason: 'no' });
    const onLookUsed = vi.fn();
    const { result } = await pressUse({ leftAloneIds: leftAlone, onLookUsed });
    await waitFor(() => expect(mocks.submission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.message).not.toBeNull());
    expect(onLookUsed).not.toHaveBeenCalled();
  });

  it('starts no run and saves nothing when every photo is left alone', async () => {
    const onStarted = vi.fn();
    const { result } = await pressUse({ leftAloneIds: new Set(many), onStarted });
    expect(result.current.runCount).toBe(0);
    expect(result.current.message).toBe(ALL_PHOTOS_LEFT_ALONE);
    expect(mocks.authoring.acceptSamples).not.toHaveBeenCalled();
    expect(mocks.authoring.save).not.toHaveBeenCalled();
    expect(mocks.submission).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('proposalRunIds keeps every photo when nothing is left alone', () => {
    expect(proposalRunIds(many)).toBe(many);
    expect(proposalRunIds(many, new Set())).toBe(many);
    expect(proposalRunIds(['a', 'b', 'c'], new Set(['b']))).toEqual(['a', 'c']);
  });
});

it('reports onTrying(true) during brand-mark learning and sample checks, then false once settled', async () => {
  const onTrying = vi.fn();
  authoring({ brandMarksReady: false, brandMarksLearning: true, allChosenChecked: false });
  const { rerender } = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn(), onTrying }));
  await waitFor(() => expect(onTrying).toHaveBeenLastCalledWith(true));

  // Preliminary unblocks brandMarksReady while the full pass finishes and sample checks run.
  authoring({ brandMarksReady: true, brandMarksLearning: true, allChosenChecked: false });
  rerender();
  expect(onTrying).toHaveBeenLastCalledWith(true);

  // Sample checks complete, trial runs and finishes, full brand-mark pass finishes -> idle prep may resume.
  authoring({ brandMarksReady: true, brandMarksLearning: false, allChosenChecked: true, trialProgress: 0 });
  rerender();
  authoring({ trialProgress: null, version, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) });
  rerender();
  await waitFor(() => expect(onTrying).toHaveBeenLastCalledWith(false));
});

it('does not hold idle prep off while the card waits on the person to choose a size group', async () => {
  const onTrying = vi.fn();
  // Mark learning is not started while a size group is being chosen, so the marks are not ready and no check runs.
  authoring({ choosingSizeGroup: true, brandMarksReady: false, brandMarksLearning: false, allChosenChecked: false });
  renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn(), onTrying }));
  await waitFor(() => expect(mocks.saved).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  expect(onTrying).not.toHaveBeenCalledWith(true);
});

it('takes Use This Look away when the model download fails, so a press cannot wait on a save that never comes', async () => {
  const { result, rerender } = renderHook(({ modelReady }) => useCatalogueLookProposal({ project, onStarted: vi.fn(), modelReady }),
    { initialProps: { modelReady: true } });
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  authoring({ trialProgress: 0 }); rerender({ modelReady: true });
  authoring({ trialProgress: null, version, trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) }); rerender({ modelReady: true });
  await waitFor(() => expect(result.current.ready).toBe(true));
  rerender({ modelReady: false });
  expect(result.current.ready).toBe(false);
  expect(result.current.canAdjust).toBe(false);
  await act(async () => { await result.current.applyToAll(); });
  expect(mocks.authoring.acceptSamples).not.toHaveBeenCalled();
});

describe('without the look model', () => {
  const photo = (id: string) => ({ id, title: id, addedAt: 1, source: { kind: 'handle' } });
  const shop = (...names: string[]) => ({ id: 'shop', createdAt: 1, documents: names.map(photo) }) as unknown as LibraryProject;
  const mount = (own: LibraryProject) => renderHook(() => useCatalogueLookProposal({ project: own, onStarted: vi.fn(), modelReady: false }));

  it('tries the look by itself when every photo of the project answers without the model', async () => {
    let answer!: (plain: boolean) => void;
    mocks.plain.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const { result } = mount(shop('a', 'b'));
    await waitFor(() => expect(mocks.plain).toHaveBeenCalledTimes(1));
    expect((mocks.plain.mock.calls[0] as unknown[])[1]).toEqual(['a', 'b']);
    // While the photos are read there is no question and no try: neither is known to be right yet.
    expect(result.current.waitsForModel).toBe(false);
    expect(mocks.host?.view).toBe('idle');
    await act(async () => { answer(true); });
    await waitFor(() => expect(mocks.host?.view).not.toBe('idle'));
    expect(result.current.waitsForModel).toBe(false);
    expect(mocks.host?.fetchObjectModelEarly).toBe(false);
  });

  it.each([['one photo may need it', async () => false], ['the check fails', async () => { throw new Error('worker'); }]])(
    'waits on the page’s question when %s', async (_when, plain) => {
      mocks.plain.mockImplementationOnce(plain);
      const { result } = mount(shop('a', 'b'));
      await waitFor(() => expect(result.current.waitsForModel).toBe(true));
      expect(mocks.host?.view).toBe('idle');
      expect(result.current.ready).toBe(false);
    });

  it('asks at once, reading nothing, in a project too large to check', async () => {
    const { result } = mount(shop(...Array.from({ length: 25 }, (_, at) => `d${at}`)));
    await waitFor(() => expect(result.current.waitsForModel).toBe(true));
    expect(mocks.plain).not.toHaveBeenCalled();
  });
});
