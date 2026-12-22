// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT_COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const keep = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    listItems: async () => ({ items: items.value, corruptCount: 0 }),
    readMethodCandidate: async () => null,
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
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const id = (ordinal: number) => `p${ordinal}`;
const title = (ordinal: number) => `Photo ${ordinal}`;
const readyItem = (ordinal: number, extra: object = {}) => ({
  jobId: 'job',
  ordinal,
  attachmentId: `m:${ordinal}`,
  documentRefId: id(ordinal),
  status: 'succeeded',
  startedAt: 1,
  endedAt: 2,
  exportCount: 0,
  skipReason: null,
  methodResult: {},
  ...extra,
});

interface ObserverRecord {
  readonly callback: IntersectionObserverCallback;
  readonly options?: IntersectionObserverInit;
  readonly targets: Set<Element>;
  readonly instance: IntersectionObserver;
}

function stubIntersectionObservers() {
  const observers: ObserverRecord[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    readonly targets = new Set<Element>();
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      observers.push({
        callback,
        options,
        targets: this.targets,
        instance: this as unknown as IntersectionObserver,
      });
    }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  return {
    observers,
    emit(target: Element, isIntersecting: boolean, intersectionRatio: number) {
      for (const observer of observers) {
        if (!observer.targets.has(target)) continue;
        observer.callback(
          [{ target, isIntersecting, intersectionRatio } as IntersectionObserverEntry],
          observer.instance,
        );
      }
    },
  };
}

let versionJson = '';
let project: LibraryProject;

async function setup(
  count: number,
  extraProps: Partial<{
    onSelectInProject: (ids: readonly string[]) => void;
    onTryGroupAgain: (ids: readonly string[]) => void;
  }> = {},
) {
  if (!versionJson) versionJson = JSON.stringify(await sampleTestVersion());
  project = {
    id: 'p',
    name: 'P',
    createdAt: 1,
    updatedAt: 1,
    documents: Array.from({ length: count }, (_, ordinal) => ({
      id: id(ordinal),
      title: title(ordinal),
      width: 10,
      height: 10,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` },
    })),
  } as LibraryProject;
  items.value = Array.from({ length: count }, (_, ordinal) => readyItem(ordinal));
  useAutomationJobsStore.setState({
    jobs: [{
      id: 'job',
      status: 'succeeded',
      lease: null,
      updatedAt: 1,
      plan: {
        projectMethod: {
          versionJson,
          targets: Array.from({ length: count }, (_, ordinal) => ({ documentRefId: id(ordinal) })),
        },
      },
    } as unknown as AutomationJobRecord],
  });
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(
    <ProjectMethodReview
      actions={{} as CanvasActions}
      footerHost={footer}
      jobId="job"
      onDone={vi.fn()}
      project={project}
      {...extraProps}
    />,
  );
  await screen.findByRole('heading', { name: title(0) });
  return within(footer);
}

// The footer's occasional actions live in one More menu; Enter opens it the way a keyboard user would.
const moreItem = (name: string) => {
  act(() => { fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' }); });
  return screen.getByRole('menuitem', { name });
};
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-project-method-result="${id(ordinal)}"]`)!;
const visibleCardIds = () => [...document.querySelectorAll<HTMLElement>('[data-project-method-result]')]
  .map(element => element.dataset.projectMethodResult);

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  keep.mockReset();
  useAutomationJobsStore.setState({ jobs: [] });
});

it('filters to held photos via Show Held, keeps J/K within them, removes a card on H, and restores on Show All', async () => {
  await setup(10);
  const holdOrdinals = [1, 4, 7];
  for (const ordinal of holdOrdinals) {
    fireEvent.click(within(card(ordinal)).getByRole('button', { name: REVIEW_COPY.hold }));
  }

  // Only the nav link offers Show Held (3); the footer's More menu does not say it again.
  const nav = within(screen.getByRole('navigation', { name: REVIEW_COPY.navigation }));
  act(() => { fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' }); });
  expect(screen.queryByRole('menuitem', { name: REVIEW_COPY.showHeld(3) })).toBeNull();
  act(() => { fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Escape' }); });
  fireEvent.click(nav.getByRole('link', { name: REVIEW_COPY.showHeld(3) }));

  // The strip stays in the held view with a selected Held segment and no Show All; only the 3 held cards render.
  const heldNav = within(screen.getByRole('navigation', { name: REVIEW_COPY.navigation }));
  expect(heldNav.getByRole('link', { name: REVIEW_COPY.heldSegment(3) }).getAttribute('aria-current')).toBe('location');
  expect(heldNav.queryByRole('link', { name: REVIEW_COPY.showHeld(3) })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.undoAllShowAll })).toBeNull();
  expect(visibleCardIds()).toEqual(['p1', 'p4', 'p7']);

  // J/K stay within the filtered held list.
  card(1).focus();
  fireEvent.keyDown(card(1), { key: 'j' });
  expect(document.activeElement).toBe(card(4));
  fireEvent.keyDown(card(4), { key: 'j' });
  expect(document.activeElement).toBe(card(7));
  fireEvent.keyDown(card(7), { key: 'j' });
  expect(document.activeElement).toBe(card(7));
  fireEvent.keyDown(card(7), { key: 'k' });
  expect(document.activeElement).toBe(card(4));

  // Pressing H unholds the focused card and it leaves the filtered list at once.
  fireEvent.keyDown(card(4), { key: 'h' });
  expect(visibleCardIds()).toEqual(['p1', 'p7']);
  // Focus is on a neighbour, not lost with the card.
  expect(document.activeElement).toBe(card(7));

  // Choosing Ready leaves the held view: every Ready card and the full strip come back.
  fireEvent.click(within(screen.getByRole('navigation', { name: REVIEW_COPY.navigation })).getByRole('link', { name: REVIEW_COPY.ready(8, 2) }));
  expect(visibleCardIds()).toHaveLength(10);
  expect(screen.getByRole('navigation', { name: REVIEW_COPY.navigation })).toBeTruthy();

  // The nav link also enters Show Held; unholding the remaining held cards restores all without sticking.
  fireEvent.click(within(screen.getByRole('navigation', { name: REVIEW_COPY.navigation })).getByRole('link', { name: REVIEW_COPY.showHeld(2) }));
  expect(visibleCardIds()).toEqual(['p1', 'p7']);
  fireEvent.keyDown(card(1), { key: 'h' });
  fireEvent.keyDown(card(7), { key: 'h' });
  await waitFor(() => expect(visibleCardIds()).toHaveLength(10));
  // Holding another photo later does not jump back into filtered view.
  fireEvent.click(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }));
  expect(visibleCardIds()).toHaveLength(10);
});

it('offers Select Held in Project for any held photo and Try Held Again only at 3 or more held photos', async () => {
  const onSelectInProject = vi.fn();
  const onTryGroupAgain = vi.fn();
  const footer = await setup(6, { onSelectInProject, onTryGroupAgain });

  expect(footer.queryByRole('button', { name: REVIEW_COPY.selectHeldInProject })).toBeNull();
  expect(document.querySelector('[data-project-method-select-held], [data-project-method-try-held]')).toBeNull();

  // Hold 2 photos: Select Held appears; Try Held Again is still absent.
  fireEvent.click(within(card(1)).getByRole('button', { name: REVIEW_COPY.hold }));
  fireEvent.click(within(card(3)).getByRole('button', { name: REVIEW_COPY.hold }));

  const selectHeld = moreItem(REVIEW_COPY.selectHeldInProject);
  expect(screen.queryByRole('menuitem', { name: REVIEW_COPY.tryHeldAgain })).toBeNull();
  fireEvent.click(selectHeld);
  expect(onSelectInProject).toHaveBeenCalledExactlyOnceWith(['p1', 'p3']);

  // Hold a 3rd photo: Try Held Again appears and passes the exact held document ids.
  fireEvent.click(within(card(5)).getByRole('button', { name: REVIEW_COPY.hold }));
  const tryHeld = moreItem(REVIEW_COPY.tryHeldAgain);
  fireEvent.click(tryHeld);
  expect(onTryGroupAgain).toHaveBeenCalledExactlyOnceWith(['p1', 'p3', 'p5']);
});

it('marks Ready cards seen at 60% viewport for 500 ms, on focus, or on inspect, and filters unseen with Show Those', async () => {
  const io = stubIntersectionObservers();
  const footer = await setup(5);
  const keepAll = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(5) });
  await waitFor(() => expect(keepAll.disabled).toBe(false));

  // Initially all 5 passing Ready cards are unseen, and Keep All Ready describes that plainly.
  const unseenStatus = footer.getByText(REVIEW_COPY.notYetSeen(5));
  expect(unseenStatus.textContent).toBe('5 not yet seen');
  expect(keepAll.getAttribute('aria-describedby')).toBe(unseenStatus.id);

  // Switch to fake timers for dwell timing assertions.
  vi.useFakeTimers();

  // Card 0 at 59% for 500 ms is NOT seen.
  act(() => {
    io.emit(card(0), true, 0.59);
    vi.advanceTimersByTime(600);
  });
  expect(footer.getByText(REVIEW_COPY.notYetSeen(5))).toBeTruthy();

  // Card 1 at 60% for 499 ms then leaving is NOT seen.
  act(() => {
    io.emit(card(1), true, 0.6);
    vi.advanceTimersByTime(499);
    io.emit(card(1), true, 0.59);
    vi.advanceTimersByTime(500);
  });
  expect(footer.getByText(REVIEW_COPY.notYetSeen(5))).toBeTruthy();

  // Card 1 at 60% for full 500 ms IS seen -> 4 not yet seen.
  act(() => {
    io.emit(card(1), true, 0.6);
    vi.advanceTimersByTime(500);
  });
  expect(footer.getByText(REVIEW_COPY.notYetSeen(4))).toBeTruthy();

  // Focus alone marks card 2 seen immediately (even without intersection) -> 3 not yet seen.
  act(() => {
    fireEvent.focus(card(2));
  });
  expect(footer.getByText(REVIEW_COPY.notYetSeen(3))).toBeTruthy();

  // Inspecting card 3 marks it seen immediately -> 2 not yet seen (cards 0 and 4).
  act(() => {
    io.emit(card(3), true, 0.1);
  });
  act(() => {
    fireEvent.click(within(card(3)).getByRole('button', { name: INSPECT_COPY.inspect }));
  });
  expect(footer.getByText(REVIEW_COPY.notYetSeen(2))).toBeTruthy();
  act(() => {
    fireEvent.keyDown(screen.getByRole('dialog', { name: INSPECT_COPY.title(title(3)) }), { key: 'Escape' });
  });

  // Show Those filters to exactly the 2 unseen cards (p0 and p4) and hides nav.
  const showThose = moreItem(REVIEW_COPY.showUnseen);
  act(() => {
    fireEvent.click(showThose);
  });
  expect(visibleCardIds()).toEqual(['p0', 'p4']);
  expect(screen.queryByRole('navigation', { name: REVIEW_COPY.navigation })).toBeNull();

  // Even as those cards are scrolled past and marked seen, they stay on screen until Show All.
  act(() => {
    io.emit(card(0), true, 0.8);
    io.emit(card(4), true, 0.8);
    vi.advanceTimersByTime(500);
  });
  expect(footer.queryByText(/not yet seen/i)).toBeNull();
  expect(visibleCardIds()).toEqual(['p0', 'p4']);

  fireEvent.click(moreItem(COPY.undoAllShowAll));
  expect(visibleCardIds()).toHaveLength(5);
});

it('keeps every passing unheld Ready photo with Keep All Ready regardless of unseen cards or active filter', async () => {
  const io = stubIntersectionObservers();
  keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, notify: (ordinal: number, outcome: string) => Promise<void>) => {
    for (const ordinal of ordinals) {
      items.value[ordinal] = readyItem(ordinal, { methodKeep: { state: 'kept', operationId: `keep-${ordinal}` } });
      await notify(ordinal, 'kept');
    }
    return ordinals.map(() => 'kept');
  });

  // Case 1: active Show Those (unseen filter) with 1 held card and 1 seen card.
  const footer1 = await setup(5);
  const keepAll1 = await footer1.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(5) });
  await waitFor(() => expect(keepAll1.disabled).toBe(false));
  // Make card 0 visible so Hold button is mounted, hold card 0, and focus card 1 so card 1 is seen.
  act(() => { io.emit(card(0), true, 0.2); });
  fireEvent.click(within(card(0)).getByRole('button', { name: REVIEW_COPY.hold }));
  act(() => { fireEvent.focus(card(1)); });
  // Passing unheld = [1, 2, 3, 4]; unseen passing = [2, 3, 4].
  expect(footer1.getByText(REVIEW_COPY.notYetSeen(3))).toBeTruthy();
  fireEvent.click(moreItem(REVIEW_COPY.showUnseen));
  expect(visibleCardIds()).toEqual(['p2', 'p3', 'p4']);
  // Keep All Ready (4) keeps ALL 4 unheld passing ordinals (including p1, not just filtered p2/p3/p4, and excluding held p0).
  fireEvent.click(footer1.getByRole('button', { name: COPY.keepPassing(4) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual([1, 2, 3, 4]);

  // Case 2: active Show Held filter still keeps every unheld passing photo and never the held ones.
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  keep.mockReset();
  localStorage.clear();
  keep.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, notify: (ordinal: number, outcome: string) => Promise<void>) => {
    for (const ordinal of ordinals) {
      items.value[ordinal] = readyItem(ordinal, { methodKeep: { state: 'kept', operationId: `keep-${ordinal}` } });
      await notify(ordinal, 'kept');
    }
    return ordinals.map(() => 'kept');
  });
  const footer2 = await setup(5);
  const keepAll2 = await footer2.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(5) });
  await waitFor(() => expect(keepAll2.disabled).toBe(false));
  act(() => {
    io.emit(card(1), true, 0.2);
    io.emit(card(3), true, 0.2);
  });
  fireEvent.click(within(card(1)).getByRole('button', { name: REVIEW_COPY.hold }));
  fireEvent.click(within(card(3)).getByRole('button', { name: REVIEW_COPY.hold }));
  fireEvent.click(within(screen.getByRole('navigation', { name: REVIEW_COPY.navigation })).getByRole('link', { name: REVIEW_COPY.showHeld(2) }));
  expect(visibleCardIds()).toEqual(['p1', 'p3']);
  fireEvent.click(footer2.getByRole('button', { name: COPY.keepPassing(3) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual([0, 2, 4]);
});
