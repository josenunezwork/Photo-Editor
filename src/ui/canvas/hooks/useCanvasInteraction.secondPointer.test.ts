// @vitest-environment jsdom
//
// A raster gesture belongs to exactly one pointer: every session keys its
// continue, its history commit and its rollback on `pointerId`. So a second
// pointer landing mid-stroke — the ordinary iPad grip, palm beside pen in
// either order — must never be allowed to begin a session of its own. If it
// does, the first session's pixels are already on the drawable with no command
// that can undo them and its GPU backup is never disposed.
//
// Two touches are the case that was always handled: they arm a pinch and roll
// the stroke back first. These tests pin that BOTH paths survive, because the
// fix sits between them.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import type { Compositor } from '@/engine/Compositor';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function resourceBridge(): LayerResourceBridge {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
    replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(),
    applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    installLayerPixelsChecked: vi.fn(() => true),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

interface PressOptions {
  readonly pointerId: number;
  readonly pointerType: 'mouse' | 'pen' | 'touch';
}

function pointerDown(x: number, y: number, options: PressOptions): PointerEvent<HTMLElement> {
  const target = globalThis.document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);

  // React's generic PointerEvent is not constructible. The hook consumes only
  // these DOM event fields; the cast preserves that boundary without an `any`.
  return {
    type: 'pointerdown', button: 0, buttons: 1, clientX: x, clientY: y, currentTarget: target,
    pointerId: options.pointerId, pointerType: options.pointerType, pressure: 0.5,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

function useHarness(): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(globalThis.document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef: useRef<Compositor | null>(null),
    dirtyRef: useRef(false),
    tabOperationBusyRef: useRef(false),
    document: editor.document,
    viewport: editor.viewport,
    activeTool: 'brush',
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast: vi.fn(),
    setCursor: editor.setCursor,
    beginInlineTextEdit: vi.fn(() => false),
    commitInlineTextEdit: vi.fn(),
    inlineTextEdit: null,
    setInlineTextEdit: vi.fn(),
    showZoomReadout: vi.fn(),
    setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint,
    addGuide: editor.addGuide,
    moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection,
    previewDocument: editor.previewDocument,
    commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(),
    commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor,
    setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor,
    activeRasterLayer: (source) => activeLayerOf(source),
  };
  return useCanvasInteraction(ports);
}

/**
 * Every stroke backup the bridge was asked to mint, in order. One per paint
 * session; the settled history copy uses its own prefix and is filtered out.
 */
function mintedBackupIds(bridge: LayerResourceBridge): string[] {
  return vi.mocked(bridge.copyLayer).mock.calls
    .map((call) => String(call[1]))
    .filter((id) => id.startsWith('paint-backup-'));
}

describe('a second pointer never begins a second raster session', () => {
  let bridge: LayerResourceBridge;

  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    bridge = resourceBridge();
    useEditorStore.setState({
      resourceBridge: bridge,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 4, brushSmoothing: 0 },
    });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'second-pointer')));
  });

  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('refuses a palm that lands after the pen and leaves the pen’s backup alone', () => {
    const { result, unmount } = renderHook(useHarness);

    const pen = pointerDown(12, 12, { pointerId: 7, pointerType: 'pen' });
    act(() => result.current.onPointerDown(pen));
    expect(mintedBackupIds(bridge)).toHaveLength(1);
    const penBackupId = mintedBackupIds(bridge)[0];

    const palm = pointerDown(40, 40, { pointerId: 8, pointerType: 'touch' });
    act(() => result.current.onPointerDown(palm));

    // The press is consumed, not routed into a tool: no capture, no backup.
    expect(palm.preventDefault).toHaveBeenCalled();
    expect(palm.currentTarget.setPointerCapture).not.toHaveBeenCalled();
    expect(mintedBackupIds(bridge)).toEqual([penBackupId]);

    // The pen's session is untouched — neither rolled back nor disposed — so
    // the release that follows is still its own to settle.
    expect(bridge.restoreLayer).not.toHaveBeenCalled();
    expect(bridge.disposeBackup).not.toHaveBeenCalled();

    unmount();
  });

  it('refuses a pen that lands after a finger — the same grip, the other order', () => {
    const { result, unmount } = renderHook(useHarness);

    const finger = pointerDown(12, 12, { pointerId: 3, pointerType: 'touch' });
    act(() => result.current.onPointerDown(finger));
    expect(mintedBackupIds(bridge)).toHaveLength(1);
    const fingerBackupId = mintedBackupIds(bridge)[0];

    const pen = pointerDown(40, 40, { pointerId: 4, pointerType: 'pen' });
    act(() => result.current.onPointerDown(pen));

    expect(pen.preventDefault).toHaveBeenCalled();
    expect(pen.currentTarget.setPointerCapture).not.toHaveBeenCalled();
    expect(mintedBackupIds(bridge)).toEqual([fingerBackupId]);
    expect(bridge.restoreLayer).not.toHaveBeenCalled();
    expect(bridge.disposeBackup).not.toHaveBeenCalled();

    unmount();
  });

  it('still lets a second finger arm the pinch, which rolls the stroke back', () => {
    const { result, unmount } = renderHook(useHarness);

    act(() => result.current.onPointerDown(pointerDown(12, 12, { pointerId: 11, pointerType: 'touch' })));
    const backupId = mintedBackupIds(bridge)[0];
    expect(backupId).toBeTruthy();

    const second = pointerDown(44, 44, { pointerId: 12, pointerType: 'touch' });
    act(() => result.current.onPointerDown(second));

    // Two-finger zoom keeps its shipped behaviour: the live stroke is restored
    // and its backup released before the gesture takes over.
    expect(bridge.restoreLayer).toHaveBeenCalledWith(backupId, expect.any(String));
    expect(bridge.disposeBackup).toHaveBeenCalledWith(backupId);
    expect(second.currentTarget.setPointerCapture).toHaveBeenCalledWith(12);
    expect(mintedBackupIds(bridge)).toEqual([backupId]);

    unmount();
  });

  it('leaves an ordinary first press alone when no session is live', () => {
    const { result, unmount } = renderHook(useHarness);

    const first = pointerDown(12, 12, { pointerId: 21, pointerType: 'pen' });
    act(() => result.current.onPointerDown(first));

    expect(first.currentTarget.setPointerCapture).toHaveBeenCalledWith(21);
    expect(mintedBackupIds(bridge)).toHaveLength(1);

    // And once it settles, the next press is a new stroke, not a refusal.
    act(() => result.current.endPointer(pointerDown(12, 12, { pointerId: 21, pointerType: 'pen' })));
    const second = pointerDown(20, 20, { pointerId: 22, pointerType: 'pen' });
    act(() => result.current.onPointerDown(second));
    expect(second.currentTarget.setPointerCapture).toHaveBeenCalledWith(22);
    expect(mintedBackupIds(bridge)).toHaveLength(2);

    unmount();
  });
});
