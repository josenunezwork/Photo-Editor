// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectLookAuthoringHost } from './useProjectLookAuthoring';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CatalogueLookProposal } from './CatalogueLookProposal';
import { FILL_MORE_ENLARGEMENT } from './useCatalogueLookProposal';

// The panel with its real proposal hook over the faked authoring hook (the proposal tests' own fakes): after the
// automatic sizing fix widens the margin, the look line says why and offers two ways back to a fuller frame.
const mocks = vi.hoisted(() => ({ authoring: {} as Record<string, unknown>, host: null as ProjectLookAuthoringHost | null, saved: vi.fn() }));
vi.mock('./useProjectLookAuthoring', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectLookAuthoring')>(),
  useProjectLookAuthoring: (host: ProjectLookAuthoringHost) => { mocks.host = host; return mocks.authoring; },
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: mocks.saved,
}));
vi.mock('@/lib/automation/generalImage/methodSampleSelection', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/methodSampleSelection')>(),
  methodSampleSelectionView: () => ({ canTry: true }),
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodHandBuilt', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt')>(),
  handBuiltSettingsOf: (v: { settings?: unknown }) => v.settings ?? null,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

const project = { id: 'shop', documents: [] } as unknown as LibraryProject;
const passed = (refId: string) => ({ refId, trial: { result: { status: 'checks-passed' } } });
/** A centred product of `edge` px in a square photo of `photo` px. */
const framing = (photo: number, edge: number) => ({ sourceSize: { width: photo, height: photo },
  bounds: { x: (photo - edge) / 2, y: (photo - edge) / 2, width: edge, height: edge } });
const refused = (refId: string, photo: number, edge: number) => ({ refId, enlargementFraming: framing(photo, edge),
  trial: { result: { status: 'needs-check' } }, reason: 'The product would have to be enlarged.' });
const look = (photo: number, margin: number, extra: Record<string, unknown> = {}) =>
  ({ name: '', request: '', margin, background: '#ffffff', shadow: 'keep', size: { width: photo, height: photo }, ...extra });
const version = (settings: unknown) => ({ methodId: 'look', provenance: { model: 'on-device' }, definition: { name: 'White' }, settings });
const set = (change: Record<string, unknown>) => { Object.assign(mocks.authoring, change); };

beforeEach(() => {
  mocks.saved.mockResolvedValue({ methods: [] });
  mocks.authoring = {
    projectPhotoIds: ['a', 'b', 'c', 'd'], version: null, trials: [], samples: ['a', 'b', 'c'], previousTrials: [], trialProgress: null,
    failedSuggestedTrials: [], substituteId: undefined, checkedSubstitute: undefined, sizingFix: undefined, assessedOptions: [{}],
    choosingSizeGroup: false, allChosenChecked: true, brandMarksReady: true, tooFewPassed: false, allAccepted: false, proof: null,
    saving: false, remaining: [], sizeChoice: null, settings: look(1000, 0.075), documentById: new Map(), sampleTitle: (id: string) => id,
    engineSpend: null, photoDefaults: { size: { width: 1000, height: 1000 } }, sampleTrial: { current: null },
    usePhotoSize: vi.fn(), updateSettings: vi.fn(next => { set({ settings: next }); }),
    chooseOneSizeForAll: vi.fn(), pinSamples: vi.fn(), tryOnSamples: vi.fn(async () => { mocks.host!.setView('proof'); }),
    retryWithSizingFix: vi.fn(), tryVersion: vi.fn(async () => undefined), trySubstitute: vi.fn(),
    acceptSamples: vi.fn(async () => undefined), save: vi.fn(async () => undefined),
  };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const panel = () => render(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
const why = () => document.querySelector('[data-catalogue-look-proposal-margin-why]');

/** The first try refuses every sample for enlargement at 7.5%; the automatic fix widens to `to`, and that try passes. */
async function widen(view: ReturnType<typeof panel>, photo: number, edge: number, to: number) {
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  const first = look(photo, 0.075);
  set({ settings: first, photoDefaults: { size: { width: photo, height: photo } } });
  set({ trialProgress: 0 }); view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  const failed = ['a', 'b', 'c'].map(id => refused(id, photo, edge));
  set({ trialProgress: null, version: version(first), trials: failed, failedSuggestedTrials: failed, sizingFix: { margin: to } });
  view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  await waitFor(() => expect(mocks.authoring.retryWithSizingFix).toHaveBeenCalledTimes(1));
  // While the wider margin is being tried, only the step says what is happening.
  expect(why()).toBeNull();
  const widened = look(photo, to);
  set({ trialProgress: 0, settings: widened }); view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  set({ trialProgress: null, version: version(widened), trials: ['a', 'b', 'c'].map(passed), failedSuggestedTrials: [], sizingFix: undefined,
    remaining: ['a', 'b', 'c'].map(passed) });
  view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  await waitFor(() => expect(document.querySelector('[data-catalogue-look-proposal]')!.getAttribute('data-catalogue-look-proposal')).toBe('ready'));
}

it('says why the margin widened once the trial ends, and Fill More tries the original margin once with more enlargement allowed', async () => {
  const view = panel();
  // A 600 px product in a 1000 px photo needs 1.42x at 7.5%: refused at the look's 1.25x, fine at Fill More's 1.5x.
  await widen(view, 1000, 600, 0.29);
  expect(why()!.textContent).toContain(COPY.marginWidened(29));
  expect(why()!.textContent).toContain('29%');
  expect(why()!.textContent).toContain('nothing is enlarged');
  const fill = document.querySelector<HTMLButtonElement>('[data-catalogue-look-proposal-fill-more]')!;
  expect(fill.textContent).toBe(COPY.fillMore);
  // 1000 x 1000 photos: every size chip (1600, 2000) is larger, so no Smaller Size.
  expect(document.querySelector('[data-catalogue-look-proposal-smaller-size]')).toBeNull();
  // Nothing changed on its own.
  expect(mocks.authoring.updateSettings).not.toHaveBeenCalled();

  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    (mocks.authoring.tryOnSamples as ReturnType<typeof vi.fn>).mockClear();
    act(() => { fireEvent.click(fill); });
    expect(mocks.authoring.updateSettings).toHaveBeenCalledTimes(1);
    expect(mocks.authoring.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ margin: 0.075, maxEnlargement: FILL_MORE_ENLARGEMENT }));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  } finally { vi.useRealTimers(); }
  // Rule 12: one try of the samples, and the automatic fix is not run again over the person's choice.
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  expect(mocks.authoring.retryWithSizingFix).toHaveBeenCalledTimes(1);
  // The margin is no longer the widened one, so the reason goes.
  expect(why()).toBeNull();
});

it('Fill More uses the smallest margin that fits the larger enlargement when the original does not', async () => {
  const view = panel();
  // 420 px needs 2.02x at 7.5%; within 1.5x it fits from 18.5%.
  await widen(view, 1000, 420, 0.29);
  act(() => { fireEvent.click(document.querySelector<HTMLButtonElement>('[data-catalogue-look-proposal-fill-more]')!); });
  const margin = ((mocks.authoring.updateSettings as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { margin: number }).margin;
  expect(margin).toBeGreaterThan(0.075);
  expect(margin).toBeLessThan(0.29);
  expect(margin).toBeCloseTo(0.185, 3);
});

it('Smaller Size names the size chip on which no product is enlarged at the original margin, and picks it', async () => {
  const view = panel();
  // 3000 px photos with a 1500 px product: 1.7x at 7.5% on 3000, 0.91x on 1600 (2000 would still enlarge).
  await widen(view, 3000, 1500, 0.25);
  const smaller = document.querySelector<HTMLButtonElement>('[data-catalogue-look-proposal-smaller-size]')!;
  expect(smaller.textContent).toBe(COPY.smallerSize(COPY.squareChip(1600)));
  act(() => { fireEvent.click(smaller); });
  expect(mocks.authoring.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ size: { width: 1600, height: 1600 }, margin: 0.075 }));
});

it('a look the person already changed keeps the reason and offers no change', async () => {
  const view = panel();
  await widen(view, 1000, 600, 0.29);
  // Background change through the chips: the margin is still the widened one.
  act(() => { fireEvent.click(document.querySelector<HTMLElement>('[data-catalogue-look-adjust]')!); });
  act(() => { fireEvent.click(document.querySelector<HTMLElement>('[data-catalogue-look-chip-group="background"] [data-state="off"]')!); });
  const grey = { ...look(1000, 0.29), background: '#f2f2f2' };
  set({ version: version(grey) });
  view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  await waitFor(() => expect(why()?.textContent).toContain(COPY.marginWidened(29)));
  expect(document.querySelector('[data-catalogue-look-proposal-fill-more]')).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-smaller-size]')).toBeNull();
});

it('with no sizing fix there is no reason line and no actions', async () => {
  const view = panel();
  await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
  set({ trialProgress: 0 }); view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  set({ trialProgress: null, version: version(look(1000, 0.075)), trials: ['a', 'b', 'c'].map(passed), remaining: ['a', 'b', 'c'].map(passed) });
  view.rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  await waitFor(() => expect(document.querySelector('[data-catalogue-look-proposal]')!.getAttribute('data-catalogue-look-proposal')).toBe('ready'));
  expect(why()).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-fill-more]')).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-smaller-size]')).toBeNull();
  // The status line under the look holds only the visible status paragraph and its sr-only live region (no margin-why line).
  const status = document.querySelector('[role="status"]')!;
  expect(status.className).toContain('sr-only');
  const line = status.parentElement!;
  expect([...line.children].map(child => child.tagName)).toEqual(['P', 'SPAN']);
});
