// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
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
