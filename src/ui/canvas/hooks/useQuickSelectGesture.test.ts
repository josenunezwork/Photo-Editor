// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { QuickSelectSource } from '@/tools/select/quickSelect/quickSelectController';

import { useQuickSelectGesture, type QuickSelectGesturePorts } from './useQuickSelectGesture';

const SIZE = 8;

/** The brush over a photo whose reads are counted and answered by hand. */
function pick(active = true) {
  const reads: { readonly document: Document; readonly answer: () => void }[] = [];
  const ports: { source: (document: Document) => QuickSelectSource | null } & QuickSelectGesturePorts = {
    source: (document) => ({
      target: { layer: null, documentWidth: SIZE, documentHeight: SIZE }, toSource: (point) => point, scale: 1,
      read: () => new Promise((resolve) => {
        reads.push({ document, answer: () => { resolve({ sourceKey: document.id, pixels: { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4) }, fromCache: false, readbackMs: 0 }); } });
      }),
    }),
    preview: vi.fn(), failed: vi.fn(), prepareThing: () => Promise.resolve(), findThing: vi.fn(() => Promise.resolve()),
  };
  const hook = renderHook(({ on }) => useQuickSelectGesture(on, { current: ports }), { initialProps: { on: active } });
  return { reads, ports, hook, wait: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); await vi.dynamicImportSettled(); }) };
}

describe('getting the photo ready for the Quick Selection brush', () => {
  const sent: unknown[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    vi.stubGlobal('Worker', class {
      addEventListener() {}
      postMessage(message: { body: { kind: string; key: string } }) { sent.push([message.body.kind, message.body.key]); }
      terminate() {}
    });
    useEditorStore.setState({ document: createBlankDocument(SIZE, SIZE, 'Photo') });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useEditorStore.setState({ document: null }); });

  it('reads the photo soon after the brush is picked, once, with no hover', async () => {
    const { reads, hook, wait } = pick();
    expect(reads).toHaveLength(0);
    await wait(150);
    expect(reads).toHaveLength(1);
    hook.result.current.hover();
    await wait(150);
    expect(reads).toHaveLength(1);
    reads[0]!.answer();
    await wait(0);
    expect(sent).toEqual([['source', reads[0]!.document.id]]);
  });

  it('reads nothing for a brush only passed through, or one not picked', async () => {
    const passed = pick();
    await passed.wait(50);
    passed.hook.rerender({ on: false });
    const never = pick(false);
    await never.wait(1000);
    expect([...passed.reads, ...never.reads]).toEqual([]);
  });

  it('drops a read the photo has moved on from, and reads the new one at the next hover', async () => {
    const { reads, hook, wait } = pick();
    await wait(150);
    const next = createBlankDocument(SIZE, SIZE, 'Another');
    useEditorStore.setState({ document: next });
    reads[0]!.answer();
    await wait(0);
    expect(sent).toEqual([]);
    hook.result.current.hover();
    await wait(0);
    reads[1]!.answer();
    await wait(0);
    expect(sent).toEqual([['source', next.id]]);
  });

  it('leaves the photo to a later hover when it cannot be read yet', async () => {
    const { reads, ports, hook, wait } = pick(false);
    const { source } = ports;
    ports.source = () => null;
    hook.rerender({ on: true });
    await wait(150);
    ports.source = source;
    hook.result.current.hover();
    await wait(0);
    expect(reads).toHaveLength(1);
  });
});

describe('a click where no patch can be claimed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', class {
      private readonly told: ((event: unknown) => void)[] = [];
      addEventListener(kind: string, tell: (event: unknown) => void) { if (kind === 'message') this.told.push(tell); }
      postMessage({ id, body: { kind } }: { id: number; body: { kind: string } }) {
        const body = kind === 'source' ? { kind: 'ready' } : kind === 'grow' ? { kind: 'preview', width: 1, height: 1, mask: new Float32Array(1).buffer } : { kind: 'mask', bounds: null };
        queueMicrotask(() => { for (const tell of this.told) tell({ data: { id, body } }); });
      }
      terminate() {}
    });
    useEditorStore.setState({ document: createBlankDocument(SIZE, SIZE, 'Photo') });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); useEditorStore.setState({ document: null }); });

  it('still looks for the thing, and selects nothing until it is found', async () => {
    const { reads, ports, hook, wait } = pick(), thing = createSelectionFromNormalizedMask(SIZE, SIZE, new Float32Array(SIZE * SIZE).fill(1), 0);
    let find = (): void => undefined;
    vi.mocked(ports.findThing).mockImplementation((_document, _point, show) => new Promise<void>((resolve) => { find = () => { show(thing); resolve(); }; }));
    await wait(500);
    reads[0]!.answer();
    const canvas = Object.assign(document.createElement('div'), { setPointerCapture: () => undefined, hasPointerCapture: () => false });
    const press = { pointerId: 1, clientX: 4, clientY: 4, shiftKey: false, currentTarget: canvas } as unknown as PointerEvent<HTMLElement>;
    hook.result.current.begin(press, { x: 4, y: 4 }, { size: 2, subtract: false });
    hook.result.current.end(press, false);
    await wait(100);
    for (const { answer } of reads) answer();
    await wait(100);
    expect(ports.failed).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.selection ?? null).toBeNull();
    expect(ports.findThing).toHaveBeenCalledOnce();
    act(find);
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 0, y: 0, w: SIZE, h: SIZE });
    act(() => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().document?.selection ?? null).toBeNull();
  });
});
