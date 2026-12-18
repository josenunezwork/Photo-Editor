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

const made = vi.hoisted(() => ({ view: null as unknown, calls: [] as string[] }));
vi.mock('./useAskSetController', () => ({
  useAskSetController: () => {
    const [shown, setShown] = useState(made.view as { readonly tiles: readonly AskSetTileView[] });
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
      startEngine: async (key: string) => {
        made.calls.push(`start:${key}`);
        setShown(now => ({ ...now, engineStarted: true }));
        tiles(tile => (tile.status === 'needs-engine' && !tile.skipped ? { ...tile, engineTaskOpen: true } : tile));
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
const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: refIds.map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
};

function tile(refId: string, ordinal: number): AskSetTileView {
  return {
    id: `tile-${refId}`, ordinal, name: refId, projectId: 'project', projectRefId: refId, tabId: null, status: 'needs-engine',
    beforeUrl: null, afterUrl: null, checked: false, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
    matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false,
  } as AskSetTileView;
}

const view = {
  open: true, onGrid: false,
  intent: {
    originalText: 'remove the price sticker', summaryLabel: 'Remove the price sticker', scope: 'auto', subjectFilter: 'product',
    backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: 'remove the price sticker',
  },
  scope: 'project', projectId: 'project', projectName: 'Photos', hasProject: true, hasSelection: false, hasMultipleTabs: false,
  fidelity: 'editable', preparing: false, preparedCount: 3, keepingAll: false, keepProgress: null, firstPreviewMs: null,
  allPreviewsMs: null, tiles: refIds.map((refId, index) => tile(refId, index + 1)), inspection: null,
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

it('sends nothing before Approve, then the first photo only, and ignores Skip / Include while the run holds the set', async () => {
  render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  expect(made.calls).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await settle();
  expect(made.calls.filter(call => call.startsWith('start:'))).toEqual(['start:consent-key']);
  expect(made.calls.filter(call => call.startsWith('toggle:'))).toHaveLength(2);

  const before = made.calls.length;
  const include = screen.getAllByRole('button', { name: new RegExp(`^${COPY.includeOne} #`) });
  expect(include).toHaveLength(2);
  for (const button of include) fireEvent.click(button);
  await settle();
  expect(made.calls.slice(before)).toEqual([]);
});
