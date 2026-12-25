// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';

// The suggested look's button after the question about the model: the answer goes on with the run it held back, with the
// look already saved, and never runs a look the person has changed since. Authoring and the run itself are stood in.

const mocks = vi.hoisted(() => ({ apply: vi.fn(), save: vi.fn(), version: { definition: {} } as object }));
vi.mock('./useProjectLookApply', () => ({
  savedLookRunTarget: (saved: object) => saved,
  useProjectLookApply: () => ({ setRunTarget: vi.fn(), applyLook: mocks.apply, asksForModel: true, dismissModelAsk: vi.fn(),
    applyWithoutModel: vi.fn(), appliesWithoutModel: false }),
}));
vi.mock('./useProjectLookAuthoring', () => ({
  NEW_LOOK_SETTINGS: {},
  readSource: vi.fn(),
  useProjectLookAuthoring: ({ onLookSaved }: { onLookSaved: (saved: object) => void }) => ({
    version: mocks.version, trials: [], samples: [], previousTrials: [], trialProgress: null, failedSuggestedTrials: [],
    projectPhotoIds: ['a', 'b'], settings: {}, remaining: [], allAccepted: true, proof: {}, saving: false, trialNeed: { photos: 0 },
    acceptSamples: async () => undefined, save: async () => { mocks.save(); onLookSaved({ look: 'saved' }); },
  }),
}));
vi.mock('./catalogueLookProposalSteps', async original => ({
  ...await original<typeof import('./catalogueLookProposalSteps')>(), nextProposalStep: () => ({ kind: 'ready' }),
}));
vi.mock('./useCatalogueLookChips', () => ({ useCatalogueLookChips: () => ({ busy: false, adjusted: true, fresh: true, view: {} }) }));
vi.mock('@/ui/projects/away/usePlainPhotoCheck', () => ({ usePlainPhotoCheck: () => 'plain' }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async original => ({
  ...await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: async () => ({ methods: [] }), consumeProjectMethodRunStart: vi.fn(),
}));

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as unknown as LibraryProject;
afterEach(() => { vi.clearAllMocks(); mocks.version = { definition: {} }; });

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
