import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { getReducedSelectionPreviewGrid, getSelectionBlockSummary } from '@/model/selectionBlockSummary';

import { createQuickSelectController, type QuickSelectController, type QuickSelectGesture, type QuickSelectPorts, type QuickSelectSource } from './quickSelectController';

const WIDTH = 120, HEIGHT = 80;
const at = (x: number, y: number) => y * WIDTH + x;

/** A red square on the left and a blue one on the right, on white. */
function squares(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
  for (let y = 20; y < 60; y += 1) {
    for (let x = 10; x < 50; x += 1) data.set([200, 40, 40], at(x, y) * 4);
    for (let x = 70; x < 110; x += 1) data.set([40, 60, 200], at(x, y) * 4);
  }
  return data;
}

function gesture(document: Document, points: { x: number; y: number }[], subtract = false): QuickSelectGesture {
  return { pointerId: 1, documentId: document.id, points, radius: 6, subtract, released: true, cancelled: false, wake: () => undefined };
}

describe('the Quick Selection stroke', () => {
  let controller: QuickSelectController | null = null;
  afterEach(() => controller?.dispose());

  async function open(selection: Selection | null = null, source: Partial<QuickSelectSource> = {}) {
    const state = { document: { ...createBlankDocument(WIDTH, HEIGHT, 'Squares'), selection } as Document };
    const read = vi.fn(() => Promise.resolve({ sourceKey: 'composite:1', pixels: { width: WIDTH, height: HEIGHT, data: squares() }, fromCache: false, readbackMs: 0 }));
    const ports = {
      document: () => state.document,
      source: () => ({ target: { layer: null, documentWidth: WIDTH, documentHeight: HEIGHT }, toSource: (point: { x: number; y: number }) => point, scale: 1, read, ...source }),
      preview: vi.fn<QuickSelectPorts['preview']>(),
      commit: vi.fn<QuickSelectPorts['commit']>((next) => { state.document = { ...state.document, selection: next }; }),
      failed: vi.fn(),
    };
    controller = await createQuickSelectController(ports, null);
    return { state, ports, run: controller.run };
  }

  it('previews while painting and commits once on release', async () => {
    const { state, ports, run } = await open();
    const stroke = { ...gesture(state.document, [{ x: 30, y: 40 }]), released: false };
    const done = run(stroke);
    await vi.waitFor(() => expect(ports.preview).toHaveBeenCalledTimes(1));
    expect(ports.commit).not.toHaveBeenCalled();
    const grid = getReducedSelectionPreviewGrid(ports.preview.mock.calls[0]![0]!)!;
    expect(grid.data[at(12, 22)]).toBe(1);
    expect(grid.data[at(80, 40)]).toBe(0);
    stroke.points.push({ x: 60, y: 40 }, { x: 90, y: 40 });
    stroke.wake();
    await vi.waitFor(() => expect(ports.preview).toHaveBeenCalledTimes(2));
    stroke.released = true;
    stroke.wake();
    await done;
    expect(ports.commit).toHaveBeenCalledTimes(1);
    expect(state.document.selection?.data[at(12, 22)]).toBe(1);
    expect(state.document.selection?.data[at(108, 58)]).toBe(1);
    expect(getSelectionBlockSummary(state.document.selection!)).not.toBeNull();
    expect(ports.preview.mock.lastCall).toEqual([null]);
  });

  it('adds to the selection, and takes away from it', async () => {
    const { state, ports, run } = await open();
    await run(gesture(state.document, [{ x: 30, y: 40 }]));
    await run(gesture(state.document, [{ x: 90, y: 40 }]));
    expect(state.document.selection?.bounds).toEqual({ x: 10, y: 20, w: 100, h: 40 });
    await run(gesture(state.document, [{ x: 30, y: 40 }], true));
    expect(state.document.selection?.bounds).toEqual({ x: 70, y: 20, w: 40, h: 40 });
    await run(gesture(state.document, [{ x: 90, y: 40 }], true));
    expect(state.document.selection).toBeNull();
    expect(ports.commit).toHaveBeenCalledTimes(4);
  });

  it('adds a stroke begun before the last one landed to its result', async () => {
    const { state, run } = await open();
    await Promise.all([run(gesture(state.document, [{ x: 30, y: 40 }])), run(gesture(state.document, [{ x: 90, y: 40 }]))]);
    expect(state.document.selection?.bounds).toEqual({ x: 10, y: 20, w: 100, h: 40 });
  });

  it('commits nothing when canceled, when the photo changed, or beside the photo', async () => {
    const { state, ports, run } = await open();
    const cancelled = { ...gesture(state.document, [{ x: 30, y: 40 }]), released: false };
    const first = run(cancelled);
    await vi.waitFor(() => expect(ports.preview).toHaveBeenCalled());
    cancelled.cancelled = true;
    cancelled.wake();
    await first;

    const late = { ...gesture(state.document, [{ x: 30, y: 40 }]), released: false };
    const second = run(late);
    await vi.waitFor(() => expect(ports.preview.mock.lastCall?.[0]).not.toBeNull());
    state.document = { ...state.document, revision: state.document.revision + 1 };
    late.released = true;
    late.wake();
    await second;

    await run(gesture(state.document, [{ x: -20, y: 40 }]));
    expect(ports.commit).not.toHaveBeenCalled();
    expect(ports.failed).not.toHaveBeenCalled();
    expect(ports.preview.mock.lastCall).toEqual([null]);
  });

  it('places a stroke read from a moved layer where the layer sits', async () => {
    const layer = { offset: { x: 5, y: 7 }, rotation: 0, size: { w: WIDTH, h: HEIGHT }, sourceSize: { w: WIDTH, h: HEIGHT }, quad: null };
    const { state, ports, run } = await open(null, {
      target: { layer, documentWidth: WIDTH, documentHeight: HEIGHT },
      toSource: ({ x, y }) => ({ x: x - 5, y: y - 7 }),
    });
    await run(gesture(state.document, [{ x: 35, y: 47 }]));
    expect(state.document.selection?.bounds).toEqual({ x: 15, y: 27, w: 40, h: 40 });
    expect(ports.preview.mock.calls[0]![0]!.bounds).toEqual({ x: 15, y: 27, w: 40, h: 40 });
  });

  it('keeps soft parts of the selection it adds to', async () => {
    const data = new Float32Array(WIDTH * HEIGHT);
    data[at(100, 5)] = 0.5;
    const { state, run } = await open(createSelectionFromNormalizedMask(WIDTH, HEIGHT, data));
    await run(gesture(state.document, [{ x: 30, y: 40 }]));
    expect(state.document.selection?.data[at(100, 5)]).toBe(0.5);
  });

  it('says so when the photo cannot be read', async () => {
    const { state, ports, run } = await open(null, { read: () => Promise.resolve(null) });
    await run(gesture(state.document, [{ x: 30, y: 40 }]));
    expect(ports.failed).toHaveBeenCalledTimes(1);
    expect(ports.commit).not.toHaveBeenCalled();
  });
});
