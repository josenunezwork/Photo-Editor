import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  RECOVERY_REVIEW_COPY,
  recoveryDismissalNote,
  recoveryRestoreOutcome,
  recoveryReviewRestoreSummary,
  recoveryRestoreBatchSummary,
} from './recoverySessionCopy';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
const RECOVERY_DIALOG = readFileSync(fileURLToPath(new URL('./overlay/RecoveryReviewDialog.tsx', import.meta.url)), 'utf8');
const RECOVERY_HOOK = readFileSync(fileURLToPath(new URL('./hooks/useRecoveryReview.ts', import.meta.url)), 'utf8');

function sourceSlice(source: string, label: string, startAnchor: string, endAnchor: string): string {
  const start = source.indexOf(startAnchor);
  expect(start, `${label} declares ${startAnchor}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(end, `${label} bounds ${startAnchor} with ${endAnchor}`).toBeGreaterThan(start);

  return source.slice(start, end);
}

describe('recovery checkpoint review', () => {
  it('closes review state without deleting checkpoints', () => {
    const close = sourceSlice(RECOVERY_HOOK, 'review close handler', 'const close = useCallback', 'const select = useCallback');
    const openChange = sourceSlice(RECOVERY_DIALOG, 'dialog close handler', 'onOpenChange=', ' open={open}');

    expect(openChange).toContain('if (!next) onClose()');
    expect(openChange).not.toContain('onDiscard');
    expect(close).toContain('controllerRef.current.request = null;');
    expect(close).toContain('controllerRef.current.offered = [];');
    expect(close).not.toContain('clearRecoverySession');
    expect(CANVAS_VIEW).toContain('onClose={recoveryReview.close}');
  });

  it('requires a separate exact deletion review and explicit confirmation', () => {
    const review = sourceSlice(RECOVERY_HOOK, 'deletion review', 'const reviewDeletion = useCallback', 'const leaveDeletion = useCallback');
    const confirm = sourceSlice(RECOVERY_HOOK, 'deletion confirmation', 'const confirmDeletion = useCallback', 'const stopRestore = useCallback');

    expect(RECOVERY_DIALOG).toContain('onReviewAllDeletion()');
    expect(RECOVERY_DIALOG).toContain('onReviewDeletion()');
    expect(RECOVERY_DIALOG).toContain('onConfirmDeletion()');
    expect(review).toContain('selectedRecoveryDeletionRow(controller.offered[index]!, row)');
    expect(review).not.toContain('deleteSelectedRecoveryCheckpoints(');
    expect(confirm).toContain('controller.request !== visit');
    expect(confirm).toContain('deletion?.identity !== deletionId');
    expect(confirm).toContain('deleteSelectedRecoveryCheckpoints(deletion.rows)');
    expect(confirm).toContain("rows.filter((row) => row.outcome === 'cleared')");
    expect(confirm).toContain('!cleared.has(checkpointKey(session))');
    expect(RECOVERY_HOOK).not.toContain('clearRecoverySession(');
    expect(RECOVERY_HOOK).not.toContain('discardRecoverySessionCheckpoints(');
    expect(RECOVERY_DIALOG).not.toContain('onDiscard');
  });

  it('renders the current dismissal copy without tying behavior to its sentence', () => {
    expect(RECOVERY_DIALOG).toContain('{recoveryDismissalNote}');
    expect(recoveryDismissalNote).toBeTruthy();
    expect(RECOVERY_DIALOG).toContain('title={deletion ? deleteCopy.title : copy.label}');
    expect(RECOVERY_REVIEW_COPY.label).toBeTruthy();
  });

  it('reports attempted, restored and retained checkpoint counts accurately', () => {
    const deferredRunner = sourceSlice(CANVAS_VIEW, 'deferred recovery cleanup runner', 'const runDeferredRecoveryCleanup = useCallback', 'const autosaveRecovery = useCallback');
    const restore = sourceSlice(CANVAS_VIEW, 'restore callback', 'const restoreSessions = useCallback', 'const recoveryReview = useRecoveryReview');
    expect(deferredRunner).toContain('void clearRecoveryCheckpointAfterCompletedAction(');
    expect(deferredRunner).toContain('entry.witness,');
    expect(restore).toContain('await restoreRecoveryBatch(sessions, async (session) => {');
    expect(restore).toContain('const cleanupWitness = recoveryCheckpointWitnessFromOffer(session);');
    expect(restore).toContain('onPermanentPublication: (publication) => { restoredTabId = publication.tabId; },');
    expect(restore).toContain('if (opened) {');
    expect(restore).toContain('if (cleanupWitness && !keepCheckpoint && restoredTabId) {');
    expect(restore).toContain('deferredRecoveryCleanupRef.current.enqueue(restoredTabId, {');
    expect(restore).toContain('witness: cleanupWitness,');
    expect(restore).toContain("return opened ? 'restored' : 'unconfirmed';");
    expect(restore).toContain('recoveryRestoreBatchSummary(result.statuses)');
    expect(restore).toContain('if (controls.canPresent())');
    expect(restore).toContain('return { retained: result.retained, unattempted: result.unattempted, notice };');

    const none = recoveryRestoreOutcome(0, 2);
    expect(none.tone).toBe('error');
    expect(none.message).toBe('Nothing could be restored. Your recovery copies are still on this device.');

    const partial = recoveryRestoreOutcome(1, 3);
    expect(partial.tone).toBe('info');
    expect(partial.message).toBe('Restored 1 of 3 documents. Undo history starts empty. 2 recovery copies are still waiting in File → Review Recovery Copies…');
    expect(recoveryRestoreOutcome(1, 2).message).toBe('Restored 1 of 2 documents. Undo history starts empty. 1 recovery copy is still waiting in File → Review Recovery Copies…');
    expect(recoveryRestoreOutcome(2, 2).message).toBe('Restored 2 of 2 documents. Undo history starts empty.');
    expect(recoveryReviewRestoreSummary(1, 3, 2).match(/\d+/g)?.map(Number)).toEqual([1, 3, 2]);
    expect(recoveryRestoreBatchSummary(['restored', 'unconfirmed', 'unattempted'])).toBe('1 recovery copy restored, 1 not confirmed, 1 not started.');
    expect(recoveryRestoreBatchSummary(['restored', 'restored'])).toBe('2 recovery copies restored.');
    expect(recoveryRestoreBatchSummary(['skipped', 'restoring', 'waiting'])).toBe('1 recovery copy skipped, 1 restoring, 1 waiting.');
  });
});
