import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  RECOVERY_REVIEW_COPY,
  recoveryDismissalNote,
  recoveryRestoreOutcome,
  recoveryReviewRestoreSummary,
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

  it('discards only after the explicit Discard action and retains failed rows for retry', () => {
    const run = sourceSlice(RECOVERY_HOOK, 'review action handler', 'const run = useCallback(async (kind: ' + "'restore'", '}, [eligible]);');
    const discard = sourceSlice(run, 'discard branch', '} else {\n        const result = await discardRecoverySessionCheckpoints', '\n      }\n      publishRetained');

    expect(RECOVERY_DIALOG).toContain('onClick={onDiscard}');
    expect(RECOVERY_DIALOG).toContain('onOpenChange={(next) => { if (!next) onClose(); }}');
    expect(discard).toContain('tabIsOpen(tabId) ? Promise.resolve(false) : clearRecoverySession(tabId)');
    expect(discard).toContain('retained = result.retained.filter');
    expect(run).toContain('catch {\n      publishRetained(sessions, RECOVERY_REVIEW_FAILURE);');
  });

  it('explains the current close behavior in the review copy', () => {
    expect(RECOVERY_DIALOG).toContain('{recoveryDismissalNote}');
    expect(recoveryDismissalNote).toContain('leaves undecided checkpoints on this device');
    expect(recoveryDismissalNote).toContain('does not stop a Restore or Discard that has already started');
    expect(recoveryDismissalNote).not.toContain('deletes them');
    expect(RECOVERY_REVIEW_COPY.label).toBe('Review Recovery Checkpoints');
  });

  it('reports attempted, restored and retained checkpoint counts accurately', () => {
    const restore = sourceSlice(CANVAS_VIEW, 'restore callback', 'const restoreSessions = useCallback', 'const recoveryReview = useRecoveryReview');
    expect(restore).toContain('const failedSessions: StoredSession[] = [];');
    expect(restore).toContain('if (opened) {');
    expect(restore).toContain('void clearRecoveryCheckpointAfterCompletedAction(');
    expect(restore).toContain('failedSessions.push(session);');
    expect(restore).toContain('recoveryRestoreOutcome(restored, attempted)');
    expect(restore).toContain('return { retained: failedSessions, notice: recoveryReviewRestoreSummary(restored, attempted, failedSessions.length) };');

    const none = recoveryRestoreOutcome(0, 2);
    expect(none.tone).toBe('error');
    expect(none.message).toContain('No recovery tabs could be restored.');
    expect(none.message).toContain('2 checkpoints were kept');

    const partial = recoveryRestoreOutcome(1, 3);
    expect(partial.tone).toBe('info');
    expect(partial.message).toContain('Recovered 1 of 3 dirty tabs');
    expect(partial.message).toContain('2 checkpoints were kept');
    expect(recoveryReviewRestoreSummary(1, 3, 2)).toBe('Restored 1 of 3 recovery checkpoints. 2 checkpoints remain available to retry.');
  });
});
