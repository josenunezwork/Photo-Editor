// @vitest-environment jsdom
// After a group run stops mid-way (5 photos: 2 came back, 1 stopped while with the engine, 2 never sent):
// - came-back tiles never say their task stopped and wrap instead of truncating;
// - the stopped-in-flight tile says "Stopped", unsent tiles say "Not sent" (the card above says the rest);
// - the stopped card's "Send the Other N" goes back to a new offer for the unsent photos only, cost and
//   recipients shown again, and nothing is sent until that offer's own Try It;
// - the set header counts stopped and not sent honestly instead of "waiting for the image engine",
//   while remaining unchanged while the run is live.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetEngineCostSummary } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

const STOPPED_DRAFT_RETAINED = 'The task stopped. The previous draft is ready to keep.';

const made = vi.hoisted(() => ({
  view: null as unknown,
  batch: 0,
  firstIds: [] as string[],
  restIds: [] as string[],
  sends: [] as string[][],
  setView: null as null | ((change: (now: AskSetSessionView) => AskSetSessionView) => void),
}));

vi.mock('./useAskSetController', () => ({
  useAskSetController: () => {
    const [shown, setShown] = useState(made.view as AskSetSessionView);
    made.setView = setShown;
    return {
      view: shown,
      repeatKeptFix: async () => ({ count: 5, needsConsent: true }),
      startSetDraft: async () => undefined,
      retire: () => undefined,
      toggleSkipTile: (id: string) => {
        setShown(now => ({ ...now, tiles: now.tiles.map(tile => (tile.id === id ? { ...tile, skipped: !tile.skipped } : tile)) }));
      },
      startEngine: async (_key: string, onlyTileIds?: ReadonlySet<string>) => {
        const ids = [...(onlyTileIds ?? [])];
        made.sends.push(ids);
        made.batch += 1;
        if (made.batch === 1) {
          made.firstIds = ids;
          setShown(now => ({
            ...now,
            engineStarted: true,
            engineRunning: false,
            tiles: now.tiles.map(tile => (ids.includes(tile.id)
              ? { ...tile, status: 'ready', engineDraft: true, engineTaskOpen: true, afterUrl: 'blob:first-after', note: 'Removed the sticker.' }
              : tile)),
          }));
          return;
        }
        made.restIds = ids;
        setShown(now => ({
          ...now,
          engineStarted: true,
          engineRunning: true,
          tiles: now.tiles.map(tile => (ids.includes(tile.id)
            ? { ...tile, engineTaskOpen: true }
            : tile)),
        }));
        await new Promise(() => undefined);
      },
      stop: () => {
        // Mirror what useAskSetController + generalImageTaskController do on Stop:
        // - the 2 photos that came back keep their result but get the stoppedDraftRetained summary;
        // - the 1 photo still in flight with no candidate is released back to needs-engine with noteWaitingForEngine;
        // - the 2 never-sent photos remain needs-engine with noteWaitingForEngine.
        const secondCameBack = made.restIds[0];
        const stoppedInFlight = made.restIds[1];
        setShown(now => ({
          ...now,
          engineRunning: false,
          engineStarted: false,
          tiles: now.tiles.map(tile => {
            if (made.firstIds.includes(tile.id)) {
              return { ...tile, status: 'ready', engineDraft: true, afterUrl: 'blob:first-after', note: STOPPED_DRAFT_RETAINED };
            }
            if (tile.id === secondCameBack) {
              return { ...tile, status: 'ready', engineDraft: true, afterUrl: 'blob:second-after', note: STOPPED_DRAFT_RETAINED };
            }
            if (tile.id === stoppedInFlight) {
              return { ...tile, status: 'needs-engine', engineTaskOpen: false, afterUrl: null, note: COPY.noteWaitingForEngine };
            }
            return tile;
          }),
        }));
      },
      inspectTile100: async () => undefined,
      toggleChecked: () => undefined, keepTile: async () => undefined, keepAll: async () => undefined, retryTile: () => undefined,
      sendTileToEngine: () => true, undoTile: async () => undefined, fixTileAtPoint: async () => undefined,
      closeInspection: () => undefined, changeScope: () => undefined, setFidelity: () => undefined, close: () => undefined,
      authorizeEngineWholePhoto: async () => undefined, answerEngineQuestion: async () => undefined,
      markEnginePreviewPresented: () => undefined,
    };
  },
}));
vi.mock('@/ui/projects/catalogue-flow/useObjectModelDownload', () => ({ useObjectModelDownload: () => null }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({ GeneralImageConnectionStatus: () => null }));

const { AskSetRuntime } = await import('./AskSetRuntime');

const refIds = ['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5'];
const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: refIds.map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
};

const tile = (refId: string, ordinal: number): AskSetTileView => ({
  id: `tile-${refId}`, ordinal, name: refId, projectId: 'project', projectRefId: refId, tabId: null, status: 'needs-engine',
  beforeUrl: null, afterUrl: null, checked: false, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
  matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: COPY.noteWaitingForEngine, busyAction: null, canUndo: false,
}) as AskSetTileView;

const initialView = {
  open: true, onGrid: false,
  intent: {
    originalText: 'remove the price sticker', summaryLabel: 'Remove the price sticker', scope: 'auto', subjectFilter: 'product',
    backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: 'remove the price sticker',
  },
  scope: 'project', projectId: 'project', projectName: 'Photos', hasProject: true, hasSelection: false, hasMultipleTabs: false,
  fidelity: 'editable', preparing: false, preparedCount: 5, keepingAll: false, keepProgress: null, firstPreviewMs: null,
  allPreviewsMs: null, tiles: refIds.map((refId, index) => tile(refId, index + 1)), inspection: null,
  engineRunning: false, engineStarted: false, engineSpend: null,
} as unknown as AskSetSessionView;

const plan: AskProjectRepeatPlan = { kind: 'needs-consent', needsConsent: true, projectId: 'project', jobId: 'job-1',
  reason: 'overlay-text', words: 'remove the price sticker', refIds, count: 5, total: 200_000 };

const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: 'consent-key',
};

beforeEach(() => {
  made.view = initialView;
  made.batch = 0;
  made.firstIds = [];
  made.restIds = [];
  made.sends = [];
  made.setView = null;
  useLibraryStore.setState({ projects: [project], hubProjectId: 'project' });
});

afterEach(cleanup);

async function settle() {
  for (let i = 0; i < 20; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

const ordinalOf = (tileId: string) => refIds.findIndex(id => `tile-${id}` === tileId) + 1;

it('shows honest result, stopped and not-sent notes and header counts after Stop while keeping the live header unchanged', async () => {
  const onStatusChange = vi.fn();
  const { container } = render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={engineCost}
    onReply={vi.fn()} bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={onStatusChange} onScopeLabelChange={vi.fn()} />);
  await settle();

  // Approve -> first photo comes back -> release next 2 (live run).
  fireEvent.click(screen.getByRole('button', { name: 'Try It on 5' }));
  await settle();
  fireEvent.load(container.querySelector('img[src="blob:first-after"]')!);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Send the Other 4' }));
  await settle();

  const header = () => container.querySelector('header [role="status"]')!.textContent;
  // While the run is live, the header stays unchanged: the full honest line is the screen-reader text
  // (and the tooltip); the visible line is the short one.
  const statusEl = () => container.querySelector('header [role="status"]')!;
  expect(statusEl().querySelector('.sr-only')!.textContent).toBe('1 draft · 0 selected to keep · 4 still with the image engine');
  expect(statusEl().querySelector('[aria-hidden="true"]')!.textContent).toBe('1 ready');

  // Stop mid-way: 2 came back, 1 stopped while with the engine, 2 never sent.
  fireEvent.click(screen.getByRole('button', { name: 'Stop the Rest' }));
  await settle();

  const cameBackOrdinals = [made.firstIds[0]!, made.restIds[0]!].map(ordinalOf);
  const stoppedOrdinal = ordinalOf(made.restIds[1]!);
  const notSentOrdinals = refIds
    .map(id => `tile-${id}`)
    .filter(id => !made.firstIds.includes(id) && !made.restIds.includes(id))
    .map(ordinalOf);

  // Header count after Stop is honest (and matches onStatusChange).
  expect(statusEl().querySelector('.sr-only')!.textContent).toBe('2 drafts · 0 selected to keep · 1 stopped · 2 not sent');
  expect(statusEl().querySelector('[aria-hidden="true"]')!.textContent).toBe('2 ready · 3 need you');
  expect(header()).not.toContain('waiting for the image engine');
  expect(onStatusChange).toHaveBeenLastCalledWith('2 drafts · 0 selected to keep · 1 stopped · 2 not sent', false);

  // Both came-back tiles read as ready results (not stopped) and wrap instead of truncating.
  for (const ordinal of cameBackOrdinals) {
    const note = container.querySelector(`[data-ask-set-note="${ordinal}"]`)!;
    expect(note.textContent).toBe('Made by the image engine. Look at it, then Keep.');
    expect(note.textContent).not.toMatch(/task stopped/i);
    expect(note.classList.contains('truncate')).toBe(false);
    expect(note.classList.contains('whitespace-normal')).toBe(true);
  }

  // The photo stopped while with the engine says so, and wraps.
  const stoppedNote = container.querySelector(`[data-ask-set-note="${stoppedOrdinal}"]`)!;
  expect(stoppedNote.textContent).toBe('Stopped');
  expect(stoppedNote.classList.contains('truncate')).toBe(false);
  expect(stoppedNote.classList.contains('whitespace-normal')).toBe(true);

  // The 2 photos never sent say so, and wrap.
  for (const ordinal of notSentOrdinals) {
    const note = container.querySelector(`[data-ask-set-note="${ordinal}"]`)!;
    expect(note.textContent).toBe('Not sent');
    expect(note.classList.contains('truncate')).toBe(false);
    expect(note.classList.contains('whitespace-normal')).toBe(true);
  }
});

it('offers the stopped group\'s unsent photos again through a new approval that shows the cost and recipients', async () => {
  const { container } = render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={engineCost}
    onReply={vi.fn()} bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Try It on 5' }));
  await settle();
  fireEvent.load(container.querySelector('img[src="blob:first-after"]')!);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Send the Other 4' }));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Stop the Rest' }));
  await settle();

  const stoppedTile = made.restIds[1]!;
  const unsent = refIds.map(id => `tile-${id}`).filter(id => !made.firstIds.includes(id) && !made.restIds.includes(id));
  expect(unsent).toHaveLength(2);
  const sendsBefore = made.sends.length;

  // The stopped card's one filled button names the photos never sent; Open the First stays beside it.
  const send = screen.getByRole('button', { name: 'Send the Other 2' });
  expect(send.closest('[data-group-engine-card="stopped"]')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Open the First' })).toBeTruthy();
  fireEvent.click(send);
  await settle();

  // Back to an offer: nothing sent yet, cost and recipients shown again for the 2 unsent photos only.
  expect(made.sends.length).toBe(sendsBefore);
  const offer = container.querySelector('[data-group-engine-card="offered"]')!;
  expect(offer).not.toBeNull();
  expect(offer.textContent).toContain('Try the same on these 2 photos?');
  expect(offer.textContent).toContain('Goes to: Engine / model.');
  expect(offer.textContent).toMatch(/Up to .+ for all 2\./);

  // Its own Try It is a new approval; the first send goes to one of the unsent photos, never the stopped one.
  fireEvent.click(screen.getByRole('button', { name: 'Try It on 2' }));
  await settle();
  expect(made.sends.length).toBe(sendsBefore + 1);
  const resent = made.sends[made.sends.length - 1]!;
  expect(resent).toHaveLength(1);
  expect(unsent).toContain(resent[0]);
  expect(resent).not.toContain(stoppedTile);
});
