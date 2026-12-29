// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } from '@/lib/platform/deviceMemoryBudget';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';

// The suggested look's button after the question about the model: the answer goes on with the run it held back, with the
// look already saved, and never runs a look the person has changed since. Authoring and the run itself are stood in.

const mocks = vi.hoisted(() => ({
  newLookSettings: { name: '', request: '', margin: 0.08, background: '#ffffff', shadow: 'none' },
  apply: vi.fn(), save: vi.fn(), version: { definition: {} } as object,
  adjusted: true,
  revise: vi.fn(() => true), settings: {} as object, trials: [] as readonly object[],
  step: { kind: 'ready' } as { kind: string },
  samples: [] as readonly string[],
  cancelPendingTrial: vi.fn(),
  setInventory: vi.fn(),
  setSizeChoice: vi.fn(),
  setManualSamples: vi.fn(),
  setMarginEdited: vi.fn(),
  setLogosEdited: vi.fn(),
  setSettings: vi.fn(),
  setVersion: vi.fn(),
  resetProof: vi.fn(),
  pinSamples: vi.fn(),
  tryOnSamples: vi.fn(async (_override?: unknown) => undefined),
  handSettingsEdited: { current: false },
}));
vi.mock('./useProjectLookApply', () => ({
  savedLookRunTarget: (saved: object) => saved,
  useProjectLookApply: () => ({ setRunTarget: vi.fn(), applyLook: mocks.apply, asksForModel: true, dismissModelAsk: vi.fn(),
    applyWithoutModel: vi.fn(), appliesWithoutModel: false }),
}));
vi.mock('./useProjectLookAuthoring', () => ({
  NEW_LOOK_SETTINGS: mocks.newLookSettings,
  readSource: vi.fn(),
  useProjectLookAuthoring: ({ onLookSaved }: { onLookSaved: (saved: object) => void }) => ({
    version: mocks.version, trials: mocks.trials, samples: mocks.samples, previousTrials: [], trialProgress: null, failedSuggestedTrials: [],
    projectPhotoIds: ['a', 'b'], settings: mocks.settings, remaining: [], allAccepted: true, proof: {}, saving: false, trialNeed: { photos: 0 },
    sizeChoice: null,
    handSettingsEdited: mocks.handSettingsEdited,
    cancelPendingTrial: mocks.cancelPendingTrial,
    setInventory: mocks.setInventory,
    setSizeChoice: mocks.setSizeChoice,
    setManualSamples: mocks.setManualSamples,
    setMarginEdited: mocks.setMarginEdited,
    setLogosEdited: mocks.setLogosEdited,
    setSettings: mocks.setSettings,
    setVersion: mocks.setVersion,
    resetProof: mocks.resetProof,
    pinSamples: mocks.pinSamples,
    tryOnSamples: mocks.tryOnSamples,
    acceptSamples: async () => undefined, save: async () => { mocks.save(); onLookSaved({ look: 'saved' }); },
  }),
}));
vi.mock('./catalogueLookProposalSteps', async original => ({
  ...await original<typeof import('./catalogueLookProposalSteps')>(), nextProposalStep: () => mocks.step,
}));
vi.mock('./useCatalogueLookChips', () => ({ useCatalogueLookChips: () => ({ busy: false, adjusted: mocks.adjusted, fresh: true, view: { size: 'square-2000', sizes: ['photos', 'square-2000', 'square-1600'] }, revise: mocks.revise }) }));
vi.mock('@/ui/projects/away/usePlainPhotoCheck', () => ({ usePlainPhotoCheck: () => 'plain' }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async original => ({
  ...await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: async () => ({ methods: [] }), consumeProjectMethodRunStart: vi.fn(),
}));

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as unknown as LibraryProject;
afterEach(() => {
  vi.clearAllMocks();
  mocks.version = { definition: {} };
  mocks.adjusted = true;
  mocks.step = { kind: 'ready' };
  mocks.samples = [];
  mocks.settings = {};
  mocks.trials = [];
  mocks.handSettingsEdited.current = false;
});

async function askedAfterUse() {
  const onStarted = vi.fn();
  mocks.apply.mockResolvedValueOnce(null).mockResolvedValue({ state: 'submitted', jobId: 'job' });
  const hook = renderHook(({ suspended }) => useCatalogueLookProposal({ project, onStarted, suspended }), { initialProps: { suspended: false } });
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  await act(async () => { await hook.result.current.applyToAll(); });
  expect(mocks.apply).toHaveBeenCalledTimes(1);
  expect(onStarted).not.toHaveBeenCalled();
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  return { hook, onStarted };
}

it.each([['Not Now', true], ['a finished download', false]])('%s starts the run that was asked for, and saves nothing again', async (_answer, without) => {
  const { hook, onStarted } = await askedAfterUse();
  await act(async () => { hook.result.current.goOnAfterModelAsk(without); });
  expect(mocks.apply).toHaveBeenCalledTimes(2);
  expect(mocks.apply.mock.calls[1]!.slice(0, 2)).toEqual([{ look: 'saved' }, ['a', 'b']]);
  expect(onStarted).toHaveBeenCalledExactlyOnceWith('job');
  expect(mocks.save).toHaveBeenCalledTimes(1);
});

it('starts nothing when the look on the card was changed while the question stood', async () => {
  const { hook, onStarted } = await askedAfterUse();
  mocks.version = { definition: {} };
  hook.rerender({ suspended: false });
  await act(async () => { hook.result.current.goOnAfterModelAsk(false); });
  expect(mocks.apply).toHaveBeenCalledTimes(1);
  expect(onStarted).not.toHaveBeenCalled();
});

it('starts nothing while the Looks dialog covers the card, and the button works again after it', async () => {
  const { hook, onStarted } = await askedAfterUse();
  hook.rerender({ suspended: true });
  await act(async () => { hook.result.current.goOnAfterModelAsk(false); });
  expect(mocks.apply).toHaveBeenCalledTimes(1);
  expect(onStarted).not.toHaveBeenCalled();
  hook.rerender({ suspended: false });
  expect(hook.result.current.ready).toBe(true);
});

describe('live reset when photos are edited or undone on the grid', () => {
  const makeDoc = (id: string, edited = false): LibraryDocumentRef => ({
    id, title: id, width: 100, height: 100, layerCount: edited ? 3 : 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: edited ? `e-${id}` : `t-${id}` },
    ...(edited ? { versions: [{ id: 'v1', tileDocumentId: `t-${id}`, savedAt: 2, estimatedBytes: 1, revisionAtSave: 1, title: id, width: 100, height: 100, layerCount: 1 }] } : {}),
  });
  const makeProject = (editedCount: number) => ({
    id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1,
    documents: Array.from({ length: 12 }, (_, i) => makeDoc(`p${i}`, i < editedCount)),
  }) as unknown as LibraryProject;

  async function mountTried(editedCount = 0, samples: readonly string[] = ['p0', 'p1', 'p2']) {
    mocks.adjusted = false;
    mocks.samples = samples;
    mocks.step = { kind: 'try' };
    const onAvailability = vi.fn();
    const hook = renderHook(({ proj }) => useCatalogueLookProposal({ project: proj, onStarted: vi.fn(), onAvailability }),
      { initialProps: { proj: makeProject(editedCount) } });
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    mocks.step = { kind: 'ready' };
    mocks.handSettingsEdited.current = true;
    vi.clearAllMocks();
    return { hook, onAvailability };
  }

  it('resets authoring settings, sizing state, and samples after 5/12 edits, 10/12 edits, and Undo All', async () => {
    const { hook } = await mountTried(0, ['p0', 'p1', 'p2']);

    // 5 of 12 edited (including shown samples p0, p1, p2): full reset so sizing-fix and sizeChoice do not leak.
    hook.rerender({ proj: makeProject(5) });
    await waitFor(() => expect(mocks.cancelPendingTrial).toHaveBeenCalledTimes(1));
    expect(mocks.setInventory).toHaveBeenCalledWith(null);
    expect(mocks.setSizeChoice).toHaveBeenCalledWith(null);
    expect(mocks.setManualSamples).toHaveBeenCalledWith(null);
    expect(mocks.handSettingsEdited.current).toBe(false);
    expect(mocks.setMarginEdited).toHaveBeenCalledWith(false);
    expect(mocks.setLogosEdited).toHaveBeenCalledWith(false);
    expect(mocks.setSettings).toHaveBeenCalledWith(mocks.newLookSettings);
    expect(mocks.setVersion).toHaveBeenCalledWith(null);
    expect(mocks.resetProof).toHaveBeenCalledTimes(1);

    // Re-enter tried state with untouched samples [p5, p6, p7], then edit 10 of 12 (leaving only 2 untouched).
    mocks.samples = ['p5', 'p6', 'p7'];
    mocks.step = { kind: 'try' };
    hook.rerender({ proj: makeProject(5) });
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    mocks.step = { kind: 'ready' };
    vi.clearAllMocks();

    hook.rerender({ proj: makeProject(10) });
    await waitFor(() => expect(mocks.cancelPendingTrial).toHaveBeenCalledTimes(1));
    expect(mocks.resetProof).toHaveBeenCalledTimes(1);

    // Re-enter tried state at 10/12 edited, then Undo All (0 edited): resets so pre-edit samples return.
    mocks.samples = ['p10', 'p11', 'p0'];
    mocks.step = { kind: 'try' };
    hook.rerender({ proj: makeProject(10) });
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    mocks.step = { kind: 'ready' };
    vi.clearAllMocks();

    hook.rerender({ proj: makeProject(0) });
    await waitFor(() => expect(mocks.cancelPendingTrial).toHaveBeenCalledTimes(1));
    expect(mocks.resetProof).toHaveBeenCalledTimes(1);
  });

  it('aborts an in-flight trial and reports onAvailability(false) when all real photos become edited', async () => {
    const { hook, onAvailability } = await mountTried(0, ['p0', 'p1', 'p2']);
    hook.rerender({ proj: makeProject(12) });
    await waitFor(() => expect(onAvailability).toHaveBeenCalledWith(false));
    expect(mocks.cancelPendingTrial).toHaveBeenCalledTimes(1);
    expect(hook.result.current.availability).toBe('unavailable');
  });

  it('keeps an adjusted look untouched when photos are edited on the grid', async () => {
    const { hook } = await mountTried(0, ['p0', 'p1', 'p2']);
    mocks.adjusted = true;
    hook.rerender({ proj: makeProject(5) });
    await Promise.resolve();
    expect(mocks.cancelPendingTrial).not.toHaveBeenCalled();
    expect(mocks.resetProof).not.toHaveBeenCalled();
  });
});

it('a size too large for the products offers Fill More and a smaller size, not only a look with no result', async () => {
  mocks.samples = ['a'];
  mocks.step = { kind: 'stuck' };
  mocks.settings = { margin: 0.17, size: { width: 2000, height: 2000 } };
  // 900 px tall in a photo 1024 px tall: 2000 px square needs it 1.47 times larger, 1600 px square 1.17 times.
  mocks.trials = [{ refId: 'a', enlargementFraming: { bounds: { x: 400, y: 60, width: 600, height: 900 }, sourceSize: { width: 1536, height: 1024 }, clipped: undefined } }];
  const hook = renderHook(() => useCatalogueLookProposal({ project, onStarted: vi.fn() }));
  await waitFor(() => expect(hook.result.current.marginWhy?.fillMore).toBeTruthy());
  act(() => hook.result.current.marginWhy!.fillMore!());
  expect(mocks.revise).toHaveBeenLastCalledWith({ margin: 0.17, size: { width: 2000, height: 2000 }, maxEnlargement: 1.5 }, false);
  act(() => hook.result.current.marginWhy!.smallerSize!.choose());
  expect(mocks.revise).toHaveBeenLastCalledWith({ margin: 0.17, size: { width: 1600, height: 1600 } }, false);
});

describe('keepable suggested size and oversized typed sizes', () => {
  const photoDoc = (id: string, width: number, height: number): LibraryDocumentRef => ({
    id, title: `${id}.jpg`, width, height, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `t-${id}` },
  });

  afterEach(() => {
    installPlatformHost(webPlatformHost);
    resetDeviceMemoryForTests();
  });

  it('caps a 24-photo 12–24 MP set before trying on web, names the largest keepable size, and leaves >= 16 GB Mac uncapped', async () => {
    const docs24 = [
      ...Array.from({ length: 19 }, (_, i) => photoDoc(`m12-${i}`, 4000, 3000)),
      ...Array.from({ length: 5 }, (_, i) => photoDoc(`m24-${i}`, 4919, 4919)),
    ];
    const project24 = { id: 'p24', name: 'Set24', createdAt: 1, updatedAt: 1, documents: docs24 } as unknown as LibraryProject;
    mocks.adjusted = false;
    mocks.step = { kind: 'try' };
    mocks.settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 4919, height: 4919 } };

    const webHook = renderHook(() => useCatalogueLookProposal({ project: project24, onStarted: vi.fn() }));
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    const suggested = (mocks.tryOnSamples.mock.calls[0]?.[0] as { size?: { width: number; height: number } } | undefined)?.size;
    expect(suggested).toBeDefined();
    expect(suggested!.width).toBe(suggested!.height);
    expect(suggested!.width).toBeLessThan(4919);
    // Once authoring adopts the capped size, the proposal names it verbatim and is ready.
    mocks.settings = { ...mocks.settings, size: suggested };
    mocks.step = { kind: 'ready' };
    webHook.rerender();
    expect(webHook.result.current.ready).toBe(true);
    expect(webHook.result.current.message).toContain(`${suggested!.width} px, the largest this device can keep`);

    // On a 32 GB desktop host (cx/mb-u5-bigproject), the exact same 24-photo set is NOT capped.
    vi.clearAllMocks();
    resetDeviceMemoryForTests();
    installPlatformHost({
      ...webPlatformHost,
      memory: { limits: async () => ({ ok: true, value: { heapLimitBytes: 4 * 1024 ** 3, deviceMemoryBytes: 32 * 1024 ** 3 } }) },
    });
    await primeDeviceMemoryFromHost();
    mocks.step = { kind: 'try' };
    mocks.settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 4919, height: 4919 } };
    const macHook = renderHook(() => useCatalogueLookProposal({ project: project24, onStarted: vi.fn() }));
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    expect(mocks.tryOnSamples).toHaveBeenCalledWith();
    mocks.step = { kind: 'ready' };
    macHook.rerender();
    expect(macHook.result.current.ready).toBe(true);
    expect(macHook.result.current.message).toBeNull();
  });

  it('caps a set containing a 50 MP photo on web, leaves small photos untouched, and refuses oversized typed sizes with the working size beside it', async () => {
    // 1. Single 50 MP photo in a set on web: capped and explained.
    const project50 = {
      id: 'p50', name: 'Fifty', createdAt: 1, updatedAt: 1,
      documents: [photoDoc('big', 8192, 6144), photoDoc('s1', 2000, 2000), photoDoc('s2', 2000, 2000)],
    } as unknown as LibraryProject;
    mocks.adjusted = false;
    mocks.step = { kind: 'try' };
    mocks.settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 8192, height: 6144 } };
    renderHook(() => useCatalogueLookProposal({ project: project50, onStarted: vi.fn() }));
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    const capped50 = (mocks.tryOnSamples.mock.calls[0]?.[0] as { size?: { width: number; height: number } } | undefined)?.size;
    expect(capped50).toBeDefined();
    expect(capped50!.width).toBeLessThan(8192);
    expect(capped50!.height).toBeLessThan(6144);

    // 2. Small photos: nothing changes on web.
    vi.clearAllMocks();
    const smallProject = {
      id: 'psmall', name: 'Small', createdAt: 1, updatedAt: 1,
      documents: [photoDoc('a', 1600, 1600), photoDoc('b', 1600, 1600), photoDoc('c', 1600, 1600)],
    } as unknown as LibraryProject;
    mocks.step = { kind: 'try' };
    mocks.settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 1600, height: 1600 } };
    const smallHook = renderHook(() => useCatalogueLookProposal({ project: smallProject, onStarted: vi.fn() }));
    await waitFor(() => expect(mocks.tryOnSamples).toHaveBeenCalledTimes(1));
    expect(mocks.tryOnSamples).toHaveBeenCalledWith();
    mocks.step = { kind: 'ready' };
    smallHook.rerender();
    expect(smallHook.result.current.message).toBeNull();

    // 3. A person who types a size that is too large gets an immediate refusal with the working size beside it,
    // and an unkeepable active look is never counted as ready.
    vi.clearAllMocks();
    const project24 = {
      id: 'ptyped', name: 'Typed', createdAt: 1, updatedAt: 1,
      documents: [photoDoc('big1', 4919, 4919), photoDoc('big2', 4919, 4919), photoDoc('big3', 4919, 4919)],
    } as unknown as LibraryProject;
    mocks.samples = ['big1', 'big2', 'big3'];
    mocks.adjusted = true;
    mocks.step = { kind: 'ready' };
    mocks.settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 2000, height: 2000 } };
    const typedHook = renderHook(() => useCatalogueLookProposal({ project: project24, onStarted: vi.fn() }));
    await waitFor(() => expect(typedHook.result.current.ready).toBe(true));

    const typed5000 = { current: null as ReturnType<typeof typedHook.result.current.reviseByWords> };
    act(() => { typed5000.current = typedHook.result.current.reviseByWords('5000 x 5000'); });
    expect(typed5000.current).toMatchObject({ kind: 'refusal' });
    if (typed5000.current?.kind === 'refusal') {
      expect(typed5000.current.reply).toContain('5000 px');
      expect(typed5000.current.reply).toContain('largest this device can keep');
      expect(typed5000.current.suggestions[0]).toMatch(/^\d+ px square$/);
    }
    expect(mocks.revise).not.toHaveBeenCalled();

    // Even a size past handBuiltSizeIssue (10000 x 10000) reports the working size beside it.
    const typed10000 = { current: null as ReturnType<typeof typedHook.result.current.reviseByWords> };
    act(() => { typed10000.current = typedHook.result.current.reviseByWords('10000 x 10000'); });
    expect(typed10000.current).toMatchObject({ kind: 'refusal' });
    if (typed10000.current?.kind === 'refusal') {
      expect(typed10000.current.reply).toContain('10000 px');
      expect(typed10000.current.reply).toContain('largest this device can keep');
    }

    // Whoever chose an unkeepable size: never ready, and says so at once with the working size.
    mocks.settings = { name: '', request: '', margin: 0.075, background: '#ffffff', shadow: 'keep', size: { width: 4919, height: 4919 } };
    typedHook.rerender();
    expect(typedHook.result.current.ready).toBe(false);
    expect(typedHook.result.current.message).toContain('4919 px is too large to keep on this device.');
    expect(typedHook.result.current.message).toContain('largest this device can keep');
  });
});
