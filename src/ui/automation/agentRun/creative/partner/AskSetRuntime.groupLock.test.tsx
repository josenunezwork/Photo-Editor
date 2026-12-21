// @vitest-environment jsdom
// A consent repeat sent as one group: nothing reaches the engine before the card's Approve, Approve sends only the first
// photo, and while the run holds the set the person's own Skip / Include presses do not change what is queued.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetEngineCostSummary } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

const made = vi.hoisted(() => ({
  view: null as unknown,
  setView: null as ((next: AskSetSessionView) => void) | null,
  calls: [] as string[],
}));
vi.mock('./useAskSetController', () => ({
  useAskSetController: () => {
    const [shown, setShown] = useState(made.view as { readonly tiles: readonly AskSetTileView[] });
    made.setView = (next) => setShown(next as unknown as { readonly tiles: readonly AskSetTileView[] });
    const tiles = (change: (tile: AskSetTileView) => AskSetTileView) => setShown(now => ({ ...now, tiles: now.tiles.map(change) }));
    return {
      view: shown,
      repeatKeptFix: async () => ({ count: 3, needsConsent: true }),
      startSetDraft: async () => undefined,
      retire: () => undefined,
      toggleSkipTile: (id: string) => {
        made.calls.push(`toggle:${id}`);
        tiles(tile => (tile.id === id ? { ...tile, skipped: !tile.skipped } : tile));
      },
      startEngine: async (key: string, onlyTileIds?: ReadonlySet<string>) => {
        made.calls.push(`start:${key}`);
        setShown(now => ({ ...now, engineStarted: true }));
        tiles(tile => (tile.status === 'needs-engine' && !tile.skipped && (!onlyTileIds || onlyTileIds.has(tile.id))
          ? { ...tile, engineTaskOpen: true } : tile));
        // The first photo is still out with the engine for the rest of the test.
        await new Promise(() => undefined);
      },
      stop: () => { made.calls.push('stop'); },
      inspectTile100: async () => undefined,
      toggleChecked: () => undefined, keepTile: async () => undefined, keepAll: async () => undefined, retryTile: () => undefined,
      sendTileToEngine: () => true, undoTile: async () => undefined, fixTileAtPoint: async () => undefined,
      closeInspection: () => undefined, changeScope: () => undefined, setFidelity: () => undefined, close: () => undefined,
      authorizeEngineWholePhoto: async () => undefined, answerEngineQuestion: async () => undefined,
      markEnginePreviewPresented: () => undefined,
    };
  },
}));
vi.mock('./askSetProgress', async importOriginal => ({ ...await importOriginal<typeof import('./askSetProgress')>(), askSetProgress: () => '' }));
vi.mock('@/ui/projects/catalogue-flow/useObjectModelDownload', () => ({ useObjectModelDownload: () => null }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({ GeneralImageConnectionStatus: () => null }));
vi.mock('./group-engine/GroupEngineCard', () => ({
  // The real card passes the photos it drew; this one passes none, so the press is never read as a click event's members.
  GroupEngineCard: (props: { readonly onApprove: () => void }) => <button type="button" onClick={() => { props.onApprove(); }}>Approve</button>,
}));

const { AskSetRuntime } = await import('./AskSetRuntime');

const refIds = ['photo-2', 'photo-3', 'photo-4'];
const personSkippedRefId = 'photo-5';
const allRefIds = [...refIds, personSkippedRefId];
const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: allRefIds.map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
};

function tile(refId: string, ordinal: number, extra: Partial<AskSetTileView> = {}): AskSetTileView {
  return {
    id: `tile-${refId}`, ordinal, name: refId, projectId: 'project', projectRefId: refId, tabId: null, status: 'needs-engine',
    beforeUrl: null, afterUrl: null, checked: false, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
    matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false, ...extra,
  } as AskSetTileView;
}

const view = {
  open: true, onGrid: false,
  intent: {
    originalText: 'remove the price sticker', summaryLabel: 'Remove the price sticker', scope: 'auto', subjectFilter: 'product',
    backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: 'remove the price sticker',
  },
  scope: 'project', projectId: 'project', projectName: 'Photos', hasProject: true, hasSelection: false, hasMultipleTabs: false,
  fidelity: 'editable', preparing: false, preparedCount: 4, keepingAll: false, keepProgress: null, firstPreviewMs: null,
  allPreviewsMs: null,
  tiles: [
    ...refIds.map((refId, index) => tile(refId, index + 1)),
    tile(personSkippedRefId, 4, { skipped: true, note: COPY.noteSkippedManual }),
  ],
  inspection: null,
  engineRunning: false, engineStarted: false, engineSpend: null,
} as unknown as AskSetSessionView;

const plan: AskProjectRepeatPlan = { kind: 'needs-consent', needsConsent: true, projectId: 'project', jobId: 'job-1',
  reason: 'overlay-text', words: 'remove the price sticker', refIds, count: 3, total: 120_000 };

const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: 'consent-key',
};

beforeEach(() => {
  made.view = view;
  made.calls = [];
  useLibraryStore.setState({ projects: [project], hubProjectId: 'project' });
});

afterEach(cleanup);

async function settle() {
  for (let i = 0; i < 20; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

it('sends nothing before Approve, keeps waiting photos out of Skipped, and ignores Include on a person-skipped photo while locked', async () => {
  render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  expect(made.calls).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await settle();
  expect(made.calls.filter(call => call.startsWith('start:'))).toEqual(['start:consent-key']);
  expect(made.calls.filter(call => call.startsWith('toggle:'))).toEqual([]);

  // The two queued group photos waiting their turn say Waiting and do not offer Include.
  expect(screen.getAllByText(COPY.waitingTurnBadge)).toHaveLength(2);
  expect(screen.getAllByText(COPY.noteWaitingTurn)).toHaveLength(2);
  // Only the person-skipped photo (#4) shows the Left Out badge and manual leave-out note (distinct, never duplicated).
  const skippedTile = document.querySelector('[data-ask-set-tile="4"]')!;
  expect(skippedTile.textContent).toContain(COPY.skippedBadge);
  expect(skippedTile.textContent).toContain(COPY.noteSkippedManual);
  expect(document.querySelector('[data-ask-set-tile="2"]')!.textContent).not.toContain(COPY.skippedBadge);
  expect(document.querySelector('[data-ask-set-tile="3"]')!.textContent).not.toContain(COPY.skippedBadge);
  expect(screen.getAllByText(COPY.skippedBadge)).toHaveLength(1);

  // Only the photo the person actually skipped offers Include, and clicking it while locked does nothing.
  const before = made.calls.length;
  const include = screen.getAllByRole('button', { name: new RegExp(`^${COPY.includeOne} #`) });
  expect(include).toHaveLength(1);
  expect(include[0]!.getAttribute('aria-label')).toContain(personSkippedRefId);
  expect((include[0] as HTMLButtonElement).disabled).toBe(false);
  expect(include[0]!.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(include[0]!);
  await settle();
  expect(made.calls.slice(before)).toEqual([]);
});

it('locks Skip on a ready tile and keeps focus when a one-photo group run has no waiting photos', async () => {
  const oneRef = ['photo-2'];
  const readyRef = 'photo-ready';
  made.view = {
    ...view,
    preparedCount: 2,
    tiles: [
      tile(oneRef[0]!, 1),
      tile(readyRef, 2, { status: 'ready', afterUrl: 'blob:after-ready' }),
    ],
  } as unknown as AskSetSessionView;
  useLibraryStore.setState({
    projects: [{
      ...project,
      documents: [oneRef[0]!, readyRef].map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
        source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
    }],
    hubProjectId: 'project',
  });
  const singlePlan: AskProjectRepeatPlan = { ...plan, refIds: oneRef, count: 1, total: 40_000 };
  render(<AskSetRuntime request={{ id: 2, repeat: singlePlan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();

  const skip = screen.getByRole('button', { name: new RegExp(`^${COPY.skipOne} #2 `) }) as HTMLButtonElement;
  expect(skip.getAttribute('aria-disabled')).toBeNull();
  skip.focus();
  expect(document.activeElement).toBe(skip);

  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await settle();
  expect(made.calls.filter(call => call.startsWith('start:'))).toEqual(['start:consent-key']);
  expect(screen.queryAllByText(COPY.waitingTurnBadge)).toHaveLength(0);
  expect(document.activeElement).toBe(skip);
  expect(skip.disabled).toBe(false);
  expect(skip.getAttribute('aria-disabled')).toBe('true');
  const reasonId = skip.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)?.textContent).toBe(COPY.groupSkipLocked);

  const before = made.calls.length;
  fireEvent.click(skip);
  await settle();
  expect(made.calls.slice(before)).toEqual([]);
});

it('guards beforeunload while a group run is sending or a tile holds an unkept engine draft, and clears when idle or kept', async () => {
  const fireBeforeUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event;
  };

  // Offered group (before Approve): nothing sent yet, safe to leave.
  const firstMount = render(<AskSetRuntime request={{ id: 3, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  expect(fireBeforeUnload().defaultPrevented).toBe(false);

  // Approved and sending: prompt before unload.
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await settle();
  expect(fireBeforeUnload().defaultPrevented).toBe(true);

  firstMount.unmount();
  expect(fireBeforeUnload().defaultPrevented).toBe(false);

  // Unkept engine draft (status === 'ready'): prompt before unload.
  made.view = {
    ...view,
    tiles: [tile('photo-2', 1, { status: 'ready', engineDraft: true, afterUrl: 'blob:after-2' })],
  } as unknown as AskSetSessionView;
  const draftMount = render(<AskSetRuntime request={{ id: 4, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  expect(fireBeforeUnload().defaultPrevented).toBe(true);
  draftMount.unmount();
  expect(fireBeforeUnload().defaultPrevented).toBe(false);

  // Kept engine draft (status === 'kept', engineDraft still true): already saved, safe to leave.
  made.view = {
    ...view,
    tiles: [tile('photo-2', 1, { status: 'kept', engineDraft: true, afterUrl: 'blob:after-2' })],
  } as unknown as AskSetSessionView;
  const keptMount = render(<AskSetRuntime request={{ id: 5, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  expect(fireBeforeUnload().defaultPrevented).toBe(false);
  keptMount.unmount();
});

it('arms and disarms beforeunload in place for engineRunning, engineTaskOpen, kept transition, and outOfScope', async () => {
  const fireBeforeUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const baseProps = {
    actions: null,
    visible: true,
    inline: true,
    engineCost,
    onReply: vi.fn(),
    bind: vi.fn(),
    onOpenChange: vi.fn(),
    onStatusChange: vi.fn(),
    onScopeLabelChange: vi.fn(),
  };

  made.view = { ...view, engineRunning: false, outOfScope: false, tiles: [tile('photo-2', 1)] } as unknown as AskSetSessionView;
  const mounted = render(<AskSetRuntime {...baseProps} request={{ id: 10, repeat: plan }} />);
  await settle();
  expect(fireBeforeUnload()).toBe(false);

  // engineRunning arm -> disarm in place.
  act(() => { made.setView?.({ ...view, engineRunning: true, tiles: [tile('photo-2', 1)] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(true);

  act(() => { made.setView?.({ ...view, engineRunning: false, tiles: [tile('photo-2', 1)] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(false);

  // tile.engineTaskOpen arm -> disarm in place.
  act(() => { made.setView?.({ ...view, tiles: [tile('photo-2', 1, { engineTaskOpen: true })] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(true);

  act(() => { made.setView?.({ ...view, tiles: [tile('photo-2', 1, { engineTaskOpen: false })] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(false);

  // Unkept engine draft -> kept transition in place disarms without unmounting.
  act(() => { made.setView?.({ ...view, tiles: [tile('photo-2', 1, { status: 'ready', engineDraft: true, afterUrl: 'blob:after-2' })] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(true);

  act(() => { made.setView?.({ ...view, tiles: [tile('photo-2', 1, { status: 'kept', engineDraft: true, afterUrl: 'blob:after-2' })] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(false);

  // Leaving scope (outOfScope: true) disarms an active draft guard.
  act(() => { made.setView?.({ ...view, tiles: [tile('photo-2', 1, { status: 'ready', engineDraft: true, afterUrl: 'blob:after-2' })] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(true);

  act(() => { made.setView?.({ ...view, outOfScope: true, tiles: [tile('photo-2', 1, { status: 'ready', engineDraft: true, afterUrl: 'blob:after-2' })] } as unknown as AskSetSessionView); });
  expect(fireBeforeUnload()).toBe(false);

  mounted.unmount();
});
