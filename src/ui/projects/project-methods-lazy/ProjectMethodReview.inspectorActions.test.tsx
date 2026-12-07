// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { ProjectMethodReviewRasters, type ProjectMethodInspection } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT_COPY } from './projectMethodInspectorCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  // A tiny stored draft, so each card has the pixels a real card has and its Inspect button is live.
  readMethodCandidate: async () => {
    const pixels = { width: 4, height: 4, rgba: new Uint8Array(64) };
    return { payloadDigest: 'd', receipt: {}, candidate: { source: pixels, preview: pixels, width: 4, height: 4,
      transform: { scale: 1, translateX: 0, translateY: 0 } } };
  },
} }));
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
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

type State = 'ready' | 'kept';
const id = (ordinal: number) => `p${ordinal}`;
const title = (ordinal: number) => `Photo ${ordinal}`;
const row = (ordinal: number, state: State) => ({
  jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal),
  startedAt: 1, endedAt: 2, exportCount: 0, status: 'succeeded', skipReason: null, methodResult: {},
  ...(state === 'ready' ? {} : { methodKeep: { state, operationId: `keep-${ordinal}` } }),
});

type Passed = Extract<Awaited<ReturnType<typeof sampleTestProof>>['trials'][number]['result'], { status: 'checks-passed' }>;
let baseCandidate: Passed['candidate'];
let versionJson: string;
beforeAll(async () => {
  const baseVersion = await sampleTestVersion();
  // Use a full-size profile (> LOCAL_METHOD_REVIEW_EDGE) so Review creates ProjectMethodReviewRasters.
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

function makeInspection(ordinal: number, translateX: number, translateY: number): ProjectMethodInspection {
  const width = 2000, height = 2000;
  const source = { ...baseCandidate.source, width: 600, height: 400, rgba: new Uint8Array(600 * 400 * 4).fill(180) };
  const preview = { width, height, rgba: new Uint8Array(width * height * 4).fill(255) };
  const candidate = {
    ...baseCandidate, width, height, source, preview,
    transform: { ...baseCandidate.transform, scale: 1, translateX, translateY },
    deferredRaster: undefined,
  };
  return {
    jobId: 'job',
    ordinal,
    payloadDigest: `digest-${ordinal}`,
    result: {
      kind: 'full',
      record: {
        jobId: 'job', ordinal, documentRefId: id(ordinal), payloadDigest: `digest-${ordinal}`,
        candidate, receipt: { ok: true, failures: [], checks: [] }, nativePixels: preview,
      } as never,
    },
  };
}

let project: LibraryProject;

const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;

async function setup(count: number, onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void) {
  project = {
    id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: Array.from({ length: count }, (_, ordinal) => ({
      id: id(ordinal), title: title(ordinal), width: 600, height: 400,
      layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` },
    })),
  } as LibraryProject;
  items.value = project.documents.map((_, ordinal) => row(ordinal, 'ready'));
  const inspections = new Map(project.documents.map((_, ordinal) => [ordinal, makeInspection(ordinal, 700, 800)]));
  vi.stubGlobal('Worker', class { terminate() {} addEventListener() {} removeEventListener() {} postMessage() {} });
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.spyOn(ProjectMethodReviewRasters.prototype, 'updateReview').mockImplementation(() => undefined);
  vi.spyOn(ProjectMethodReviewRasters.prototype, 'inspect').mockImplementation(async ordinal => inspections.get(ordinal));
  // The real prefetch runs; the spy only records what Review hands it.
  const prefetch = vi.spyOn(ProjectMethodReviewRasters.prototype, 'prefetch');
  useAutomationJobsStore.setState({
    jobs: [{
      id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
      plan: { projectMethod: { reviewDrafts: true, versionJson,
        targets: project.documents.map(ref => ({ documentRefId: ref.id, sourceJson: JSON.stringify({ width: 600, height: 400 }) })) } },
    } as unknown as AutomationJobRecord],
  });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} onOpenInEditor={onOpenInEditor} />);
  await screen.findByRole('heading', { name: title(0) });
  return { prefetch };
}
async function inspect(ordinal: number) {
  const button = await within(card(ordinal)).findByRole('button', { name: COPY.keep });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  fireEvent.click(within(card(ordinal)).getByRole('button', { name: INSPECT_COPY.inspect }));
  await screen.findByRole('img', { name: INSPECT_COPY.after });
  return screen.getByRole('region', { name: INSPECT_COPY.viewport });
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  keep.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
});

it('warms both Ready neighbours through the rasters’ prefetch once a photo has loaded', async () => {
  const { prefetch } = await setup(3);
  const viewport = await inspect(1);
  await waitFor(() => expect(prefetch).toHaveBeenCalled());
  expect(prefetch.mock.calls[0]).toEqual([[2, 0]]);
  fireEvent.keyDown(viewport, { key: 'j' });
  await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(2)) });
  await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2));
  expect(prefetch.mock.calls[1]).toEqual([[1]]);
});

it('opens the inspected photo with Review’s editor handler on E and closes the inspector', async () => {
  const open = vi.fn();
  await setup(2, open);
  const viewport = await inspect(1);
  const button = screen.getByRole('button', { name: INSPECT_COPY.openInEditor });
  fireEvent.keyDown(viewport, { key: 'e' });
  expect(open).toHaveBeenCalledExactlyOnceWith(id(1), button);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: INSPECT_COPY.title(title(1)) })).toBeNull());
});

it('offers no Open in Editor in the inspector when Review has no editor handler', async () => {
  await setup(1);
  const viewport = await inspect(0);
  expect(screen.queryByRole('button', { name: INSPECT_COPY.openInEditor })).toBeNull();
  fireEvent.keyDown(viewport, { key: 'e' });
  expect(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(0)) })).toBeTruthy();
});

it('switches the inspector to Split with S', async () => {
  await setup(1);
  const viewport = await inspect(0);
  fireEvent.keyDown(viewport, { key: 's' });
  expect(screen.getByRole('radio', { name: INSPECT_COPY.split }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('img', { name: INSPECT_COPY.before })).toBeTruthy();
});
