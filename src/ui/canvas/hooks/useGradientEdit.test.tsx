/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { copyDrawableTarget, restoreDrawableTarget, useDrawableTarget } from './useDrawableTarget';
import { useGradientEdit } from './useGradientEdit';

const FIRST = { start: { x: 4, y: 8 }, end: { x: 40, y: 8 } };
const SECOND = { start: { x: 4, y: 8 }, end: { x: 60, y: 30 } };

/** Each drawable is the list of ramps painted on it, so a test reads exactly what the layer holds. */
function fakePixels() {
  const held = new Map<string, readonly string[]>();
  const read = (id: string) => held.get(id) ?? [];
  const bridge = {
    createLayer: vi.fn(),
    disposeLayer: vi.fn(),
    copyLayer: (from: string, to: string) => { held.set(to, read(from)); },
    restoreLayer: (from: string, to: string) => {
      if (!held.has(from)) throw new Error(`Restored from a freed backup: ${from}`);
      held.set(to, read(from));
    },
    disposeBackup: (id: string) => { held.delete(id); },
    applyGradient: vi.fn((layerId: string, _kind: string, _w: number, _h: number, spec: { startX: number; startY: number; length: number; shape: number; reverse: boolean }, opacity: number) => {
      held.set(layerId, [...read(layerId), [spec.shape, spec.startX, spec.startY, Math.round(spec.length), spec.reverse, opacity].join()]);
      return true;
    }),
  };
  return { bridge: bridge as unknown as LayerResourceBridge, applyGradient: bridge.applyGradient, held, read };
}

function useHarness() {
  const document = useEditorStore((state) => state.document);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const state = useEditorStore();
  return useGradientEdit({
    activeTool: state.activeTool,
    applyImage: vi.fn(),
    backgroundColor: state.backgroundColor,
    blocked: false,
    commitCompletedResourceCommand: state.commitCompletedResourceCommand,
    copyTarget: (target, id) => copyDrawableTarget(useEditorStore.getState().resourceBridge, target, id),
    dirtyRef: { current: false },
    discardUnchanged: () => false,
    document,
    foregroundColor: state.foregroundColor,
    getDrawableTarget: useDrawableTarget({ document, activeEditTarget }),
    restoreTarget: (target, id) => restoreDrawableTarget(useEditorStore.getState().resourceBridge, target, id),
    showToast: vi.fn(),
    toolOptions: state.toolOptions,
  });
}

describe('a gradient stays editable on the canvas', () => {
  let pixels: ReturnType<typeof fakePixels>;
  let layerId: string;
  let frames: FrameRequestCallback[];
  const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);
  const options = (patch: Parameters<ReturnType<typeof useEditorStore.getState>['updateToolOptions']>[0]) =>
    act(() => useEditorStore.getState().updateToolOptions(patch));
  const frame = () => act(() => { for (const run of frames.splice(0)) run(0); });

  function draw() {
    const view = renderHook(useHarness);
    const document = useEditorStore.getState().document!;
    act(() => view.result.current.commitLine(FIRST, { expectedDocument: document, layerId, targetKind: 'layer' }));
    return view;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => { frames.length = 0; });
    pixels = fakePixels();
    useEditorStore.setState({ hubOpen: false, resourceBridge: pixels.bridge });
    const document = createBlankDocument(64, 64, 'gradient-edit');
    layerId = document.activeLayerId!;
    useEditorStore.getState().setDocument(document);
    pixels.held.set(layerId, ['photo']);
    useEditorStore.getState().setActiveTool('gradient');
    useEditorStore.getState().updateToolOptions({ fillOpacity: 100, gradientShape: 'linear', gradientColorMode: 'fg-bg', gradientReverse: false });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    useEditorStore.getState().setResourceBridge(null);
  });

  it('replaces its own step when an end moves, and one Undo removes it', () => {
    const { result } = draw();
    expect(result.current.line).toEqual(FIRST);
    expect(labels()).toEqual(['Linear gradient']);

    act(() => { result.current.controls.beginDrag(1); });
    act(() => result.current.controls.dragLine(SECOND));
    // Live on the canvas, not yet in History, and never painted over the first ramp.
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,60,false,1']);
    expect(result.current.livePointerId()).toBe(1);
    const before = useEditorStore.getState().history;
    act(() => result.current.controls.endDrag());

    expect(useEditorStore.getState().history).not.toBe(before);
    expect(labels()).toEqual(['Linear gradient']);
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,60,false,1']);
    act(() => useEditorStore.getState().undo());
    expect(pixels.read(layerId)).toEqual(['photo']);
    expect(result.current.line).toBeNull();
    act(() => useEditorStore.getState().redo());
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,60,false,1']);
  });

  it('puts the line, the colors and History back when a handle drag is cancelled', () => {
    options({ gradientColorMode: 'custom' });
    const { result } = draw();
    const { document, history, toolOptions } = useEditorStore.getState();
    const painted = pixels.read(layerId);
    const backups = pixels.held.size;

    act(() => { result.current.controls.beginDrag(1); });
    act(() => result.current.controls.dragStops([...toolOptions.gradientStops].slice(1)));
    act(() => result.current.controls.dragLine(SECOND));
    frame();
    act(() => { result.current.controls.finish(); });

    expect(pixels.read(layerId)).toEqual(painted);
    expect(pixels.held.size).toBe(backups);
    expect(result.current.line).toEqual(FIRST);
    expect(useEditorStore.getState().toolOptions.gradientStops).toEqual(toolOptions.gradientStops);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('leaves the gradient on the layer when the graphics card has no room to move its end', () => {
    const { result } = draw();
    const painted = pixels.read(layerId);
    const { history } = useEditorStore.getState();
    const { copyLayer } = pixels.bridge;
    pixels.bridge.copyLayer = () => { throw new TextureRefusedError('full'); };
    act(() => { result.current.controls.beginDrag(1); });
    expect(() => act(() => result.current.controls.dragLine(SECOND))).toThrow('full');
    expect(pixels.read(layerId)).toEqual(painted);
    expect(() => act(() => result.current.controls.endDrag())).toThrow('full');
    expect(pixels.read(layerId)).toEqual(painted);
    expect(result.current.line).toEqual(FIRST);
    expect(useEditorStore.getState().history).toBe(history);

    pixels.bridge.copyLayer = copyLayer;
    act(() => result.current.controls.setLine(SECOND));
    expect(labels()).toEqual(['Linear gradient']);
    act(() => useEditorStore.getState().undo());
    expect(pixels.read(layerId)).toEqual(['photo']);
  });

  it('redraws the same step when an option or color changes', () => {
    const { result } = draw();
    options({ gradientReverse: true });
    options({ gradientShape: 'radial' });
    act(() => { vi.runAllTimers(); });
    expect(labels()).toEqual(['Radial gradient']);
    expect(pixels.read(layerId)).toEqual(['photo', '2,4,8,36,true,1']);

    options({ fillOpacity: 0 });
    act(() => { vi.runAllTimers(); });
    expect(pixels.read(layerId)).toEqual(['photo']);
    options({ fillOpacity: 50 });
    act(() => { vi.runAllTimers(); });
    expect(labels()).toEqual(['Radial gradient']);
    expect(pixels.read(layerId)).toEqual(['photo', '2,4,8,36,true,0.5']);
    expect(result.current.line).toEqual(FIRST);

    const { history } = useEditorStore.getState();
    options({ brushSize: 12 });
    act(() => { vi.runAllTimers(); });
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('keeps an option changed just before switching tools, then lets go', () => {
    const { result } = draw();
    options({ gradientReverse: true });
    act(() => useEditorStore.getState().setActiveTool('brush'));
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,36,true,1']);
    expect(result.current.line).toBeNull();
    options({ gradientReverse: false });
    act(() => { vi.runAllTimers(); });
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,36,true,1']);
  });

  it('lets go once another edit is on top of it', () => {
    const { result } = draw();
    act(() => { useEditorStore.getState().commitCompletedResourceCommand('Brush stroke', () => {}, () => {}); });
    expect(result.current.line).toBeNull();
    expect(result.current.controls.beginDrag(1)).toBe(false);
    options({ gradientReverse: true });
    act(() => { vi.runAllTimers(); });
    expect(labels()).toEqual(['Linear gradient', 'Brush stroke']);
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,36,false,1']);
  });

  it('previews a new drag on the layer and restores it without touching History', () => {
    const { result } = renderHook(useHarness);
    const { history } = useEditorStore.getState();
    act(() => result.current.previewLine(FIRST, 7));
    act(() => result.current.previewLine(SECOND, 7));
    frame();
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,60,false,1']);
    act(() => { result.current.cancelPreview(7); });
    expect(pixels.read(layerId)).toEqual(['photo']);
    expect([...pixels.held.keys()]).toEqual([layerId]);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('gives a blank canvas back when an edited gradient is undone', () => {
    act(() => useEditorStore.setState({ documentStartContext: 'blank-canvas' }));
    const { result } = draw();
    act(() => result.current.controls.setLine(SECOND));
    expect(useEditorStore.getState().documentStartContext).toBeNull();
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
  });

  it('reuses a matching live GPU preview on release without repainting the full layer a second time', () => {
    const { result } = renderHook(useHarness);
    const document = useEditorStore.getState().document!;
    act(() => result.current.previewLine(FIRST, 5));
    expect(pixels.applyGradient).toHaveBeenCalledTimes(1);
    act(() => result.current.commitLine(FIRST, { expectedDocument: document, layerId, targetKind: 'layer' }));
    expect(pixels.applyGradient).toHaveBeenCalledTimes(1);
    expect(labels()).toEqual(['Linear gradient']);
    expect(pixels.read(layerId)).toEqual(['photo', '0,4,8,36,false,1']);
  });
});
