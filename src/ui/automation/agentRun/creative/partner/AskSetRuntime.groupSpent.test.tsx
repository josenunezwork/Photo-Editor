// @vitest-environment jsdom
// When the set already had spend before a group was approved, the group card and the set's spend line directly below
// it must not show two different spent figures on the same screen.
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';
import type { AskSetEngineCostSummary } from './AskSetReviewSurface';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

const made = vi.hoisted(() => ({ view: null as unknown, left: 900_000 }));
vi.mock('./useAskSetController', () => ({
  useAskSetController: () => {
    const [shown, setShown] = useState(made.view as AskSetSessionView);
    return {
      view: shown,
      repeatKeptFix: async () => ({ count: 2, needsConsent: true }),
      startSetDraft: async () => undefined,
      retire: () => undefined,
      toggleSkipTile: () => undefined,
      enginePress: () => () => null,
      startEngine: async (_key: string, onlyTileIds?: ReadonlySet<string>) => {
        const ids = [...(onlyTileIds ?? [])];
        setShown(now => ({
          ...now,
          engineStarted: true,
          engineRunning: false,
          engineSpend: {
            assignmentId: 'a', allowanceMicros: 0, settledMicros: 100_000, heldMicros: 0,
            unconfirmedMicros: 0, unmatchedMicros: 0, remainingMicros: made.left, calls: [],
          },
          tiles: now.tiles.map(tile => (ids.includes(tile.id)
            ? { ...tile, status: 'ready', engineDraft: true, afterUrl: 'blob:first-after' } : tile)),
        }));
      },
      stop: () => { setShown(now => ({ ...now, engineRunning: false })); },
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

const { AskSetRuntime } = await import('./AskSetRuntime');

const refIds = ['photo-1', 'photo-2'];
const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: refIds.map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
};

const tile = (refId: string, ordinal: number): AskSetTileView => ({
  id: `tile-${refId}`, ordinal, name: refId, projectId: 'project', projectRefId: refId, tabId: null, status: 'needs-engine',
  beforeUrl: null, afterUrl: null, checked: false, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
  matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false,
}) as AskSetTileView;

const initialView = {
  open: true, onGrid: false,
  intent: {
    originalText: 'remove the price sticker', summaryLabel: 'Remove the price sticker', scope: 'auto', subjectFilter: 'product',
    backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: 'remove the price sticker',
  },
  scope: 'project', projectId: 'project', projectName: 'Photos', hasProject: true, hasSelection: false, hasMultipleTabs: false,
  fidelity: 'editable', preparing: false, preparedCount: 2, keepingAll: false, keepProgress: null, firstPreviewMs: null,
  allPreviewsMs: null, tiles: refIds.map((refId, index) => tile(refId, index + 1)), inspection: null,
  engineRunning: false, engineStarted: false,
  // Earlier spend on the same set assignment before this group is approved.
  engineSpend: {
    assignmentId: 'a', allowanceMicros: 0, settledMicros: 30_000, heldMicros: 0,
    unconfirmedMicros: 0, unmatchedMicros: 0, remainingMicros: 970_000, calls: [],
  },
} as unknown as AskSetSessionView;

const plan: AskProjectRepeatPlan = { kind: 'needs-consent', needsConsent: true, projectId: 'project', jobId: 'job-1',
  reason: 'overlay-text', words: 'remove the price sticker', refIds, count: 2, total: 80_000 };

const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: 'consent-key',
};

beforeEach(() => {
  made.view = initialView;
  made.left = 900_000;
  useLibraryStore.setState({ projects: [project], hubProjectId: 'project' });
});

afterEach(cleanup);

async function settle() {
  for (let i = 0; i < 20; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

it('shows only the set spend line, not a conflicting group spent sentence, when prior spend exists', async () => {
  const { container } = render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={engineCost}
    onReply={vi.fn()} bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();

  fireEvent.click(screen.getByRole('button', { name: 'Try It on the First Photo' }));
  await settle();
  fireEvent.load(container.querySelector('img[src="blob:first-after"]')!);
  await settle();
  await passSwapHold();
  fireEvent.click(screen.getByRole('button', { name: 'Send the Other One' }));
  await settle();

  const card = container.querySelector('[data-group-engine-card="done"]')!;
  const spendLine = container.querySelector('[data-ask-set-engine-cost]')!;
  expect(card).not.toBeNull();
  expect(spendLine.textContent).toContain('Spent $0.10');
  // The group's share ($0.07) must not be printed alongside the set's total ($0.10).
  expect(card.textContent).not.toMatch(/spent/i);
  expect(card.textContent).not.toContain('$0.07');
});

it.each([
  ['replay', true],
  ['connected', false],
] as const)('marks the group card and the set spend line as the stand-in only for the replay engine (%s)', async (connectionState, standIn) => {
  const { container } = render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={{ ...engineCost, connectionState }}
    onReply={vi.fn()} bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  // Offered, before anything is sent: the card already says what it is talking to.
  expect(Boolean(container.querySelector('[data-group-engine-card="offered"] [data-group-engine-stand-in]'))).toBe(standIn);
  fireEvent.click(screen.getByRole('button', { name: 'Try It on the First Photo' }));
  await settle();
  fireEvent.load(container.querySelector('img[src="blob:first-after"]')!);
  await settle();
  await passSwapHold();
  fireEvent.click(screen.getByRole('button', { name: 'Send the Other One' }));
  await settle();
  expect(Boolean(container.querySelector('[data-group-engine-card="done"] [data-group-engine-stand-in]'))).toBe(standIn);
  const spendLine = [...container.querySelectorAll('[data-ask-set-engine-cost] [role="status"]')].map(node => node.textContent ?? '').find(text => text.includes('Spent'));
  // A real engine's line is unchanged, word for word.
  expect(spendLine).toBe(standIn
    ? 'Stand-in engine, nothing is charged · Reserved $0.00 · Spent $0.10 · Remaining $0.90'
    : 'Reserved $0.00 · Spent $0.10 · Remaining $0.90');
});

it.each([true, false])('with nothing left, the way to a higher limit opens the photo that goes next where the page has none chosen (%s)', async unchosen => {
  made.left = 0;
  const onOpenEngine = vi.fn();
  const { container } = render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={{ ...engineCost, onOpenEngine, needsPhotoChoice: () => unchosen }}
    onReply={vi.fn()} bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Try It on the First Photo' }));
  await settle();
  const after = container.querySelector('img[src="blob:first-after"]')!;
  fireEvent.load(after);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Review and Send…' }));
  const next = refIds.find(refId => refId !== after.getAttribute('alt'))!;
  expect(onOpenEngine.mock.calls).toEqual([['remove the price sticker', ...(unchosen ? [next] : [])]]);
});
