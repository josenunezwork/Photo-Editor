import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { recoveryDismissalNote, recoveryRestoreOutcome } from './recoverySessionCopy';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

function sourceSlice(source: string, label: string, startAnchor: string, endAnchor: string): string {
  const start = source.indexOf(startAnchor);
  expect(start, `${label} declares ${startAnchor}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(end, `${label} bounds ${startAnchor} with ${endAnchor}`).toBeGreaterThan(start);

  return source.slice(start, end);
}

describe('recovery-session dismissal boundary', () => {
  it('dismisses the prompt without deleting uniquely held checkpoints', () => {
    const recoveryDialog = sourceSlice(
      CANVAS_VIEW,
      'recovery dialog',
      '{recoverySessions.length > 0 && recoverySessions[0] && !document ? (',
      '{busyLabel ? (',
    );
    const dismissWiring = sourceSlice(
      recoveryDialog,
      'recovery dialog dismissal',
      'onOpenChange={(next) => {',
      'open',
    );
    expect(dismissWiring).toContain('!recoveryDiscardPendingRef.current');
    expect(dismissWiring).toContain('setRecoverySessions([]);');
    expect(dismissWiring).not.toContain('clearRecoverySession');
    expect(recoveryDialog).toContain('dismissable={!recoveryDiscardPending}');
    expect(recoveryDialog).toContain('showCloseButton={!recoveryDiscardPending}');
  });

  it('awaits explicit discard outcomes, retains failed checkpoints, and fences restore while deletion is pending', () => {
    const discardCallback = sourceSlice(
      CANVAS_VIEW,
      'discard recovery sessions callback',
      'const discardRecoverySessions = useCallback',
      '// Re-arm the debounced snapshot',
    );
    expect(discardCallback).toContain('async () =>');
    expect(discardCallback).toContain('recoveryDiscardPendingRef.current = true;');
    expect(discardCallback).toContain('await discardRecoverySessionCheckpoints(recoverySessions, clearRecoverySession)');
    expect(discardCallback).toContain('setRecoverySessions(result.retained);');
    expect(discardCallback).toContain('setRecoveryDiscardError(');
    expect(discardCallback).toContain('recoveryDiscardPendingRef.current = false;');

    const recoveryDialog = sourceSlice(
      CANVAS_VIEW,
      'recovery dialog',
      '{recoverySessions.length > 0 && recoverySessions[0] && !document ? (',
      '{busyLabel ? (',
    );
    const destructiveAction = sourceSlice(
      recoveryDialog,
      'recovery dialog destructive action',
      '<div className={DIALOG_FOOTER_CLASS}>',
      '</div>\n          </div>\n        </Dialog>',
    );
    expect(destructiveAction).toContain('disabled={recoveryDiscardPending}');
    expect(destructiveAction).toContain('onClick={() => void discardRecoverySessions()}');
    expect(destructiveAction).toContain('if (!recoveryDiscardPendingRef.current) void restoreSessions(recoverySessions);');
    expect(destructiveAction).toContain('role="alert"');
  });

  it('says in the prompt that closing keeps the checkpoints and only Discard does not', () => {
    const recoveryDialog = sourceSlice(
      CANVAS_VIEW,
      'recovery dialog',
      '{recoverySessions.length > 0 && recoverySessions[0] && !document ? (',
      '{busyLabel ? (',
    );

    expect(recoveryDialog).toContain('{recoveryDismissalNote}');
    expect(recoveryDismissalNote).toContain('Discard');
    // Delete vs Remove: the checkpoint's bytes are the only copy, so the
    // sentence must use the destructive verb for the destructive button.
    expect(recoveryDismissalNote).toContain('deletes them');
  });

  it('reports both counts and the fate of every checkpoint that did not open', () => {
    const summary = sourceSlice(
      CANVAS_VIEW,
      'restore summary toast',
      'const restoreSessions = useCallback',
      'const discardRecoverySessions = useCallback',
    );
    // The count of rows offered, not the count that happened to open.
    expect(summary).toContain('recoveryRestoreOutcome(restored, sessions.length)');
    expect(summary).toContain('showToast(outcome.message, outcome.tone);');
    expect(summary).not.toContain('No recovery tabs could be restored.');

    // A checkpoint that did not open goes back on the offer list, so the
    // sentence below can name a surface the user can still reach.
    expect(summary).toContain('const failedSessions: StoredSession[] = [];');
    expect(summary).toContain('setRecoverySessions(failedSessions);');
    // A restored tab's checkpoint is already deleted; re-offering the whole
    // input list would present a row whose bytes are gone.
    expect(summary).not.toContain('setRecoverySessions(sessions)');
    // The push must sit in the failure half, or a successful restore is re-offered.
    expect(summary).toMatch(/if \(opened\) \{[\s\S]*?\} else \{\s*failedSessions\.push\(session\);\s*\}/u);

    const partial = recoveryRestoreOutcome(1, 3);
    expect(partial.tone).toBe('info');
    expect(partial.message).toContain('Recovered 1 of 3 dirty tabs');
    expect(partial.message).toContain('2 checkpoints were kept');
    expect(partial.message).toContain('Restore Previous Tabs offers them again whenever no document is open');
    // The relaunch promise is the defect; it must not come back.
    expect(partial.message).not.toContain('the next time');

    const one = recoveryRestoreOutcome(1, 2);
    expect(one.message).toContain('1 checkpoint was kept, and Restore Previous Tabs offers it again whenever no document is open');

    // Nothing restored keeps today's error tone, and still names the survivors.
    const none = recoveryRestoreOutcome(0, 2);
    expect(none.tone).toBe('error');
    expect(none.message.startsWith('No recovery tabs could be restored.')).toBe(true);
    expect(none.message).toContain('2 checkpoints were kept');

    // A clean sweep claims no survivors.
    const all = recoveryRestoreOutcome(2, 2);
    expect(all.tone).toBe('info');
    expect(all.message).toBe(
      'Recovered 2 of 2 dirty tabs from 8-bit crash checkpoints. Undo history is unavailable and float precision may have been reduced.',
    );
    expect(all.message).not.toContain('kept');
  });
});
