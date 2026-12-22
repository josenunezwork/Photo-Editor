// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf, createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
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
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function makePointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  options: { altKey?: boolean; button?: number; buttons?: number; ctrlKey?: boolean } = {},
): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return {
    type,
    altKey: options.altKey ?? false,
    shiftKey: false,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: false,
    button: options.button ?? 0,
    buttons: options.buttons ?? (type === 'pointerdown' ? 1 : 0),
    clientX: x,
    clientY: y,
    currentTarget: target,
    target,
    pointerId: 11,
    pointerType: 'mouse',
    isPrimary: true,
    pressure: 0.5,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

function compositorStub(rgba: readonly [number, number, number, number]) {
  const makePixels = (w: number, h: number) => {
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      data[i * 4] = rgba[0];
      data[i * 4 + 1] = rgba[1];
      data[i * 4 + 2] = rgba[2];
      data[i * 4 + 3] = rgba[3];
    }
    return { width: w, height: h, data };
  };
  const captureCompositeRectSample = vi.fn((_doc: unknown, rect: { width: number; height: number }) => makePixels(rect.width, rect.height));
  const readCompositeRegionPixelsSrgbAsync = vi.fn((_doc: unknown, rect: { w: number; h: number }) => Promise.resolve(makePixels(rect.w, rect.h)));
  const readLayerRegionPixelsSrgb = vi.fn((_layer: unknown, rect: { w: number; h: number }) => makePixels(rect.w, rect.h));
  const readLayerRegionPixelsSrgbAsync = vi.fn((_layer: unknown, rect: { w: number; h: number }) => Promise.resolve(makePixels(rect.w, rect.h)));
  return {
    compositor: {
      captureCompositeRectSample,
      readCompositeRegionPixelsSrgbAsync,
      readLayerRegionPixelsSrgb,
      readLayerRegionPixelsSrgbAsync,
    } as unknown as Compositor,
    captureCompositeRectSample,
    readCompositeRegionPixelsSrgbAsync,
  };
}

function useHarness({ compositor, showToast = vi.fn() }: { compositor: Compositor | null; showToast?: ReturnType<typeof vi.fn> }) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef: useRef(compositor),
    dirtyRef: useRef(false),
    tabOperationBusyRef: useRef(false),
    document: editor.document,
    viewport: editor.viewport,
    activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast,
    setCursor: editor.setCursor,
    beginInlineTextEdit: vi.fn(() => false),
    commitInlineTextEdit: vi.fn(),
    inlineTextEdit: null,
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
  return { ...useCanvasInteraction(ports), state };
}

describe('Alt+Click temporary Eyedropper while painting and filling', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      activeTool: 'brush',
      quickMaskActive: false,
      cloneSource: null,
      lastPickedColor: null,
      foregroundColor: '#000000',
      backgroundColor: '#ffffff',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: {
        ...useEditorStore.getState().toolOptions,
        pickerSampleMerged: true,
        pickerSampleSize: 1,
        cloneSourceArmed: false,
      },
    });
  });

  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
    vi.restoreAllMocks();
  });

  it.each(['brush', 'pencil', 'bucket', 'gradient'] as const satisfies readonly ToolId[])(
    'samples foreground colour with zero pixel edits or History entries on Alt+Click with %s',
    (tool) => {
      const bridge = bridgeRecorder();
      const { compositor, captureCompositeRectSample } = compositorStub([0x22, 0x88, 0xcc, 0xff]);
      const doc = createBlankDocument(64, 64, 'alt-pick');
      useEditorStore.setState({ resourceBridge: bridge, document: doc, activeTool: tool });

      const { result, unmount } = renderHook(() => useHarness({ compositor }));
      const down = makePointer('pointerdown', 24, 18, { altKey: true, button: 0 });
      act(() => result.current.onPointerDown(down));

      expect(captureCompositeRectSample).toHaveBeenCalledTimes(1);
      expect(useEditorStore.getState().foregroundColor).toBe('#2288cc');
      // The press previews; the release records the pick once.
      expect(useEditorStore.getState().lastPickedColor).toBeNull();
      act(() => result.current.endPointer(makePointer('pointerup', 24, 18, { altKey: true })));
      expect(useEditorStore.getState().lastPickedColor?.hex).toBe('#2288cc');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(bridge.applyCoverage).not.toHaveBeenCalled();
      expect(bridge.applyCoverageRegion).not.toHaveBeenCalled();
      expect(bridge.applyImage).not.toHaveBeenCalled();
      expect(result.current.state.interactionRef.current).toBeNull();
      expect(down.preventDefault).toHaveBeenCalled();
      unmount();
    },
  );

  it('previews the eyedropper cursor and colour loupe while Alt is held and clears both on release or blur', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const runFrames = async () => {
      const due = frames.splice(0);
      for (const cb of due) cb(performance.now());
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    };

    const bridge = bridgeRecorder();
    const { compositor, readCompositeRegionPixelsSrgbAsync } = compositorStub([0xaa, 0x44, 0x11, 0xff]);
    useEditorStore.setState({ resourceBridge: bridge, document: createBlankDocument(64, 64, 'loupe-alt'), activeTool: 'brush' });

    const { result, unmount } = renderHook(() => useHarness({ compositor }));
    const loupe = document.createElement('div');
    loupe.hidden = true;
    loupe.innerHTML = '<span data-picker-loupe-swatch></span><span data-picker-loupe-hex></span>';
    result.current.pickerLoupeRef.current = loupe;

    // Hovering without Alt shows crosshair and keeps the loupe hidden.
    act(() => result.current.onPointerMove(makePointer('pointermove', 16, 20, { altKey: false, buttons: 0 })));
    expect(result.current.cursorClass).toBe('cursor-crosshair');
    expect(loupe.hidden).toBe(true);
    expect(readCompositeRegionPixelsSrgbAsync).not.toHaveBeenCalled();

    // Holding Alt immediately switches to the eyedropper cursor and activates the loupe at the hovered point.
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
    expect(result.current.cursorClass).toBe('cursor-picker-tool');
    expect(result.current.state.pressBlockedRef.current, 'no brush ring around the eyedropper').toBe(true);
    await runFrames();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(1);
    expect(loupe.hidden).toBe(false);
    expect(loupe.dataset.pickerLoupe).toBe('#aa4411');

    // Releasing Alt returns the crosshair and hides the loupe.
    act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false })); });
    expect(result.current.cursorClass).toBe('cursor-crosshair');
    expect(result.current.state.pressBlockedRef.current).toBe(false);
    expect(loupe.hidden).toBe(true);

    // Holding Alt then blurring the window also clears cursor and loupe.
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
    expect(result.current.cursorClass).toBe('cursor-picker-tool');
    await runFrames();
    expect(loupe.hidden).toBe(false);
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(result.current.cursorClass).toBe('cursor-crosshair');
    expect(loupe.hidden).toBe(true);

    vi.useRealTimers();
    unmount();
  });

  it('allows Alt-sampling through locked, hidden, text, and non-pixel layers when Sample Merged is enabled', () => {
    const bridge = bridgeRecorder();
    const { compositor } = compositorStub([0x12, 0x34, 0x56, 0xff]);
    const base = createBlankDocument(64, 64, 'protected');
    const variants = [
      { ...base, layers: [createRasterLayer({ id: 'l1', name: 'Locked', width: 64, height: 64, locked: true })], activeLayerId: 'l1' },
      { ...base, layers: [createRasterLayer({ id: 'l2', name: 'Hidden', width: 64, height: 64, visible: false })], activeLayerId: 'l2' },
      { ...base, layers: [{ ...createRasterLayer({ id: 'l3', name: 'Text', width: 64, height: 64 }), text: createTextContent(32, 16) }], activeLayerId: 'l3' },
      { ...base, layers: [createGroupLayer({ id: 'l4', name: 'Group', width: 64, height: 64 })], activeLayerId: 'l4' },
    ];

    for (const doc of variants) {
      useEditorStore.setState({ resourceBridge: bridge, document: doc, activeTool: 'brush', foregroundColor: '#000000' });
      const { result, unmount } = renderHook(() => useHarness({ compositor }));
      expect(result.current.pressBlock).not.toBeNull();

      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
      expect(result.current.pressBlock).toBeNull();
      expect(result.current.cursorClass).toBe('cursor-picker-tool');

      act(() => result.current.onPointerDown(makePointer('pointerdown', 10, 10, { altKey: true, button: 0 })));
      expect(useEditorStore.getState().foregroundColor).toBe('#123456');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

      act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false })); });
      unmount();
    }
  });

  it('keeps Alt+Click on Clone and Heal setting their source instead of sampling foreground colour', () => {
    const bridge = bridgeRecorder();
    const { compositor, captureCompositeRectSample } = compositorStub([0x99, 0x88, 0x77, 0xff]);
    const doc = createBlankDocument(64, 64, 'clone-heal');
    for (const tool of ['clone', 'heal'] as const) {
      useEditorStore.setState({ resourceBridge: bridge, document: doc, activeTool: tool, cloneSource: null, foregroundColor: '#000000' });
      const { result, unmount } = renderHook(() => useHarness({ compositor }));
      act(() => result.current.onPointerDown(makePointer('pointerdown', 14, 22, { altKey: true, button: 0 })));
      expect(useEditorStore.getState().cloneSource).toEqual({ documentId: doc.id, point: { x: 14, y: 22 } });
      expect(useEditorStore.getState().foregroundColor).toBe('#000000');
      expect(captureCompositeRectSample).not.toHaveBeenCalled();
      unmount();
    }
  });

  describe('Eyedropper press-and-drag', () => {
    // Left half of the photo is red, right half blue.
    function splitCompositor() {
      const pixels = (x: number, w: number, h: number) => {
        const data = new Uint8Array(w * h * 4);
        const rgba = x < 32 ? [0xff, 0, 0, 0xff] : [0, 0, 0xff, 0xff];
        for (let i = 0; i < w * h; i += 1) data.set(rgba, i * 4);
        return { width: w, height: h, data };
      };
      return {
        captureCompositeRectSample: vi.fn((_doc: unknown, rect: { x: number; width: number; height: number }) => pixels(rect.x, rect.width, rect.height)),
        readCompositeRegionPixelsSrgbAsync: vi.fn((_doc: unknown, rect: { x: number; w: number; h: number }) => Promise.resolve(pixels(rect.x, rect.w, rect.h))),
      } as unknown as Compositor;
    }
    async function drag(options: { altKey?: boolean; end: 'pointerup' | 'pointercancel'; escape?: boolean; tool?: ToolId; releaseAltMidDrag?: boolean }) {
      const tool = options.tool ?? 'picker';
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
      const runFrames = async () => {
        const due = frames.splice(0);
        for (const cb of due) cb(performance.now());
        await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      };
      useEditorStore.setState({
        resourceBridge: bridgeRecorder(), document: createBlankDocument(64, 64, 'scrub'), activeTool: tool, recentColors: [],
        toolOptions: { ...useEditorStore.getState().toolOptions, pickerTarget: 'foreground' },
      });
      const { result, unmount } = renderHook(() => useHarness({ compositor: splitCompositor() }));
      const loupe = document.createElement('div');
      loupe.hidden = true;
      loupe.innerHTML = '<span data-picker-loupe-swatch></span><span data-picker-loupe-hex></span>';
      result.current.pickerLoupeRef.current = loupe;
      const altKey = options.altKey ?? false;
      const target = altKey && tool === 'picker' ? 'backgroundColor' : 'foregroundColor';

      const down = makePointer('pointerdown', 8, 8, { altKey });
      act(() => result.current.onPointerDown(down));
      expect(down.currentTarget.setPointerCapture).toHaveBeenCalledWith(11);
      expect(useEditorStore.getState()[target]).toBe('#ff0000');
      if (options.releaseAltMidDrag) {
        act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false })); });
        expect(result.current.state.pressBlockedRef.current, 'the brush ring stays hidden for the whole pick').toBe(true);
      }
      // Drag into the blue half with the button held: the loupe stays and the colour follows.
      act(() => result.current.onPointerMove(makePointer('pointermove', 48, 8, { altKey: altKey && !options.releaseAltMidDrag, buttons: 1 })));
      await runFrames();
      expect(loupe.hidden).toBe(false);
      expect(loupe.dataset.pickerLoupe).toBe('#0000ff');
      expect(useEditorStore.getState()[target]).toBe('#0000ff');
      expect(useEditorStore.getState().recentColors).toEqual([]);
      expect(useEditorStore.getState().lastPickedColor).toBeNull();

      if (options.escape) {
        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        act(() => { window.dispatchEvent(escape); });
        expect(escape.defaultPrevented).toBe(true);
        expect(useEditorStore.getState()[target]).toBe(target === 'backgroundColor' ? '#ffffff' : '#000000');
        expect(loupe.hidden).toBe(true);
      }

      const end = { ...makePointer('pointerup', 50, 8, { altKey: altKey && !options.releaseAltMidDrag }), type: options.end };
      act(() => result.current.endPointer(end));
      expect(end.currentTarget.releasePointerCapture).toHaveBeenCalledWith(11);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      if (options.releaseAltMidDrag) {
        expect(loupe.hidden).toBe(true);
        expect(result.current.state.pressBlockedRef.current).toBe(false);
      }
      unmount();
    }

    it.each(['brush', 'pencil', 'bucket', 'gradient'] as const)('scrubs the foreground with Alt held on %s and records it once', async (tool) => {
      await drag({ altKey: true, tool, end: 'pointerup' });
      expect(useEditorStore.getState().foregroundColor).toBe('#0000ff');
      expect(useEditorStore.getState().backgroundColor).toBe('#ffffff');
      expect(useEditorStore.getState().recentColors).toEqual(['#0000ff']);
    });

    it('finishes the Alt pick when Alt is let go before the button', async () => {
      await drag({ altKey: true, tool: 'brush', end: 'pointerup', releaseAltMidDrag: true });
      expect(useEditorStore.getState().foregroundColor).toBe('#0000ff');
      expect(useEditorStore.getState().recentColors).toEqual(['#0000ff']);
    });

    it.each([{ end: 'pointerup', escape: true }, { end: 'pointercancel' }] as const)('puts the colour back when an Alt pick on Brush is cancelled: %o', async (how) => {
      useEditorStore.setState({ hubOpen: false });
      await drag({ altKey: true, tool: 'brush', ...how });
      expect(useEditorStore.getState().foregroundColor).toBe('#000000');
      expect(useEditorStore.getState().recentColors).toEqual([]);
      expect(useEditorStore.getState().lastPickedColor).toBeNull();
    });

    it('updates the foreground live and publishes only the released colour', async () => {
      await drag({ end: 'pointerup' });
      expect(useEditorStore.getState().foregroundColor).toBe('#0000ff');
      expect(useEditorStore.getState().recentColors).toEqual(['#0000ff']);
      expect(useEditorStore.getState().lastPickedColor?.hex).toBe('#0000ff');
    });

    it('scrubs the background with Alt held', async () => {
      await drag({ altKey: true, end: 'pointerup' });
      expect(useEditorStore.getState().backgroundColor).toBe('#0000ff');
      expect(useEditorStore.getState().foregroundColor).toBe('#000000');
      expect(useEditorStore.getState().recentColors).toEqual(['#0000ff']);
    });

    it('Escape mid-drag restores the colour; the release then picks nothing', async () => {
      useEditorStore.setState({ hubOpen: false, backgroundColor: '#ffffff' });
      await drag({ end: 'pointerup', escape: true });
      expect(useEditorStore.getState().foregroundColor).toBe('#000000');
      expect(useEditorStore.getState().recentColors).toEqual([]);
      expect(useEditorStore.getState().lastPickedColor).toBeNull();
    });

    it('a cancelled drag restores the colour and adds nothing to Recent Colours', async () => {
      await drag({ end: 'pointercancel' });
      expect(useEditorStore.getState().foregroundColor).toBe('#000000');
      expect(useEditorStore.getState().recentColors).toEqual([]);
      expect(useEditorStore.getState().lastPickedColor).toBeNull();
    });
  });

  it('leaves Quick Mask painting untouched when Alt is held on Brush', () => {
    const bridge = bridgeRecorder();
    const { compositor, captureCompositeRectSample } = compositorStub([0x44, 0xcc, 0x88, 0xff]);
    const doc = createBlankDocument(64, 64, 'quick-mask');
    useEditorStore.setState({
      resourceBridge: bridge,
      document: doc,
      activeTool: 'brush',
      quickMaskActive: true,
      foregroundColor: '#000000',
    });

    const { result, unmount } = renderHook(() => useHarness({ compositor }));
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
    expect(result.current.cursorClass).toBe('cursor-crosshair');

    act(() => result.current.onPointerDown(makePointer('pointerdown', 12, 12, { altKey: true, button: 0 })));
    expect(captureCompositeRectSample).not.toHaveBeenCalled();
    expect(useEditorStore.getState().foregroundColor).toBe('#000000');
    act(() => result.current.endPointer(makePointer('pointerup', 12, 12, { altKey: true, button: 0 })));
    unmount();
  });

  describe('brush resize drag', () => {
    const RIGHT = { altKey: true, button: 2, buttons: 2 };
    const CTRL_ALT = { altKey: true, ctrlKey: true, button: 0, buttons: 1 };

    function start(tool: ToolId, press: typeof RIGHT | typeof CTRL_ALT) {
      const { compositor, captureCompositeRectSample } = compositorStub([0x12, 0x34, 0x56, 0xff]);
      useEditorStore.setState({
        resourceBridge: bridgeRecorder(), document: createBlankDocument(64, 64, 'resize'), activeTool: tool, hubOpen: false,
        toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 40, brushHardness: 50, brushTipId: null, eraserTipId: null },
      });
      const view = renderHook(() => useHarness({ compositor }));
      act(() => view.result.current.onPointerDown(makePointer('pointerdown', 20, 30, press)));
      act(() => view.result.current.onPointerMove(makePointer('pointermove', 50, 0, { ...press, button: -1 })));
      return { ...view, captureCompositeRectSample };
    }
    const brush = () => {
      const { brushSize, brushHardness } = useEditorStore.getState().toolOptions;
      return { brushSize, brushHardness };
    };
    const menu = () => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      window.document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };

    it.each([['brush', RIGHT], ['eraser', CTRL_ALT], ['clone', CTRL_ALT]] as const)('resizes %s around the press point without painting, picking or opening a menu', (tool, press) => {
      const { result, unmount, captureCompositeRectSample } = start(tool, press);
      expect(brush()).toEqual({ brushSize: 70, brushHardness: 61 });
      expect(result.current.state.brushCursorRef.current).toEqual({ x: 20, y: 30 });
      expect(result.current.state.brushResizeTextRef.current).toBe('70 px · 61%');
      // A repeating Alt keydown must not turn the ring into the Eyedropper.
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
      expect(result.current.state.pressBlockedRef.current).toBe(false);
      expect(result.current.cursorClass).toBe('cursor-crosshair');

      act(() => result.current.endPointer(makePointer('pointerup', 50, 0, { ...press, buttons: 0 })));
      expect(menu()).toBe(true);
      expect(result.current.state.brushResizeTextRef.current).toBeNull();
      expect(result.current.state.brushCursorRef.current).toEqual({ x: 50, y: 0 });
      act(() => result.current.onPointerMove(makePointer('pointermove', 60, 0)));
      expect(brush()).toEqual({ brushSize: 70, brushHardness: 61 });
      expect(captureCompositeRectSample).not.toHaveBeenCalled();
      expect(useEditorStore.getState().cloneSource).toBeNull();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      unmount();
    });

    it('Escape and a cancelled pointer put the brush back', () => {
      const escaped = start('brush', RIGHT);
      act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
      expect(brush()).toEqual({ brushSize: 40, brushHardness: 50 });
      act(() => escaped.result.current.onPointerMove(makePointer('pointermove', 60, 0, RIGHT)));
      expect(brush()).toEqual({ brushSize: 40, brushHardness: 50 });
      act(() => escaped.result.current.endPointer(makePointer('pointerup', 60, 0, { ...RIGHT, buttons: 0 })));
      expect(menu()).toBe(true);
      escaped.unmount();

      const cancelled = start('brush', RIGHT);
      act(() => cancelled.result.current.endPointer({ ...makePointer('pointerup', 60, 0, RIGHT), type: 'pointercancel' }));
      expect(brush()).toEqual({ brushSize: 40, brushHardness: 50 });
      cancelled.unmount();
    });

    it('stops at a move with no button down, when the release never arrived', () => {
      const { result, unmount } = start('brush', RIGHT);
      act(() => result.current.onPointerMove(makePointer('pointermove', 10, 10)));
      expect(brush()).toEqual({ brushSize: 70, brushHardness: 61 });
      expect(result.current.state.brushResizeTextRef.current).toBeNull();
      expect(result.current.state.brushCursorRef.current).toEqual({ x: 10, y: 10 });
      unmount();

      // The next thing the canvas hears may be a new press instead.
      const again = start('brush', RIGHT);
      act(() => again.result.current.onPointerDown(makePointer('pointerdown', 20, 30)));
      act(() => again.result.current.onPointerMove(makePointer('pointermove', 60, 30, { buttons: 1 })));
      expect(brush()).toEqual({ brushSize: 70, brushHardness: 61 });
      again.unmount();
    });
  });
});
