// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodKeepOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { ProjectMethodReviewRasters, type ProjectMethodInspection } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { PROJECT_STATUS_BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { catalogueKeepAllProgress, endCatalogueKeepAll, stopCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT_COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn());
const joined = vi.hoisted(() => vi.fn(async (_project: unknown, _jobId: string, ordinals: readonly number[]) => ordinals));
const readJoin = vi.hoisted(() => vi.fn(async (): Promise<unknown> => { throw new Error('no record'); }));
const ports = vi.hoisted(() => {
  const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() };
  return {
    ...single,
    estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) =>
      new Map(await Promise.all(entries.map(async entry =>
        [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))),
  };
});

vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    listItems: async () => ({ items: items.value, corruptCount: 0 }),
    readMethodCandidate: async () => {
      const pixels = { width: 4, height: 4, rgba: new Uint8Array(64) };
      return {
        payloadDigest: 'd',
        receipt: {},
        candidate: { source: pixels, preview: pixels, width: 4, height: 4, transform: { scale: 1, translateX: 0, translateY: 0 } },
      };
    },
    readProjectMethodMarkSetJson: async () => null,
  },
}));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: keep,
  undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ports,
  withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports),
  projectMethodRekeepCardState: ports.rekeepCardState,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: {
    get: () => ({ phase: 'absent' }),
    subscribe: () => () => undefined,
  },
}));
vi.mock('@/lib/automation/project/keepJoin/keepJoin', () => ({
  keepJoinOrdinals: joined,
  readKeepJoin: readJoin,
}));

const { ProjectMethodReview } = await import('./ProjectMethodReview');

type State = 'ready' | 'kept' | 'undone';
const id = (ordinal: number) => `p${ordinal}`;
const title = (ordinal: number) => `Photo ${ordinal}`;
const HOLD_KEY = 'gimpshop.projectMethodReview.holds.v1:p:1';

const row = (ordinal: number, state: State) => ({
  jobId: 'job',
  ordinal,
  attachmentId: `m:${ordinal}`,
  documentRefId: id(ordinal),
  startedAt: 1,
  endedAt: 2,
  exportCount: 0,
  status: 'succeeded',
  skipReason: null,
  methodResult: {},
  ...(state === 'ready' ? {} : { methodKeep: { state, operationId: `keep-${ordinal}` } }),
});

type Passed = Extract<Awaited<ReturnType<typeof sampleTestProof>>['trials'][number]['result'], { status: 'checks-passed' }>;
let baseCandidate: Passed['candidate'];
let versionJson: string;

beforeAll(async () => {
  const baseVersion = await sampleTestVersion();
  const version = baseVersion.definition.schema === 'general-image-method-v6'
    ? {
        ...baseVersion,
        definition: {
          ...baseVersion.definition,
          artifact: {
            ...baseVersion.definition.artifact,
            targetProfile: { ...baseVersion.definition.artifact.targetProfile, width: 2000, height: 2000 },
          },
        },
      }
    : baseVersion;
  versionJson = JSON.stringify(version);
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const first = trials[0]!;
  if (first.result.status !== 'checks-passed') throw new Error('Expected passed trial');
  baseCandidate = first.result.candidate;
});

function makeInspection(ordinal: number): ProjectMethodInspection {
  const width = 2000, height = 2000;
  const source = { ...baseCandidate.source, width: 600, height: 400, rgba: new Uint8Array(600 * 400 * 4).fill(180) };
  const preview = { width, height, rgba: new Uint8Array(width * height * 4).fill(255) };
  const candidate = {
    ...baseCandidate,
    width,
    height,
    source,
    preview,
    transform: { ...baseCandidate.transform, scale: 1, translateX: 700, translateY: 800 },
    deferredRaster: undefined,
  };
  return {
    jobId: 'job',
    ordinal,
    payloadDigest: `digest-${ordinal}`,
    result: {
      kind: 'full',
      record: {
        jobId: 'job',
        ordinal,
        documentRefId: id(ordinal),
        payloadDigest: `digest-${ordinal}`,
        candidate,
        receipt: { ok: true, failures: [], checks: [] },
        nativePixels: preview,
      } as never,
    },
  };
}

let project: LibraryProject;
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;

async function setup(states: readonly State[], actions: CanvasActions = { showToast: vi.fn() } as unknown as CanvasActions) {
  project = {
    id: 'p',
    name: 'P',
    createdAt: 1,
    updatedAt: 1,
    documents: states.map((_, ordinal) => ({
      id: id(ordinal),
      title: title(ordinal),
      width: 600,
      height: 400,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` },
    })),
  } as LibraryProject;
  items.value = states.map((state, ordinal) => row(ordinal, state));
  const inspections = new Map(states.map((_, ordinal) => [ordinal, makeInspection(ordinal)]));
  vi.stubGlobal('Worker', class { terminate() {} addEventListener() {} removeEventListener() {} postMessage() {} });
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.spyOn(ProjectMethodReviewRasters.prototype, 'updateReview').mockImplementation(() => undefined);
  vi.spyOn(ProjectMethodReviewRasters.prototype, 'inspect').mockImplementation(async ordinal => inspections.get(ordinal));
  useAutomationJobsStore.setState({
    jobs: [{
      id: 'job',
      status: 'succeeded',
      lease: null,
      updatedAt: 1,
      plan: {
        projectMethod: {
          reviewDrafts: true,
          versionJson,
          targets: project.documents.map(ref => ({ documentRefId: ref.id, sourceJson: JSON.stringify({ width: 600, height: 400 }) })),
        },
      },
    } as unknown as AutomationJobRecord],
  });
  const footer = document.createElement('footer');
  document.body.append(footer);
  const rendered = render(<ProjectMethodReview actions={actions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  await screen.findByRole('heading', { name: title(0) });
  return { footer: within(footer), unmount: rendered.unmount, actions };
}

async function openInspectorOn(ordinal: number) {
  const button = await within(card(ordinal)).findByRole('button', { name: COPY.keep });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  fireEvent.click(within(card(ordinal)).getByRole('button', { name: INSPECT_COPY.inspect }));
  await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(ordinal)) });
  await screen.findByRole('img', { name: INSPECT_COPY.after });
  return screen.getByRole('dialog', { name: INSPECT_COPY.title(title(ordinal)) });
}

beforeEach(() => {
  localStorage.clear();
  endCatalogueKeepAll('p');
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  joined.mockReset().mockImplementation(async (_project, _jobId, ordinals) => ordinals);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  endCatalogueKeepAll('p');
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  keep.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
});

describe('Looks review Keep', () => {
  it('keeps the inspector on the same photo when Keep fails, and clears a saved Hold when a held photo is kept from the inspector', async () => {
    await setup(['ready', 'ready']);
    // Hold photo #0 first so we verify inspector Keep clears it upon success.
    fireEvent.click(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }));
    expect(JSON.parse(localStorage.getItem(HOLD_KEY)!)).toEqual({ v: 1, jobs: { job: [{ ordinal: 0, documentRefId: 'p0' }] } });

    // First attempt fails -> inspector stays on Photo 0 and Hold stays saved.
    keep.mockResolvedValueOnce(['unavailable']);
    const dialog = await openInspectorOn(0);
    fireEvent.click(within(dialog).getByRole('button', { name: COPY.keep }));
    await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', false));
    expect(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(0)) })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(HOLD_KEY)!)).toEqual({ v: 1, jobs: { job: [{ ordinal: 0, documentRefId: 'p0' }] } });

    // Second attempt succeeds -> Hold clears and inspector advances to Photo 1.
    keep.mockImplementationOnce(async (_jobId: string, ordinals: readonly number[], _ports: unknown, onResult: (ordinal: number, outcome: ProjectMethodKeepOutcome) => Promise<void>) => {
      items.value[0] = row(0, 'kept');
      await onResult(0, 'kept');
      return ordinals.map(() => 'kept');
    });
    fireEvent.click(within(dialog).getByRole('button', { name: COPY.keep }));
    await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
    expect(JSON.parse(localStorage.getItem(HOLD_KEY)!)).toEqual({ v: 1, jobs: {} });
  });

  it('guards Keep All Ready against double-press while keepJoinOrdinals is pending', async () => {
    const { footer } = await setup(['ready', 'ready']);
    const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
    await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
    // Wait for the initial button-count keepJoinOrdinals effect to settle before testing the press guard.
    await waitFor(() => expect(joined).toHaveBeenCalledWith(expect.anything(), 'job', [0, 1]));

    // Hold only the press-time keepJoinOrdinals read (which passes the full `project`, unlike the label effect)
    // so a rapid second click arrives while the first press is still resolving.
    const resolvers: Array<(ordinals: readonly number[]) => void> = [];
    let pressReads = 0;
    joined.mockImplementation((target, _jobId, ordinals) => {
      if (target === project) {
        pressReads += 1;
        return new Promise(resolve => { resolvers.push(resolve); });
      }
      return Promise.resolve(ordinals);
    });
    keep.mockResolvedValue(['kept', 'kept']);

    fireEvent.click(bulk);
    await waitFor(() => expect(resolvers).toHaveLength(1));
    // Rapid second press while the first keepJoinOrdinals read is still pending must be ignored.
    fireEvent.click(bulk);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(pressReads).toBe(1);
    await act(async () => {
      for (const resolve of resolvers) resolve([0, 1]);
    });
    await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
    expect(pressReads).toBe(1);
  });

  it('toasts a partial bulk Keep failure when Review closed mid-Keep, and stays quiet if stopped after unmount', async () => {
    for (const stopped of [false, true]) {
      const showToast = vi.fn();
      const { footer, unmount } = await setup(['ready', 'ready', 'ready'], { showToast } as unknown as CanvasActions);
      let release!: () => void;
      keep.mockImplementationOnce(async () => {
        await new Promise<void>(resolve => { release = resolve; });
        return stopped ? ['kept'] : ['kept', 'unavailable', 'kept'];
      });

      const bulk = await footer.findByRole('button', { name: COPY.keepPassing(3) });
      await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
      fireEvent.click(bulk);
      await waitFor(() => expect(release).toBeTypeOf('function'));

      // Observe the finally block's post-Keep refresh so the stopped branch waits for settlement before asserting no toast.
      const jobsRefresh = vi.spyOn(useAutomationJobsStore.getState(), 'refresh').mockResolvedValue(true);
      const headroomRefresh = vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
      unmount();
      if (stopped) stopCatalogueKeepAll('p');
      await act(async () => { release(); });
      await waitFor(() => {
        expect(catalogueKeepAllProgress('p')).toBeNull();
        expect(jobsRefresh).toHaveBeenCalledTimes(1);
        expect(headroomRefresh).toHaveBeenCalledTimes(1);
      });
      await act(async () => { await Promise.resolve(); });
      if (stopped) {
        expect(showToast).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(showToast).toHaveBeenCalledExactlyOnceWith(PROJECT_STATUS_BAND_COPY.keptSome(2, 3), 'error'));
      }
      cleanup();
      document.querySelectorAll('footer').forEach(node => node.remove());
      endCatalogueKeepAll('p');
    }
  });
});
