// @vitest-environment jsdom
/**
 * While the Project Hub is showing, the editor stays mounted behind it (inert and
 * invisible). `inert` fences focus and hit-testing but not `window` listeners, so
 * every key pressed in the Hub still bubbles to the canvas keyboard handler. That
 * handler must treat the document behind the Hub as unreachable: no clear, no fill,
 * no nudge, and no preventDefault that would steal the key from the Hub.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function bridgeRecorder() {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn<LayerResourceBridge['applyCoverage']>(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function useHarness() {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: 'move', activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
    showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection, previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: (source) => activeLayerOf(source),
  };
  return useCanvasInteraction(ports);
}

/** A Hub photo tile: a plain button, which no editable-target boundary matches. */
function hubTile(): HTMLButtonElement {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.setAttribute('aria-label', 'Select photo: 015e24ee.jpg');
  document.body.append(tile);
  return tile;
}

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function seedSelectedDocument(bridge: LayerResourceBridge, hubOpen: boolean) {
  const doc = createBlankDocument(8, 8, 'hub-keys');
  const mask = new Float32Array(64);
  mask[0] = 1;
  mask[1] = 1;
  useEditorStore.setState({
    document: { ...doc, selection: createSelectionFromMask(8, 8, mask) },
    resourceBridge: bridge,
  });
  useEditorStore.setState({ hubOpen });
}

describe('canvas keys while the Project Hub covers the editor', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null, hubOpen: false, foregroundColor: '#ffffff', backgroundColor: '#000000' });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.setState({ hubOpen: false });
    useEditorStore.getState().setResourceBridge(null);
    document.body.replaceChildren();
  });

  it.each([
    { key: 'Delete' },
    { key: 'Backspace' },
    { key: 'Backspace', altKey: true },
    { key: 'Backspace', metaKey: true },
    { key: 'Backspace', ctrlKey: true },
  ])('does not clear or fill the hidden photo (%j)', (keys) => {
    const bridge = bridgeRecorder();
    seedSelectedDocument(bridge, true);
    const before = useEditorStore.getState();
    const { unmount } = renderHook(useHarness);

    const event = press(hubTile(), keys);

    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(event.defaultPrevented).toBe(false);
    unmount();
  });

  it('does not nudge the hidden layer with the Move tool, from a tile or the Hub container', () => {
    const bridge = bridgeRecorder();
    seedSelectedDocument(bridge, true);
    const before = useEditorStore.getState();
    const { unmount } = renderHook(useHarness);
    const container = document.createElement('div');
    container.tabIndex = -1;
    document.body.append(container);

    const events = [hubTile(), container, container, container]
      .map((target) => press(target, { key: 'ArrowRight' }));

    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(events.some((event) => event.defaultPrevented)).toBe(false);
    unmount();
  });

  it('acts on the same keys once the editor is showing again', () => {
    const bridge = bridgeRecorder();
    seedSelectedDocument(bridge, false);
    const before = useEditorStore.getState();
    const { unmount } = renderHook(useHarness);
    const body = document.body;

    const nudge = press(body, { key: 'ArrowRight' });
    expect(nudge.defaultPrevented).toBe(true);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Nudge layer');
    expect(useEditorStore.getState().document).not.toBe(before.document);

    press(body, { key: 'Delete' });
    expect(bridge.applyCoverage).toHaveBeenCalledTimes(1);
    unmount();
  });
});
