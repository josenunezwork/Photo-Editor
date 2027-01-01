// @vitest-environment jsdom
// The merges read the composite before the store sees their command, so the store cannot roll a
// stroke still in progress back for them. Each must do it before its first readback, or the merged
// pixels keep half a stroke that no History step owns.
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { registerLiveRasterGesture, useEditorStore } from '@/state/editorStore';
import { holdKeyForNextPhoto, isEditAfterLostClick, pressKeyHeldForNextPhoto } from '@/ui/canvas/keyHeldForNextPhoto';

import { countAsWork, saveAfterWork } from './saveAfterWork';
import { useLayerMergeActions } from './useLayerMergeActions';

afterEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('merges and a stroke still in progress', () => {
  it.each(['flattenImage', 'stampVisible', 'mergeDown'] as const)('%s rolls the stroke back before it reads the composite', (action) => {
    useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Photo'));
    useEditorStore.getState().addLayer();
    const order: string[] = [];
    const compositor = {
      drawnFrame: () => null,
      invalidate: vi.fn(),
      readCompositePixelsSrgb: vi.fn(() => {
        order.push('read');
        return { width: 16, height: 8, data: new Uint8Array(16 * 8 * 4) };
      }),
      uploadPixelsToLayer: vi.fn(),
    } as unknown as Compositor;
    const unregister = registerLiveRasterGesture(() => { order.push('roll back'); });

    try {
      const { result } = renderHook(() => useLayerMergeActions({
        commitCompletedDocumentResourceCommand: vi.fn(() => null),
        commitCropRef: { current: null },
        compositorRef: { current: compositor },
        deferHeavyWork: vi.fn(async () => {}),
        showToast: vi.fn(),
      }));
      result.current[action]();
    } finally {
      unregister();
    }

    expect(order.slice(0, 2)).toEqual(['roll back', 'read']);
  });
});

// A merge asked for before the stroke began still reads or publishes after awaits. The roll-back at
// its start cannot cover a stroke begun during them, so each later read and publication settles again.
describe('a stroke begun while a merge is under way', () => {
  it('a flatten whose read was in flight rolls the stroke back, says so, and reads again before it commits', async () => {
    // Above the size where the merge reads asynchronously.
    useEditorStore.getState().setDocument(createBlankDocument(2001, 2000, 'Photo'));
    useEditorStore.getState().addLayer();
    const order: string[] = [];
    let unregister: () => void = () => undefined;
    let finishRead!: () => void;
    const pixels = { width: 2001, height: 2000, data: new Uint8Array(2001 * 2000 * 4) };
    const compositor = {
      drawnFrame: () => null,
      invalidate: vi.fn(),
      readCompositePixelsSrgbAsync: vi.fn(() => new Promise((resolve) => {
        order.push('read in flight');
        finishRead = () => resolve(pixels);
      })),
      readCompositePixelsSrgb: vi.fn(() => { order.push('read again'); return pixels; }),
      uploadPixelsToLayer: vi.fn(() => { order.push('upload'); }),
    } as unknown as Compositor;
    let work: Promise<void> | void = undefined;

    try {
      const { result } = renderHook(() => useLayerMergeActions({
        commitCompletedDocumentResourceCommand: vi.fn(() => { order.push('commit'); return null; }),
        commitCropRef: { current: null },
        compositorRef: { current: compositor },
        deferHeavyWork: vi.fn(async (_label, run) => { work = run(); }),
        showToast: vi.fn(),
      }));
      result.current.flattenImage();
      await vi.waitFor(() => expect(order).toEqual(['read in flight']));

      let live = true;
      unregister = registerLiveRasterGesture((cause) => { live = false; order.push(`roll back ${cause}`); }, () => live);
      finishRead();
      await work;
    } finally {
      unregister();
    }

    expect(order.slice(0, 3)).toEqual(['read in flight', 'roll back arrival', 'read again']);
    expect(order).toContain('commit');
  });

  it('a multi-layer merge rolls back a stroke begun while its code loaded, before it reads its inputs', async () => {
    const layers = [0, 1].map((index) => createRasterLayer({ id: `input-${index}`, name: `Input ${index}`, width: 4, height: 4 }));
    useEditorStore.getState().setDocument(createDocument({ name: 'Inputs', width: 4, height: 4, layers, activeLayerId: 'input-0' }));
    useEditorStore.getState().setLayerSelection(['input-0', 'input-1'], 'input-0');
    const order: string[] = [];
    let unregister: () => void = () => undefined;
    const compositor = {
      drawnFrame: () => null,
      invalidate: vi.fn(),
      readCompositePixelsSrgb: vi.fn(() => { order.push('read'); return { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(128) }; }),
      uploadPixelsToLayer: vi.fn(),
    } as unknown as Compositor;

    try {
      const { result } = renderHook(() => useLayerMergeActions({
        commitCompletedDocumentResourceCommand: vi.fn(() => { order.push('commit'); return null; }),
        commitCropRef: { current: null },
        compositorRef: { current: compositor },
        deferHeavyWork: vi.fn(async (_label, run) => {
          // The person starts drawing after asking for the merge, while its kernel was loading.
          let live = true;
          unregister = registerLiveRasterGesture((cause) => { live = false; order.push(`roll back ${cause}`); }, () => live);
          await run();
        }),
        multiLayerMergeWorkerHost: null,
        showToast: vi.fn(),
      }));
      await result.current.runMultiLayerMerge('exposure-fusion');
    } finally {
      unregister();
    }

    expect(order).toEqual(['roll back arrival', 'read', 'read', 'commit']);
  });
});

it('a Save asked for during a stroke waits for its end, takes nothing back and saves once', async () => {
  vi.useFakeTimers();
  useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Photo'));
  let live = true;
  const rollBack = vi.fn();
  const save = vi.fn(async () => true);
  const unregister = registerLiveRasterGesture(rollBack, () => live);
  try {
    const ports = { applyOpenText: () => undefined, canvasIsAtWork: () => false, fileToWrite: () => undefined, save, say: vi.fn(), showSaving: vi.fn() };
    const asked = [saveAfterWork(() => ports), saveAfterWork(() => ports)];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).not.toHaveBeenCalled();
    live = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(Promise.all(asked)).resolves.toEqual([true, true]);
    expect(save).toHaveBeenCalledOnce();
    expect(rollBack).not.toHaveBeenCalled();
  } finally {
    unregister();
    vi.useRealTimers();
  }
});

it('a Save asked for while an edit is worked out waits for it and holds its result', async () => {
  vi.useFakeTimers();
  const photo = createBlankDocument(16, 8, 'Photo');
  useEditorStore.getState().setDocument(photo);
  const saved: Array<number | undefined> = [];
  const ports = { applyOpenText: () => undefined, canvasIsAtWork: () => false, fileToWrite: () => undefined, say: vi.fn(), showSaving: vi.fn(),
    save: async () => { saved.push(useEditorStore.getState().document?.layers.length); return true; } };
  try {
    const layers = photo.layers.length;
    void countAsWork(new Promise<void>((resolve) => { setTimeout(resolve, 5_000); }).then(() => { useEditorStore.getState().addLayer(); }));
    const asked = saveAfterWork(() => ports);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(asked).resolves.toBe(true);
    expect(saved).toEqual([layers + 1]);
  } finally {
    vi.useRealTimers();
  }
});

it('Cmd+S pressed while a photo is on its way saves that photo, whatever is pressed after it', () => {
  useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Next'));
  useEditorStore.setState({ hubOpen: false });
  useDocumentTabsStore.setState({ busy: true, activeTabId: 'first', arrivingTabId: 'next' });
  const saves: string[] = [];
  const hear = (event: KeyboardEvent) => { if (event.metaKey && event.key === 's') saves.push(useDocumentTabsStore.getState().activeTabId!); };
  window.addEventListener('keydown', hear);
  try {
    const press = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true });
    expect([press, press].map((event) => holdKeyForNextPhoto(event, () => false))).toEqual([false, false]);
    holdKeyForNextPhoto(new MouseEvent('pointerdown'), () => false);
    useDocumentTabsStore.setState({ busy: false, activeTabId: 'next', arrivingTabId: null });
    pressKeyHeldForNextPhoto(null);
    expect(saves).toEqual(['next']);
  } finally {
    window.removeEventListener('keydown', hear);
    useDocumentTabsStore.setState({ busy: false, activeTabId: null, arrivingTabId: null });
  }
});

it('a tool key pressed during a photo change outlives a click that is refused after it', () => {
  useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Next'));
  useEditorStore.setState({ hubOpen: false });
  useDocumentTabsStore.setState({ busy: true, activeTabId: 'next', arrivingTabId: null });
  const heard: string[] = [];
  const hear = (event: KeyboardEvent) => { heard.push(event.key); };
  window.addEventListener('keydown', hear);
  try {
    holdKeyForNextPhoto(new KeyboardEvent('keydown', { key: 'j' }), () => false);
    expect(holdKeyForNextPhoto(new MouseEvent('click'), () => false)).toBe(true);
    useDocumentTabsStore.setState({ busy: false });
    pressKeyHeldForNextPhoto(null);
    expect(heard).toEqual(['j']);
  } finally {
    window.removeEventListener('keydown', hear);
    useDocumentTabsStore.setState({ busy: false, activeTabId: null, arrivingTabId: null });
  }
});

it.each([
  { opacity: '1', picture: 'shows', made: ['pointerdown', 'pointerup', 'click', 'Delete'] },
  { opacity: '0.001', picture: 'is not drawn yet', made: [] },
])('a Delete never goes ahead of the click before it, made on a photo whose picture $picture', ({ made, opacity }) => {
  document.body.innerHTML = `<section id="canvas-workspace"><canvas data-canvas-tool-surface="true"></canvas></section><div data-arriving-photo="tab" style="opacity:${opacity}"></div>`;
  document.querySelector('section')!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 9, bottom: 9 }) as DOMRect;
  document.elementFromPoint = () => document.querySelector('canvas');
  vi.stubGlobal('PointerEvent', class extends MouseEvent { readonly pointerId = 1; readonly pointerType = 'mouse'; });
  useEditorStore.getState().setDocument(createBlankDocument(16, 8, 'Next'));
  useEditorStore.setState({ hubOpen: false });
  useDocumentTabsStore.setState({ busy: true, activeTabId: 'first', arrivingTabId: 'next' });
  const mouse = (type: string) => new PointerEvent(type, { bubbles: true, clientX: 5, clientY: 5, detail: type === 'click' ? 1 : 0 });
  const remove = new KeyboardEvent('keydown', { key: 'Delete' });
  const heard: string[] = [];
  const hear = (event: Event) => { heard.push(event instanceof KeyboardEvent ? event.key : event.type); };
  const names = ['pointerdown', 'pointerup', 'click', 'keydown'];
  try {
    holdKeyForNextPhoto(mouse('pointerdown'), () => false);
    window.dispatchEvent(mouse('pointerup'));
    holdKeyForNextPhoto(mouse('click'), () => false);
    holdKeyForNextPhoto(remove, () => false);
    useDocumentTabsStore.setState({ busy: false, activeTabId: 'next', arrivingTabId: null });
    for (const name of names) window.addEventListener(name, hear);
    pressKeyHeldForNextPhoto(null);
    expect(heard).toEqual(made);
    // Pressed again once the photo is here: it counts when the click did, or after the next one.
    expect([remove, mouse('pointerdown'), remove].map(isEditAfterLostClick)).toEqual([made.length === 0, false, false]);
  } finally {
    for (const name of names) window.removeEventListener(name, hear);
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    useDocumentTabsStore.setState({ busy: false, activeTabId: null, arrivingTabId: null });
  }
});
