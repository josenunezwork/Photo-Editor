// @vitest-environment jsdom
//
// A recovery copy written after its document was last saved holds unsaved work.
// The startup strip says so; each Review Recovery Checkpoints row says the same,
// so people can tell which copies to restore.
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RecoveryInventoryReadResult, StoredSession } from '@/lib/platform/sessionRecovery';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';

const readRecoveryInventory = vi.fn<() => Promise<RecoveryInventoryReadResult>>();
vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform/sessionRecovery')>(),
  readRecoveryInventory: () => readRecoveryInventory(),
}));

const { useRecoveryReview } = await import('@/ui/canvas/hooks/useRecoveryReview');
const { useEditorStore } = await import('@/state/editorStore');
const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
const { RECOVERY_REVIEW_COPY: copy, RECOVERY_STARTUP_NOTICE_COPY: noticeCopy, recoverySummaryParts } = await import('@/ui/canvas/recoverySessionCopy');
const { RecoveryReviewDialog } = await import('./RecoveryReviewDialog');

const NEWER = 'Has edits made after your last save.';

function tiled(tabId: string, name: string, lastDocumentSaveAt?: number): StoredSession {
  const savedAt = Date.now() - 60_000;
  return {
    tabId, name, savedAt, width: 10, height: 10, layerCount: 1,
    kind: 'tiled-v2', checkpointId: 'cp-' + tabId, tileDocumentId: 'recovery-v2/' + tabId,
    ...(lastDocumentSaveAt !== undefined ? { lastDocumentSaveAt } : {}),
  } as unknown as StoredSession;
}

function row(key: string, extra: Partial<RecoveryReviewRow> = {}): RecoveryReviewRow {
  return { key, summary: key + ' · 10 × 10 · 1 layer', age: '1 min ago', mayMissLatestEdits: false, newerThanSave: false, selected: false, refreshIdentity: null, ...extra };
}

function renderRows(rows: RecoveryReviewRow[]) {
  const noop = vi.fn();
  render(<TooltipProvider><RecoveryReviewDialog
    inventory="read" notice={copy.inventoryRead} open phase="ready" rows={rows}
    onClose={noop} onConfirmDeletion={noop} onLeaveDeletion={noop} onRefresh={noop} onRestore={noop} onRestoreSelected={noop}
    onReviewAllDeletion={noop} onReviewDeletion={noop} onSelectionChange={noop} onStopRestore={noop}
  /></TooltipProvider>);
  return screen.getByRole('dialog', { name: copy.label });
}

describe('review rows say which copies are newer than the saved photo', () => {
  beforeEach(() => {
    readRecoveryInventory.mockReset();
    window.sessionStorage.clear();
    useEditorStore.setState({ document: null, hubOpen: true });
    useDocumentTabsStore.getState().publish([], null);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('flags only the row written after its document was saved', async () => {
    const saved = Date.now() - 120_000;
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [
      tiled('after-save', 'After save', saved),
      tiled('no-save', 'Never saved'),
      tiled('save-later', 'Saved later', Date.now()),
    ] });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(() => Promise.resolve({ retained: [], unattempted: [], notice: null }))));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice?.message).toContain(noticeCopy.newerCopies);
    act(() => { result.current.startupNotice!.onDismiss(); });
    await act(async () => { await result.current.review(); });
    expect(result.current.rows.map((candidate) => [candidate.summary.split(' · ')[0], candidate.newerThanSave])).toEqual([
      ['After save', true], ['Never saved', false], ['Saved later', false],
    ]);
  });

  it('shows the note on the flagged row and in its checkbox name, nowhere else', () => {
    const dialog = renderRows([row('Poster', { newerThanSave: true }), row('Flyer')]);
    const items = within(dialog).getByRole('list', { name: copy.identities }).querySelectorAll('li');
    expect(items[0]!.textContent).toContain('Autosaved 1 min ago · 10 × 10 · 1 layer' + NEWER);
    expect(within(items[0]! as HTMLElement).getByText('Poster')).toBeTruthy();
    expect(within(items[0]! as HTMLElement).getByText(NEWER).parentElement?.querySelector('svg.text-warn')).toBeNull();
    expect(items[1]!.textContent).not.toContain(NEWER);
    expect(within(dialog).getByRole('checkbox', { name: copy.selectionLabel('Poster · 10 × 10 · 1 layer', '1 min ago', false, true) }).getAttribute('aria-label'))
      .toBe('Select recovery copy: Poster · 10 × 10 · 1 layer · Autosaved 1 min ago. ' + NEWER);
  });

  it('keeps the older-copy warning after the note when both hold', () => {
    expect(copy.autosave('1 min ago', true, true)).toBe('Autosaved 1 min ago. ' + NEWER + ' This copy may be missing your latest edits.');
    expect(copy.autosave('1 min ago')).toBe('Autosaved 1 min ago');
    const dialog = renderRows([row('Poster', { newerThanSave: true, mayMissLatestEdits: true })]);
    const newer = within(dialog).getByText(NEWER);
    const older = within(dialog).getByText('This copy may be missing your latest edits.');
    expect(newer.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The warning is a shape beside readable text; the note about a newer copy has none.
    expect(older.parentElement?.querySelector('svg.text-warn')).not.toBeNull();
    expect(newer.parentElement?.querySelector('svg.text-warn')).toBeNull();
  });

  it('leads each row with the name, keeping a name that itself contains a separator whole', () => {
    expect(recoverySummaryParts('Poster · final · 10 × 20 · 3 layers')).toEqual({ name: 'Poster · final', size: '10 × 20 · 3 layers' });
    expect(recoverySummaryParts('Poster')).toEqual({ name: 'Poster', size: '' });
  });
});
