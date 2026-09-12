import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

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
});
