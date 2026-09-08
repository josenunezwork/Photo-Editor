import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');

function callbackBody(name: string, endMarker: string): string {
  const start = source.indexOf(name);
  const end = source.indexOf(endMarker, start);
  expect(start, `${name} must exist`).toBeGreaterThanOrEqual(0);
  expect(end, `${endMarker} must follow ${name}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('CanvasView displayed-frame terminal protocol', () => {
  it('detaches proof, capture, and waiters before settling terminal callbacks', () => {
    const revoke = callbackBody('const revokeAllDisplayedTransientFrames = useCallback', '/**\n   * CR3 — called');
    const proof = revoke.indexOf('presentedTransientFrameRef.current = null');
    const capture = revoke.indexOf('pendingDisplayedFrameCaptureRef.current = null');
    const waiters = revoke.indexOf('presentedTransientFrameWaitersRef.current = []');
    const settleCapture = revoke.indexOf('pending.settle(null)');
    const settleWaiter = revoke.indexOf('waiter.settle(null)');
    expect(proof).toBeGreaterThanOrEqual(0);
    expect(capture).toBeGreaterThan(proof);
    expect(waiters).toBeGreaterThan(capture);
    expect(settleCapture).toBeGreaterThan(waiters);
    expect(settleWaiter).toBeGreaterThan(waiters);
  });

  it('revokes every terminal renderer path before clearing its lease or notifying', () => {
    const contextLoss = callbackBody('const handleContextLost =', 'const handleContextRestored =');
    const initializationFailure = callbackBody('} catch (error) {\n      renderHaltedRef.current = true;', '\n\n    return () => {');
    const cleanup = callbackBody('return () => {\n      renderHaltedRef.current = true;', '\n    };\n  // eslint-disable-next-line react-hooks/exhaustive-deps');
    const renderFailure = callbackBody('} catch (error) {\n          renderHaltedRef.current = true;', '\n        }\n      }');
    const generationCleanup = callbackBody('useEffect(() => () => {\n    renderHaltedRef.current = true;', '\n\n  // Dispose the GPU backup');

    for (const terminal of [contextLoss, initializationFailure, cleanup, renderFailure, generationCleanup]) {
      expect(terminal.indexOf('renderHaltedRef.current = true')).toBeGreaterThanOrEqual(0);
      expect(terminal.indexOf('revokeAllDisplayedTransientFrames()')).toBeGreaterThan(
        terminal.indexOf('renderHaltedRef.current = true'),
      );
      expect(terminal.indexOf("clearActiveTransientDocumentPreview('renderer-unavailable')")).toBeGreaterThan(
        terminal.indexOf('revokeAllDisplayedTransientFrames()'),
      );
    }
  });

  it('mints a proof only while the exact preview and renderer remain healthy after render', () => {
    const render = callbackBody('const presentedPreview = transientDocumentPreviewRef.current;', '\n            }\n          } else {');
    const guard = render.indexOf('if (\n                presenting');
    expect(guard).toBeGreaterThan(render.indexOf('compositor.render('));
    for (const predicate of [
      'transientDocumentPreviewRef.current === presenting',
      'compositorRef.current === compositor',
      '!renderHaltedRef.current',
      '!compositor.isContextLost()',
    ]) expect(render.indexOf(predicate)).toBeGreaterThan(guard);
    expect(render.indexOf('notePresentedTransientFrame(presenting, renderDocument, compositor)')).toBeGreaterThan(guard);
  });
});
