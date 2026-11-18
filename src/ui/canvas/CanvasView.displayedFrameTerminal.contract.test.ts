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
    const initialize = callbackBody('const initialize = ({ Compositor }', 'initializeRendererRef.current = initialize;');
    const initializationFailure = initialize.slice(initialize.lastIndexOf('} catch (error) {'));
    // The compositor effect's dependency array closes this slice. It listed no
    // marker of its own while an exhaustive-deps directive sat on that line;
    // `canvasGeneration` is the first dependency and belongs to the effect.
    // Releasing the lazy renderer's initializer handle comes first; it is not a lease or a notification.
    const cleanup = callbackBody('return () => {\n      if (initializeRendererRef.current === initialize) initializeRendererRef.current = null;\n      renderHaltedRef.current = true;', '\n    };\n  }, [canvasGeneration,');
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
    const health = render.indexOf('const rendererHealthy = compositorRef.current === compositor');
    expect(guard).toBeGreaterThan(render.indexOf('compositor.render('));
    for (const predicate of [
      'transientDocumentPreviewRef.current === presenting',
      'isCompositeChannelView(latest.channelView)',
    ]) expect(render.lastIndexOf(predicate)).toBeGreaterThan(guard);
    for (const predicate of [
      'compositorRef.current === compositor',
      '!renderHaltedRef.current',
      '!compositor.isContextLost()',
    ]) expect(render.indexOf(predicate)).toBeGreaterThanOrEqual(health);
    expect(render.indexOf('notePresentedTransientFrame(presenting, renderDocument, compositor)')).toBeGreaterThan(guard);
  });

  it('treats a post-render health failure as terminal before queued context loss delivery', () => {
    const render = callbackBody('const rendererHealthy = compositorRef.current === compositor', '\n            }\n          } else {');
    expect(render).toContain('renderHaltedRef.current = true;');
    expect(render).toContain('revokeAllDisplayedTransientFrames();');
    expect(render).toContain("clearActiveTransientDocumentPreview('renderer-unavailable');");
    const revoke = render.indexOf('revokeAllDisplayedTransientFrames();');
    expect(render.indexOf("clearActiveTransientDocumentPreview('renderer-unavailable');")).toBeGreaterThan(revoke);
  });

  it('does not return an old proof when immediate waiter admission sees an unhealthy renderer', () => {
    const awaitFrame = callbackBody('const awaitDisplayedTransientFrame = useCallback', '\n\n  // The final screen pass');
    const health = awaitFrame.indexOf('if (!compositor || renderHaltedRef.current || compositor.isContextLost())');
    expect(health).toBeGreaterThanOrEqual(0);
    expect(awaitFrame.indexOf('revokeAllDisplayedTransientFrames();')).toBeGreaterThan(health);
    expect(awaitFrame.indexOf("clearActiveTransientDocumentPreview('renderer-unavailable');")).toBeGreaterThan(health);
    expect(awaitFrame.indexOf('const presented = presentedTransientFrameRef.current;')).toBeGreaterThan(health);
  });

  it('refuses and revokes displayed-frame proof while a non-composite channel view is on screen', () => {
    const awaitFrame = callbackBody('const awaitDisplayedTransientFrame = useCallback', '\n\n  // The final screen pass');
    const inspection = callbackBody('const inspectDisplayedTransientFrame = useCallback', '\n  }, [resolveAgentInspectionSampleModule]);');
    const render = callbackBody('compositor.setChannelView(latest.channelView);', 'if (latest.compareEffectsPeek && latest.adjustmentBefore?.source === renderDocument)');
    expect(awaitFrame.indexOf('isCompositeChannelView(useEditorStore.getState().channelView)')).toBeGreaterThanOrEqual(0);
    expect(inspection.indexOf('isCompositeChannelView(useEditorStore.getState().channelView)')).toBeGreaterThanOrEqual(0);
    expect(render.indexOf('if (!isCompositeChannelView(latest.channelView)) revokeAllDisplayedTransientFrames()')).toBeGreaterThanOrEqual(0);
    expect(source).toContain('if (!isCompositeChannelView(channelView)) revokeAllDisplayedTransientFrames();');
  });

  it('keeps the browser-only frame probe behind Vite development mode', () => {
    const guard = 'if (!import.meta.env.DEV) return undefined;';
    const probe = callbackBody('useEffect(() => {\n    ' + guard, '\n  }, [awaitDisplayedTransientFrame, inspectDisplayedTransientFrame, previewTransientDocument]);');
    expect(probe.indexOf('window.addEventListener(eventName, handler)')).toBeGreaterThan(probe.indexOf(guard));
    expect(probe).toContain('previewTransientDocument({');
    expect(probe).toContain('awaitDisplayedTransientFrame(detail.ownerToken, detail.leaseToken)');
    expect(probe).toContain('inspectDisplayedTransientFrame(detail.frame, {');
    expect(probe).toContain("metrics: ['contrast']");
    expect(probe).toContain("scope: 'document'");
  });
});
