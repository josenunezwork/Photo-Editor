import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { fitViewport } from '@/state/slices/viewportSlice';

import { installRecoveredDocument } from './recoverySessionView';

// A checkpoint's viewport is pan for the canvas box it was captured in (often {1, 0, 0} with the
// Hub up). A restore must end fitted and centred, as a normal open does, not at that pan.
const stale = { zoom: 1, panX: 0, panY: 0 };

function restore(document: Document) {
  let linked: string | null = null;
  installRecoveredDocument(document, { dirty: true }, {
    install: (next, options) => useEditorStore.getState().setDocument(next, options),
    link: (id) => { linked = id; },
  });
  return linked;
}

describe('installRecoveredDocument', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ canvasSize: { width: 0, height: 0, dpr: 1 }, measuredCanvasSize: null, pendingInitialFit: false, viewportFollowsCanvas: false });
  });

  it('fits and centres the restored photo in a measured canvas', () => {
    useEditorStore.getState().setCanvasSize({ width: 1200, height: 800, dpr: 1 });
    const document = createBlankDocument(3000, 2000, 'Restored');

    expect(restore(document)).toBe(document.id);

    const state = useEditorStore.getState();
    const fitted = fitViewport(state.document, state.canvasSize);
    expect(fitted.panX).toBeGreaterThan(0);
    expect(state.viewport).toEqual(fitted);
    expect(state.viewportFollowsCanvas).toBe(true);
  });

  it('fits on first measure when restored before the canvas has a size (from the Hub)', () => {
    const document = createBlankDocument(3000, 2000, 'Restored');
    restore(document);
    expect(useEditorStore.getState().pendingInitialFit).toBe(true);

    useEditorStore.getState().setCanvasSize({ width: 1200, height: 800, dpr: 1 });
    const state = useEditorStore.getState();
    expect(state.viewport).toEqual(fitViewport(state.document, state.canvasSize));
    expect(state.viewport).not.toEqual(stale);
  });

  it('is the install step CanvasView uses for a tiled restore', () => {
    const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
    expect(source.includes('installRecoveredDocument(runtimeProject.document')).toBe(true);
    expect(source.includes('setViewport(session.viewport)')).toBe(false);
  });
});
