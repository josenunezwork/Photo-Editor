// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { ProjectMethodReviewRasters, type ProjectMethodInspection } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { ProjectMethodKeepOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT_COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { visibleOutputWindow } from './projectMethodInspectorPixels';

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
const holdKey = () => `gimpshop.projectMethodReview.holds.v1:${project.id}:${project.createdAt}`;
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;
const VIEW = { width: 1000, height: 600 };

function plane() {
  const element = document.querySelector<HTMLElement>('[data-inspector-plane]')!;
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(element.style.transform)!;
  return { pan: { x: Number(match[1]), y: Number(match[2]) }, zoom: Number(match[3]) };
}

async function setup(states: readonly State[], inspections?: ReadonlyMap<number, ProjectMethodInspection>) {
  project = {
    id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: states.map((_, ordinal) => ({
      id: id(ordinal), title: title(ordinal), width: 600, height: 400,
      layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` },
    })),
  } as LibraryProject;
  items.value = states.map((state, ordinal) => row(ordinal, state));
  if (inspections) {
    vi.stubGlobal('Worker', class { terminate() {} addEventListener() {} removeEventListener() {} postMessage() {} });
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.spyOn(ProjectMethodReviewRasters.prototype, 'updateReview').mockImplementation(() => undefined);
    vi.spyOn(ProjectMethodReviewRasters.prototype, 'inspect').mockImplementation(async ordinal => inspections.get(ordinal));
  }
  useAutomationJobsStore.setState({
    jobs: [{
      id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
      plan: {
        projectMethod: {
          reviewDrafts: Boolean(inspections),
          versionJson,
          targets: states.map((_, ordinal) => ({ documentRefId: id(ordinal), sourceJson: JSON.stringify({ width: 600, height: 400 }) })),
        },
      },
    } as unknown as AutomationJobRecord],
  });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  await screen.findByRole('heading', { name: title(0) });
  return within(footer);
}

const keepButton = async (ordinal: number) => {
  const button = await within(card(ordinal)).findByRole('button', { name: COPY.keep });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  return button;
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  for (const [name, value] of [['clientWidth', VIEW.width], ['clientHeight', VIEW.height]] as const) {
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return this.getAttribute('role') === 'region' ? value : 0; });
  }
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  keep.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
});

it('opens centred on the product, recentres on J/K and when Fit is toggled off', async () => {
  const inspections = new Map([
    [0, makeInspection(0, 700, 800)], // source 600x400 -> centre (1000, 1000)
    [1, makeInspection(1, 900, 1100)], // source 600x400 -> centre (1200, 1300)
  ]);
  await setup(['ready', 'ready'], inspections);
  await keepButton(0);
  fireEvent.click(within(card(0)).getByRole('button', { name: INSPECT_COPY.inspect }));
  const viewport = await screen.findByRole('region', { name: INSPECT_COPY.viewport });
  const visibleCentre = () => {
    const { pan, zoom } = plane();
    const w = visibleOutputWindow(pan, { width: 2000, height: 2000 }, VIEW, zoom);
    return { x: w.x + w.width / 2, y: w.y + w.height / 2 };
  };
  expect(visibleCentre()).toEqual({ x: 1000, y: 1000 });
  // Pan manually away from centre, then toggle Fit on and off -> recentres on product.
  fireEvent.keyDown(viewport, { key: 'ArrowLeft' });
  expect(visibleCentre().x).not.toBe(1000);
  fireEvent.keyDown(viewport, { key: 'f' });
  fireEvent.keyDown(viewport, { key: 'f' });
  expect(visibleCentre()).toEqual({ x: 1000, y: 1000 });
  // Page J -> recentres on the second photo's product box.
  fireEvent.keyDown(viewport, { key: 'j' });
  await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
  await waitFor(() => expect(visibleCentre()).toEqual({ x: 1200, y: 1300 }));
});

it('returns focus to the card of the last photo shown after paging J twice then Escape', async () => {
  await setup(['ready', 'ready', 'ready']);
  await keepButton(0);
  fireEvent.click(within(card(0)).getByRole('button', { name: INSPECT_COPY.inspect }));
  const dialog = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(0)) });
  fireEvent.keyDown(dialog, { key: 'j' });
  expect(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(1)) })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(1)) }), { key: 'j' });
  expect(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(2)) })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(2)) }), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(card(2)));
  expect(card(2).tabIndex).toBe(0);
});

it('toggles Hold with H inside the inspector and writes the same saved hold as the card', async () => {
  await setup(['ready', 'ready']);
  await keepButton(1);
  // First verify what card H writes for photo 1, then clear and compare with inspector H.
  card(1).focus();
  fireEvent.keyDown(card(1), { key: 'h' });
  const cardSaved = localStorage.getItem(holdKey());
  fireEvent.keyDown(card(1), { key: 'h' });
  const cardCleared = localStorage.getItem(holdKey());

  fireEvent.click(within(card(0)).getByRole('button', { name: INSPECT_COPY.inspect }));
  const dialog = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(0)) });
  fireEvent.keyDown(dialog, { key: 'j' });
  const secondDialog = screen.getByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
  const holdButton = within(secondDialog).getByRole('button', { name: INSPECT_COPY.hold });
  expect(holdButton.getAttribute('aria-pressed')).toBe('false');
  expect(fireEvent.keyDown(secondDialog, { key: 'h' })).toBe(false);
  expect(within(secondDialog).getByRole('button', { name: INSPECT_COPY.held }).getAttribute('aria-pressed')).toBe('true');
  expect(localStorage.getItem(holdKey())).toBe(cardSaved);
  expect(JSON.parse(localStorage.getItem(holdKey())!)).toEqual({
    v: 1, jobs: { job: [{ ordinal: 1, documentRefId: id(1) }] },
  });
  // Opener card behind the inspector (aria-hidden while modal is open) was not held.
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold, hidden: true }).getAttribute('aria-pressed')).toBe('false');
  // Unhold with H and confirm storage matches card H semantics.
  fireEvent.keyDown(secondDialog, { key: 'H' });
  expect(within(secondDialog).getByRole('button', { name: INSPECT_COPY.hold }).getAttribute('aria-pressed')).toBe('false');
  expect(localStorage.getItem(holdKey())).toBe(cardCleared);
  // Header Hold button also toggles Hold.
  fireEvent.click(within(secondDialog).getByRole('button', { name: INSPECT_COPY.hold }));
  expect(within(secondDialog).getByRole('button', { name: INSPECT_COPY.held }).getAttribute('aria-pressed')).toBe('true');
});

it('keeps via header Keep button, steps back when keeping the last Ready photo, and closes after the final photo', async () => {
  keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, onResult: (ordinal: number, outcome: string) => Promise<void>) => {
    for (const ordinal of ordinals) {
      items.value[ordinal] = row(ordinal, 'kept');
      await onResult(ordinal, 'kept');
    }
    return ordinals.map(() => 'kept');
  });
  await setup(['ready', 'ready']);
  await keepButton(1);
  // Open on the last Ready photo (photo 1) and click Keep -> steps back to photo 0.
  fireEvent.click(within(card(1)).getByRole('button', { name: INSPECT_COPY.inspect }));
  const secondDialog = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
  fireEvent.click(within(secondDialog).getByRole('button', { name: INSPECT_COPY.keep }));
  const firstDialog = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(0)) });
  // Keep the only remaining Ready photo with Enter, once it has been on screen a moment -> inspector closes cleanly.
  await passSwapHold();
  fireEvent.keyDown(firstDialog, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(card(0).dataset.projectMethodResultState).toBe('kept');
  expect(card(1).dataset.projectMethodResultState).toBe('kept');
});

it('keeps with Enter inside the inspector, advances without blanking during a slow Keep, and respects header button Enter', async () => {
  const inspections = new Map([
    [0, makeInspection(0, 700, 800)],
    [1, makeInspection(1, 900, 1100)],
  ]);
  let resolveKeep = null as ((outcomes: ProjectMethodKeepOutcome[]) => void) | null;
  let notifyKeep = null as ((ordinal: number, outcome: ProjectMethodKeepOutcome) => Promise<void>) | null;
  keep.mockImplementation((_jobId: string, ordinals: readonly number[], _ports: unknown, onResult: (ordinal: number, outcome: ProjectMethodKeepOutcome) => Promise<void>) => {
    notifyKeep = onResult;
    return new Promise<ProjectMethodKeepOutcome[]>(resolve => {
      resolveKeep = async outcomes => {
        for (let i = 0; i < ordinals.length; i++) {
          if (outcomes[i] === 'kept') items.value[ordinals[i]!] = row(ordinals[i]!, 'kept');
          await notifyKeep?.(ordinals[i]!, outcomes[i]!);
        }
        resolve(outcomes);
      };
    });
  });
  await setup(['ready', 'ready'], inspections);
  await keepButton(0);
  fireEvent.click(within(card(0)).getByRole('button', { name: INSPECT_COPY.inspect }));
  const viewport = await screen.findByRole('region', { name: INSPECT_COPY.viewport });
  expect(screen.getByRole('img', { name: INSPECT_COPY.after })).toBeTruthy();

  // Pressing Enter on the Close button should not keep; only Enter on viewport/dialog keeps.
  const closeButton = screen.getByRole('button', { name: INSPECT_COPY.close });
  fireEvent.keyDown(closeButton, { key: 'Enter' });
  expect(keep).not.toHaveBeenCalled();

  // Press Enter on the viewport to Keep photo 0.
  fireEvent.keyDown(viewport, { key: 'Enter' });
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual([0]);

  // While Keep is still pending, the image MUST NOT blank!
  expect(screen.getByRole('img', { name: INSPECT_COPY.after })).toBeTruthy();
  expect(screen.queryByText(INSPECT_COPY.noPreview)).toBeNull();
  expect(screen.queryByText(INSPECT_COPY.loading)).toBeNull();

  // Finish Keep -> inspector advances to photo 1 and loads photo 1's pixels.
  await act(async () => { await resolveKeep!(['kept']); });
  await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
  await screen.findByRole('img', { name: INSPECT_COPY.after });
  expect(card(0).dataset.projectMethodResultState).toBe('kept');
});

it('opens the inspector on Enter on a focused Ready card, while Enter on its Keep button still keeps', async () => {
  keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, onResult: (ordinal: number, outcome: string) => Promise<void>) => {
    for (const ordinal of ordinals) {
      items.value[ordinal] = row(ordinal, 'kept');
      await onResult(ordinal, 'kept');
    }
    return ordinals.map(() => 'kept');
  });
  await setup(['ready', 'ready', 'kept']);
  const btn = await keepButton(0);
  const user = userEvent.setup();

  // Enter on the Ready card itself opens the inspector.
  card(0).focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(0)) })).toBeTruthy();
  expect(keep).not.toHaveBeenCalled();

  // Close with Escape.
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(card(0));

  // Enter on a Kept card does not open the inspector.
  card(2).focus();
  await user.keyboard('{Enter}');
  expect(screen.queryByRole('dialog')).toBeNull();

  // Enter on the Ready card's Keep button still keeps instead of opening the inspector.
  btn.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual([0]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens Review shortcuts on ? inside the inspector, ignores text inputs, and restores viewport focus on close', async () => {
  const inspections = new Map([[0, makeInspection(0, 700, 800)]]);
  await setup(['ready'], inspections);
  await keepButton(0);
  fireEvent.click(within(card(0)).getByRole('button', { name: INSPECT_COPY.inspect }));
  const viewport = await screen.findByRole('region', { name: INSPECT_COPY.viewport });
  const inspectorDialog = screen.getByRole('dialog', { name: INSPECT_COPY.title(title(0)) });
  expect(inspectorDialog.getAttribute('data-gimpshop-focus-layer')).toBe('true');

  // Pressing ? inside an editable input inside the inspector stays ignored.
  const input = document.createElement('input');
  inspectorDialog.append(input);
  expect(fireEvent.keyDown(input, { key: '?', shiftKey: true })).toBe(true);
  expect(screen.queryByText(/^Keys for Review/)).toBeNull();
  input.remove();

  // Pressing ? on the inspector viewport opens ShortcutsDialog on the Review context.
  viewport.focus();
  expect(fireEvent.keyDown(viewport, { key: '?', shiftKey: true })).toBe(false);
  expect(await screen.findByText(/^Keys for Review/)).toBeTruthy();

  // Closing the shortcut sheet keeps the inspector open and returns focus to its viewport.
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByText(/^Keys for Review/)).toBeNull());
  expect(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(0)) })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(viewport));
});

const inspectCard = async (ordinal: number) => {
  await keepButton(ordinal);
  fireEvent.click(within(card(ordinal)).getByRole('button', { name: INSPECT_COPY.inspect }));
  return screen.findByRole('dialog', { name: INSPECT_COPY.title(title(ordinal)) });
};

it('says where the photo stands and draws the keys under it', async () => {
  await setup(['ready', 'ready', 'ready', 'kept']);
  const dialog = await inspectCard(1);
  expect(within(dialog).getByText('2 of 3')).toBeTruthy();
  fireEvent.keyDown(dialog, { key: 'j' });
  expect(screen.getByText('3 of 3')).toBeTruthy();
  const caps = [...document.querySelectorAll('[data-inspector-key-help] kbd')].map(cap => cap.textContent);
  expect(caps).toEqual(['J', 'K', 'Enter', 'H', 'B', 'F', '?', 'Esc']);
});

it('marks a set-aside photo with an icon as well as the word, on the card and in the inspector', async () => {
  await setup(['ready', 'ready']);
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }).querySelector('svg')).toBeNull();
  const dialog = await inspectCard(0);
  fireEvent.keyDown(dialog, { key: 'h' });
  expect(within(dialog).getByRole('button', { name: INSPECT_COPY.held }).querySelector('svg')).not.toBeNull();
  expect(within(card(0)).getByRole('button', { name: REVIEW_COPY.held, hidden: true }).querySelector('svg')).not.toBeNull();
});

it('moves on from Keep past set-aside photos, and closes when only set-aside ones are left', async () => {
  keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, onResult: (ordinal: number, outcome: string) => Promise<void>) => {
    for (const ordinal of ordinals) {
      items.value[ordinal] = row(ordinal, 'kept');
      await onResult(ordinal, 'kept');
    }
    return ordinals.map(() => 'kept');
  });
  await setup(['ready', 'ready', 'ready']);
  await keepButton(1);
  fireEvent.click(within(card(1)).getByRole('button', { name: REVIEW_COPY.hold }));
  fireEvent.keyDown(await inspectCard(0), { key: 'Enter' });
  const moved = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(2)) });
  await passSwapHold();
  fireEvent.keyDown(moved, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(keep.mock.calls.map(call => call[1])).toEqual([[0], [2]]);
  expect(card(1).dataset.projectMethodResultState).toBe('changed');
});

it('says in the inspector why Keep did not keep the photo', async () => {
  keep.mockImplementation(async () => ['unavailable']);
  await setup(['ready', 'ready']);
  fireEvent.keyDown(await inspectCard(0), { key: 'Enter' });
  const dialog = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(0)) });
  await waitFor(() => expect(dialog.querySelector('[data-inspector-notice]')?.textContent).toBe(COPY.keepOutcome.unavailable));
  fireEvent.keyDown(dialog, { key: 'j' });
  await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
  expect(document.querySelector('[data-inspector-notice]')).toBeNull();
});

it('keeps the name, the reason and the way on when a photo fails its full-size check in the inspector', async () => {
  keep.mockImplementation(async () => {
    items.value[1] = { ...row(1, 'ready'), status: 'skipped', methodResult: undefined, needsCheck: true,
      skipReason: COPY.keepOutcome['full-size-check-failed'], methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) };
    return ['full-size-check-failed'];
  });
  await setup(['ready', 'ready', 'ready']);
  fireEvent.keyDown(await inspectCard(1), { key: 'Enter' });
  await waitFor(() => expect(card(1).dataset.projectMethodResultState).not.toBe('changed'));
  const dialog = await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(1)) });
  await waitFor(() => expect(dialog.querySelector('[data-inspector-notice]')?.textContent).toContain(`“${title(1)}” wasn’t kept.`));
  expect(within(dialog).queryByRole('button', { name: INSPECT_COPY.keep })).toBeNull();
  fireEvent.keyDown(dialog, { key: 'j' });
  expect(await screen.findByRole('dialog', { name: INSPECT_COPY.title(title(2)) })).toBeTruthy();
});
