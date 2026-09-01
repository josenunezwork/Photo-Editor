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

function compactSource(source: string): string {
  return source.replace(/\s+/g, ' ').trim();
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
    expect(compactSource(dismissWiring)).toBe(
      'onOpenChange={(next) => { if (!next) { setRecoverySessions([]); } }}',
    );
  });

  it('keeps checkpoint deletion behind the explicit discard action', () => {
    const discardCallback = sourceSlice(
      CANVAS_VIEW,
      'discard recovery sessions callback',
      'const discardRecoverySessions = useCallback',
      '// Re-arm the debounced snapshot',
    );
    expect(compactSource(discardCallback)).toBe(
      "const discardRecoverySessions = useCallback(() => { const sessions = recoverySessions; setRecoverySessions([]); for (const session of sessions) void clearRecoverySession(session.tabId ?? 'current'); }, [recoverySessions]);",
    );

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
      'onClick={() => void restoreSessions(recoverySessions)}',
    );
    expect(destructiveAction).toContain('onClick={discardRecoverySessions}');
  });
});
