// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from '@/ui/canvas/hooks/useCanvasInteraction';

import {
  buildCostMap,
  livewirePath,
  livewireRegion,
  type LivewireWorkerRequest,
} from './livewire';
import { createLivewireWorkerSession } from './livewire.worker';

class MockLivewireWorker {
  static instances: MockLivewireWorker[] = [];

  readonly posted: LivewireWorkerRequest[] = [];

  readonly transfers: Transferable[][] = [];

  terminated = false;

  readonly #listeners = new Map<string, Set<(event: MessageEvent) => void>>();

  readonly #session = createLivewireWorkerSession();

  constructor(_url: URL | string, _options?: WorkerOptions) {
    MockLivewireWorker.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = listener as (event: MessageEvent) => void;
    let bucket = this.#listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.#listeners.set(type, bucket);
    }
    bucket.add(fn);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = listener as (event: MessageEvent) => void;
    this.#listeners.get(type)?.delete(fn);
  }

  postMessage(message: LivewireWorkerRequest, transfer: Transferable[] = []): void {
    this.posted.push(message);
    this.transfers.push(transfer);
    queueMicrotask(() => {
      if (this.terminated) return;
      this.#session(message, (response) => {
        if (this.terminated) return;
        const event = { data: response } as MessageEvent;
        for (const listener of [...(this.#listeners.get('message') ?? [])]) {
          listener(event);
        }
      });
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

function makeVerticalEdgePixels(width: number, height: number, edgeX: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const v = x >= edgeX ? 240 : 20;
      data[off] = v;
      data[off + 1] = v;
      data[off + 2] = v;
      data[off + 3] = 255;
    }
  }
  return data;
}

function makeHarness(width: number, height: number, pixels: Uint8Array) {
  let latestInteraction: ReturnType<typeof useCanvasInteractionState>['interaction'] = null;
  const compositor = {
    isContextLost: () => false,
    readCompositePixelsSrgb: () => ({ width, height, data: pixels }),
    readLayerPixelsSrgb: () => ({ width, height, data: pixels }),
  } as unknown as Compositor;

  function Canvas() {
    const state = useCanvasInteractionState();
    latestInteraction = state.interaction;
    const editor = useEditorStore();
    const containerRef = useRef<HTMLElement | null>(null);
    const compositorRef = useRef<Compositor | null>(compositor);
    const ports: CanvasInteractionPorts = {
      state,
      containerRef,
      compositorRef,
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
      showToast: vi.fn(),
      setCursor: editor.setCursor,
      beginInlineTextEdit: () => false,
      commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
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
      activeRasterLayer: activeLayerOf,
    };
    const handlers = useCanvasInteraction(ports);
    return createElement('section', {
      'aria-label': 'Canvas',
      id: 'canvas-workspace',
      onClick: handlers.onCanvasClick,
      onDoubleClick: handlers.onCanvasDoubleClick,
      onPointerDown: handlers.onPointerDown,
      onPointerMove: handlers.onPointerMove,
      onPointerUp: handlers.endPointer,
      onPointerCancel: handlers.endPointer,
      ref: containerRef,
      tabIndex: -1,
    });
  }

  render(createElement(Canvas));
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return { canvas, getInteraction: () => latestInteraction };
}

function pointerEvent(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === 'pointerdown' ? 1 : 0,
    detail: 0,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function clickAnchor(canvas: HTMLElement, x: number, y: number) {
  pointerEvent(canvas, 'pointerdown', x, y);
  pointerEvent(canvas, 'pointerup', x, y);
  fireEvent.click(canvas, { detail: 1, clientX: x, clientY: y });
}

describe('useCanvasInteraction magnetic lasso off-main-thread livewire', () => {
  const originalWorker = globalThis.Worker;
  const originalRaf = window.requestAnimationFrame;
  const originalCancelRaf = window.cancelAnimationFrame;
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;

  const flushRafAndMicrotasks = async () => {
    await act(async () => {
      const pending = rafQueue.splice(0);
      for (const frame of pending) {
        frame.cb(performance.now());
      }
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  beforeEach(() => {
    MockLivewireWorker.instances = [];
    rafQueue = [];
    nextRafId = 1;
    window.requestAnimationFrame = (cb) => {
      const id = nextRafId;
      nextRafId += 1;
      rafQueue.push({ id, cb });
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    };
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(300, 300, 'Livewire worker test'));
    store.setActiveTool('magneticLasso');
    store.updateToolOptions({
      magneticContrast: 50,
      magneticSampleMerged: true,
      selectionMode: 'replace',
      featherRadius: 0,
    });
    useEditorStore.setState({
      experienceMode: 'pro',
      hubOpen: false,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
    globalThis.Worker = originalWorker;
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
  });

  it('offloads new regions to livewire.worker, traces inside-region moves synchronously, reuses uploaded pixels, and disposes on Escape', async () => {
    globalThis.Worker = MockLivewireWorker as unknown as typeof Worker;
    const pixels = makeVerticalEdgePixels(300, 300, 100);
    const { canvas, getInteraction } = makeHarness(300, 300, pixels);

    clickAnchor(canvas, 100, 20);
    pointerEvent(canvas, 'pointermove', 100, 80);
    await flushRafAndMicrotasks();

    expect(MockLivewireWorker.instances).toHaveLength(1);
    const worker = MockLivewireWorker.instances[0]!;
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0]!.uploadSource).not.toBeNull();
    expect(worker.transfers[0]).toHaveLength(1);

    const draft1 = getInteraction();
    expect(draft1?.type).toBe('magneticLasso');
    if (draft1?.type !== 'magneticLasso') return;
    expect(draft1.livePathFallback).toBe(false);
    const expectedRegion1 = livewireRegion({ x: 100, y: 20 }, { x: 100, y: 80 }, { width: 300, height: 300 });
    const expectedPath1 = livewirePath(
      buildCostMap({ width: 300, height: 300, data: pixels }, expectedRegion1, { contrast: 50 }),
      { x: 100, y: 20 },
      { x: 100, y: 80 },
    );
    expect(draft1.livePath).toEqual(expectedPath1);

    // Move cursor INSIDE the already-solved padded region: zero additional worker posts.
    pointerEvent(canvas, 'pointermove', 100, 95);
    await flushRafAndMicrotasks();
    expect(worker.posted).toHaveLength(1);
    const draft2 = getInteraction();
    expect(draft2?.type).toBe('magneticLasso');
    if (draft2?.type !== 'magneticLasso') return;
    expect(draft2.livePathFallback).toBe(false);
    expect(draft2.livePath[draft2.livePath.length - 1]).toEqual({ x: 100, y: 95 });

    // Move cursor OUTSIDE the solved region (y = 220 > 80 + 64 = 144): second worker post uploads 0 bytes.
    pointerEvent(canvas, 'pointermove', 100, 220);
    await flushRafAndMicrotasks();
    expect(worker.posted).toHaveLength(2);
    expect(worker.posted[1]!.uploadSource).toBeNull();
    expect(worker.transfers[1]).toHaveLength(0);
    const draft3 = getInteraction();
    expect(draft3?.type).toBe('magneticLasso');
    if (draft3?.type !== 'magneticLasso') return;
    expect(draft3.livePathFallback).toBe(false);
    expect(draft3.livePath[draft3.livePath.length - 1]).toEqual({ x: 100, y: 220 });

    // Escape abandons the trace and terminates the worker to release the uploaded pixel buffer.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(worker.terminated).toBe(true);
    expect(getInteraction()).toBeNull();
  });

  it('falls back synchronously to the exact same livewire path when Worker is unavailable', async () => {
    globalThis.Worker = undefined as unknown as typeof Worker;
    const pixels = makeVerticalEdgePixels(300, 300, 100);
    const { canvas, getInteraction } = makeHarness(300, 300, pixels);

    clickAnchor(canvas, 100, 20);
    pointerEvent(canvas, 'pointermove', 100, 80);
    await flushRafAndMicrotasks();

    expect(MockLivewireWorker.instances).toHaveLength(0);
    const draft = getInteraction();
    expect(draft?.type).toBe('magneticLasso');
    if (draft?.type !== 'magneticLasso') return;
    expect(draft.livePathFallback).toBe(false);

    const expectedRegion = livewireRegion({ x: 100, y: 20 }, { x: 100, y: 80 }, { width: 300, height: 300 });
    const expectedPath = livewirePath(
      buildCostMap({ width: 300, height: 300, data: pixels }, expectedRegion, { contrast: 50 }),
      { x: 100, y: 20 },
      { x: 100, y: 80 },
    );
    expect(draft.livePath).toEqual(expectedPath);
  });
});
