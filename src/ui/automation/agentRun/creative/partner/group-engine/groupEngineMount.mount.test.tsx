// @vitest-environment jsdom
// Mount test (ps-m6-driver): red until the integrator applies mount notes A (AskSetRuntime) and B
// (AskSetReviewSurface). While a consent repeat governs the set, the set's own "Run with Image Engine…" is not drawn
// and the group card is, so there is one approval.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';

const made = vi.hoisted(() => ({ view: null as unknown, calls: [] as string[] }));
vi.mock('@/ui/automation/agentRun/creative/partner/useAskSetController', () => ({
  useAskSetController: () => ({
    view: made.view,
    repeatKeptFix: async () => ({ count: 3, needsConsent: true }),
    startSetDraft: async () => undefined,
    retire: () => undefined,
    toggleSkipTile: (id: string) => { made.calls.push(`toggle:${id}`); },
    startEngine: async (key: string) => { made.calls.push(`start:${key}`); },
    stop: () => { made.calls.push('stop'); },
    inspectTile100: async () => undefined,
    toggleChecked: () => undefined,
    keepTile: async () => undefined,
    keepAll: async () => undefined,
    retryTile: () => undefined,
    sendTileToEngine: () => true,
    undoTile: async () => undefined,
    fixTileAtPoint: async () => undefined,
    closeInspection: () => undefined,
    changeScope: () => undefined,
    setFidelity: () => undefined,
    close: () => undefined,
    authorizeEngineWholePhoto: async () => undefined,
    answerEngineQuestion: async () => undefined,
    markEnginePreviewPresented: () => undefined,
  }),
}));
vi.mock('@/ui/automation/agentRun/creative/partner/askSetProgress', async importOriginal => ({ ...await importOriginal<typeof import('@/ui/automation/agentRun/creative/partner/askSetProgress')>(), askSetProgress: () => '' }));
vi.mock('@/ui/projects/catalogue-flow/useObjectModelDownload', () => ({ useObjectModelDownload: () => null }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => null,
}));
// The card's own markup is ps-m6-ui's; this test only proves the runtime draws it in place of the set's prompt.
vi.mock('./GroupEngineCard', async importOriginal => ({
  ...await importOriginal<typeof import('./GroupEngineCard')>(),
  GroupEngineCard: (props: { readonly view: { readonly members: readonly unknown[] }; readonly onNotNow: () => void }) =>
    <div data-testid="group-engine-card"><span data-testid="group-engine-members">{props.view.members.length}</span><button type="button" onClick={props.onNotNow}>Not Now</button></div>,
}));

const { AskSetRuntime } = await import('@/ui/automation/agentRun/creative/partner/AskSetRuntime');

const PROJECT = 'project';
const refIds = ['photo-2', 'photo-3', 'photo-4'];
const project: LibraryProject = {
  id: PROJECT, name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: refIds.map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
};

function tile(refId: string, ordinal: number): AskSetTileView {
  return {
    id: `tile-${refId}`, ordinal, name: refId, projectId: PROJECT, projectRefId: refId, tabId: null, status: 'needs-engine',
    beforeUrl: null, afterUrl: null, checked: false, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
    matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false,
  };
}

const view = {
  open: true, onGrid: false,
  intent: {
    originalText: 'remove the price sticker', summaryLabel: 'Remove the price sticker', scope: 'auto', subjectFilter: 'product',
    backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: 'remove the price sticker',
  },
  scope: 'project', projectId: PROJECT, projectName: 'Photos', hasProject: true, hasSelection: false, hasMultipleTabs: false,
  fidelity: 'editable', preparing: false, preparedCount: 3, keepingAll: false, keepProgress: null, firstPreviewMs: null,
  allPreviewsMs: null, tiles: refIds.map((refId, index) => tile(refId, index + 1)), inspection: null,
  engineRunning: false, engineStarted: false, engineSpend: null,
} as unknown as AskSetSessionView;

const plan: AskProjectRepeatPlan = { kind: 'needs-consent', needsConsent: true, projectId: PROJECT, jobId: 'job-1',
  reason: 'overlay-text', words: 'remove the price sticker', refIds, count: 3, total: 120_000 };

const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: 'consent-key',
};

beforeEach(() => {
  made.view = view;
  made.calls = [];
  useLibraryStore.setState({ projects: [project], hubProjectId: PROJECT });
});

afterEach(cleanup);

it('a consent repeat draws the group card and not the set\'s own Run with Image Engine prompt', async () => {
  render(<AskSetRuntime request={{ id: 1, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine })).toBeNull();
  expect(screen.getByTestId('group-engine-members').textContent).toBe('3');
  expect(made.calls).toEqual([]);
});

it('after Not Now the set\'s own all-at-once prompt stays hidden for that group: the group card was the one approval', async () => {
  render(<AskSetRuntime request={{ id: 3, repeat: plan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByTestId('group-engine-card')).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine })).toBeNull();
  expect(made.calls).toEqual([]);
});

it('a plain repeat on the device keeps the set\'s own prompt and draws no group card', async () => {
  const devicePlan: AskProjectRepeatPlan = { kind: 'set', needsConsent: false, projectId: PROJECT, jobId: 'job-1',
    reason: 'overlay-text', words: 'remove the price sticker', refIds, count: 3 };
  render(<AskSetRuntime request={{ id: 2, repeat: devicePlan }} actions={null} visible inline engineCost={engineCost} onReply={vi.fn()}
    bind={vi.fn()} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine })).not.toBeNull();
  expect(screen.queryByTestId('group-engine-card')).toBeNull();
});
