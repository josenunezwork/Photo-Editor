// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { CatalogueLookProposalHost } from './catalogue-flow/useCatalogueLookProposal';
import type { ProjectLookAuthoringHost } from './catalogue-flow/useProjectLookAuthoring';
import { installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

// Background photo prep pauses while the suggested look tries its samples on this device, so the two do not compete
// for the same cores; it resumes once the try settles, fails, or the suggestion goes away.
const mocks = vi.hoisted(() => ({
  prep: { setBlocked: vi.fn(), stop: vi.fn() },
  startPrep: vi.fn(),
  panelHost: null as CatalogueLookProposalHost | null,
  authoring: {} as Record<string, unknown>,
  authoringHost: null as ProjectLookAuthoringHost | null,
}));

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/platform/fsAccess', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));
vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));
vi.mock('@/lib/library/projectPhotoPrepScheduler', () => ({ startProjectIdlePrep: mocks.startPrep }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: vi.fn(async () => ({ methods: [] })),
}));
// The page's panel runs on a stand-in hook that reports itself available and hands its host to the test; the real hook
// is exercised below on a faked authoring hook.
vi.mock('./catalogue-flow/useCatalogueLookProposal', async importOriginal => {
  const actual = await importOriginal<typeof import('./catalogue-flow/useCatalogueLookProposal')>();
  return {
    ...actual,
    useCatalogueLookProposal: (host: CatalogueLookProposalHost) => {
      mocks.panelHost = host;
      useEffect(() => { mocks.panelHost?.onAvailability?.(true); }, []);
      return {
        availability: 'available', ready: false, committing: false, starting: null, note: null, message: null, runCount: 1,
        step: { kind: 'wait' }, canAdjust: false, adjust: vi.fn(), undoChange: vi.fn(), reviseByWords: vi.fn(), applyToAll: vi.fn(),
        handoff: {}, adoptSettings: vi.fn(), marginWhy: null,
        chips: { view: { sizes: [], size: 'photos', background: 'white', shadow: false, room: 0 }, adjusted: false, busy: false, fresh: true, canUndo: false, lastShown: new Map() },
        authoring: { samples: [], trials: [], previousTrials: [], trialProgress: null, version: null, settings: {}, documentById: new Map(), sizeChoice: null },
      };
    },
  };
});
vi.mock('./catalogue-flow/useProjectLookAuthoring', async importOriginal => ({
  ...await importOriginal<typeof import('./catalogue-flow/useProjectLookAuthoring')>(),
  useProjectLookAuthoring: (host: ProjectLookAuthoringHost) => { mocks.authoringHost = host; return mocks.authoring; },
}));
vi.mock('@/lib/automation/generalImage/methodSampleSelection', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/methodSampleSelection')>(),
  methodSampleSelectionView: () => ({ canTry: true }),
}));

installProjectDetailHarness();

beforeAll(() => {
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  mocks.panelHost = null;
  mocks.prep.setBlocked.mockClear();
  mocks.prep.stop.mockClear();
  mocks.startPrep.mockReset();
  mocks.startPrep.mockImplementation(() => mocks.prep);
});

/** Long enough for the page's 500 ms quiet wait and the scheduler's dynamic import. */
const QUIET = { timeout: 3000 };
/** The page suggests a look only on a project with three photos or more. */
const threePhotos = () => project('project-1', ['ref-1', 'ref-2', 'ref-3'].map(id => ({ ...versionedDocument(), id, title: id })));
const pause = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

describe('Project page: idle photo prep and the suggested look', () => {
  it('with no try running, prep starts and is never blocked (as before)', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(mocks.panelHost).not.toBeNull());
    await waitFor(() => expect(mocks.startPrep).toHaveBeenCalledTimes(1), QUIET);
    expect(mocks.prep.setBlocked.mock.calls.every(([blocked]) => blocked === false)).toBe(true);
  });

  it('a try that begins before prep starts keeps prep from starting until it settles', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(mocks.panelHost).not.toBeNull());
    act(() => { mocks.panelHost!.onTrying?.(true); });
    await pause(1200);
    expect(mocks.startPrep).not.toHaveBeenCalled();
    act(() => { mocks.panelHost!.onTrying?.(false); });
    await waitFor(() => expect(mocks.startPrep).toHaveBeenCalledTimes(1), QUIET);
  });

  it('a try that begins after prep started blocks it, and settling unblocks it', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(mocks.panelHost).not.toBeNull());
    await waitFor(() => expect(mocks.startPrep).toHaveBeenCalledTimes(1), QUIET);
    mocks.prep.setBlocked.mockClear();
    act(() => { mocks.panelHost!.onTrying?.(true); });
    expect(mocks.prep.setBlocked).toHaveBeenLastCalledWith(true);
    act(() => { mocks.panelHost!.onTrying?.(false); });
    expect(mocks.prep.setBlocked).toHaveBeenLastCalledWith(false);
    expect(mocks.startPrep).toHaveBeenCalledTimes(1);
  });
});

describe('useCatalogueLookProposal: reports when it is trying samples', () => {
  const shop = { id: 'shop', documents: [] } as unknown as LibraryProject;
  beforeEach(() => {
    mocks.authoring = {
      projectPhotoIds: ['a', 'b', 'c'], version: null, trials: [], samples: ['a', 'b', 'c'], previousTrials: [], trialProgress: null,
      failedSuggestedTrials: [], substituteId: undefined, checkedSubstitute: undefined, sizingFix: undefined, assessedOptions: [{}],
      choosingSizeGroup: false, allChosenChecked: true, brandMarksReady: true, tooFewPassed: false, allAccepted: false, proof: null,
      saving: false, remaining: [], sizeChoice: null, settings: { name: '', request: '', margin: 0.1, background: '#ffffff', shadow: 'keep' },
      documentById: new Map(), sampleTitle: (id: string) => id, engineSpend: null, photoDefaults: { size: { width: 4000, height: 3000 } },
      sampleTrial: { current: null }, usePhotoSize: vi.fn(), updateSettings: vi.fn(),
      chooseOneSizeForAll: vi.fn(), pinSamples: vi.fn(), tryOnSamples: vi.fn(async () => undefined), retryWithSizingFix: vi.fn(),
      tryVersion: vi.fn(async () => undefined), trySubstitute: vi.fn(), acceptSamples: vi.fn(async () => undefined), save: vi.fn(async () => undefined),
    };
  });
  const realHook = async () => (await vi.importActual<typeof import('./catalogue-flow/useCatalogueLookProposal')>('./catalogue-flow/useCatalogueLookProposal')).useCatalogueLookProposal;

  it('true while the samples are tried, false once the try settles, and false again on unmount', async () => {
    const useProposal = await realHook();
    const onTrying = vi.fn();
    const { rerender, unmount } = renderHook(() => useProposal({ project: shop, onStarted: vi.fn(), onTrying }));
    await waitFor(() => expect(mocks.authoring.tryOnSamples).toHaveBeenCalledTimes(1));
    expect(onTrying).toHaveBeenLastCalledWith(true);
    Object.assign(mocks.authoring, { trialProgress: 0 }); rerender();
    expect(onTrying).toHaveBeenLastCalledWith(true);
    Object.assign(mocks.authoring, { trialProgress: null }); rerender();
    await waitFor(() => expect(onTrying).toHaveBeenLastCalledWith(false));
    unmount();
    expect(onTrying).toHaveBeenLastCalledWith(false);
  });

  it('a try that fails to begin reports false with its message', async () => {
    const useProposal = await realHook();
    const onTrying = vi.fn();
    renderHook(() => useProposal({ project: shop, onStarted: vi.fn(), onTrying }));
    await waitFor(() => expect(onTrying).toHaveBeenLastCalledWith(true));
    act(() => { mocks.authoringHost!.setMessage('The look could not be tried.'); });
    await waitFor(() => expect(onTrying).toHaveBeenLastCalledWith(false));
  });

  it('dismissed (unmounted) mid-try, it reports false', async () => {
    const useProposal = await realHook();
    const onTrying = vi.fn();
    const { rerender, unmount } = renderHook(() => useProposal({ project: shop, onStarted: vi.fn(), onTrying }));
    await waitFor(() => expect(onTrying).toHaveBeenLastCalledWith(true));
    Object.assign(mocks.authoring, { trialProgress: 1 }); rerender();
    unmount();
    expect(onTrying).toHaveBeenLastCalledWith(false);
  });
});
