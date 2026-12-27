import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { DrawnLayer } from '@/state/slices/addFromAnotherPhoto';
import { applySelectionFill, prepareSelectionFill } from '@/ui/canvas/pixelOps/selectionFill';
import type { SelectionFillOutcome, SelectionFillRunOptions } from '@/ui/canvas/pixelOps/selectionFillWorkerHost';
import type { OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';
import type { CutThing, PixelBox } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import {
  applyGroundFill,
  createLiftThingWorkerState,
  handleLiftThingRequest,
  prepareGroundFill,
  type LiftThingReply,
  type LiftThingRequest,
  type PreparedGroundFill,
} from './liftThing.worker';
import { liftThing, type PhotoHere } from './liftThing';
import type { MayBeShadow } from './thingShadow';

interface FillCall {
  readonly region: PreparedGroundFill['region'];
  readonly idea: SelectionFillRunOptions['idea'];
}

const fillCalls: FillCall[] = [];
let fillHandler: (prepared: PreparedGroundFill, options: SelectionFillRunOptions) => Promise<SelectionFillOutcome> = async () => ({ kind: 'failed', reason: 'unset' });
let fakeBeside: MayBeShadow | null = null;
let terminatedWorkers = 0;
let triggerWorkerError: (() => void) | null = null;

vi.mock('./liftThing.worker?worker', () => ({
  default: class FakeLiftThingWorker {
    onmessage: ((event: MessageEvent<LiftThingReply>) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    private terminated = false;
    private readonly state = createLiftThingWorkerState();

    constructor() {
      triggerWorkerError = () => { this.onerror?.(); };
    }

    postMessage(request: LiftThingRequest): void {
      if (this.terminated) return;
      const { reply } = handleLiftThingRequest(request, this.state);
      queueMicrotask(() => {
        if (!this.terminated) this.onmessage?.({ data: reply } as MessageEvent<LiftThingReply>);
      });
    }

    terminate(): void {
      if (!this.terminated) {
        this.terminated = true;
        terminatedWorkers += 1;
      }
    }
  },
}));

vi.mock('./thingShadow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./thingShadow')>();
  return {
    ...actual,
    darkBesideIn: (...args: Parameters<typeof actual.darkBesideIn>) => fakeBeside ?? actual.darkBesideIn(...args),
  };
});

vi.mock('@/ui/canvas/pixelOps/selectionFillWorkerFactory', () => ({
  createSelectionFillWorker: () => ({}) as Worker,
  runSelectionFillWorker: (_create: () => Worker, prepared: PreparedGroundFill, options: SelectionFillRunOptions) => {
    fillCalls.push({ region: { ...prepared.region }, idea: options.idea });
    return fillHandler(prepared, options);
  },
}));

function solidPixels(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = rgba[0]; out[i + 1] = rgba[1]; out[i + 2] = rgba[2]; out[i + 3] = rgba[3];
  }
  return out;
}

function makeScene(): { readonly here: PhotoHere; readonly addDrawnLayers: ReturnType<typeof vi.fn> } {
  const width = 240, height = 180;
  const doc = createBlankDocument(width, height);
  const fullData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const inThing = x >= 60 && x < 110 && y >= 50 && y < 110;
      const inShadow = x >= 110 && x < 170 && y >= 50 && y < 110;
      const color = inThing ? [180, 90, 60] : inShadow ? [110, 105, 100] : [220, 210, 200];
      fullData[i] = color[0]!; fullData[i + 1] = color[1]!; fullData[i + 2] = color[2]!; fullData[i + 3] = 255;
    }
  }
  const cutW = 50, cutH = 60;
  const cutData = new Uint8Array(cutW * cutH * 4);
  const cutMask = new Float32Array(cutW * cutH).fill(1);
  for (let i = 0; i < cutData.length; i += 4) {
    cutData[i] = 180; cutData[i + 1] = 90; cutData[i + 2] = 60; cutData[i + 3] = 255;
  }
  const cut: CutThing = { width: cutW, height: cutH, data: cutData, mask: cutMask, box: { x: 0, y: 0, w: cutW, h: cutH }, at: { x: 60, y: 50 } };
  const photo = {
    origin: {},
    cut: async () => ({ ...cut, data: cut.data.slice(), mask: cut.mask.slice() }),
    read: () => ({ width: 48, height: 36, data: new Uint8Array(48 * 36 * 4).fill(255) }),
  } as unknown as OtherPhoto;
  const renderer = {
    readCompositeRegionPixelsSrgbAsync: async (_doc: unknown, rect: PixelBox): Promise<ReadbackPixels> => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let row = 0; row < rect.h; row += 1) {
        const from = ((rect.y + row) * width + rect.x) * 4;
        data.set(fullData.subarray(from, from + rect.w * 4), row * rect.w * 4);
      }
      return { width: rect.w, height: rect.h, data };
    },
  } as unknown as Compositor;
  const addDrawnLayers = vi.fn(() => true);
  useEditorStore.setState({ document: doc, addDrawnLayers } as unknown as Partial<ReturnType<typeof useEditorStore.getState>>);
  return { here: { at: 1, below: doc, document: doc, parentId: null, photo, renderer }, addDrawnLayers };
}

const initialStore = useEditorStore.getState();

afterEach(() => {
  fillCalls.length = 0;
  fakeBeside = null;
  terminatedWorkers = 0;
  triggerWorkerError = null;
  useEditorStore.setState(initialStore);
});

describe('liftThing', () => {
  it('draws the first ground small without an idea, the kept ground at full size with an idea, and never more than two', async () => {
    const { here, addDrawnLayers } = makeScene();
    const mask = new Uint8Array(48 * 36);
    for (let cy = 10; cy < 22; cy += 1) for (let cx = 22; cx < 34; cx += 1) mask[cy * 48 + cx] = 3;
    fakeBeside = { mask, width: 48, height: 36, zoom: 5 };

    fillHandler = async (prepared) => ({
      kind: 'ok',
      pixels: solidPixels(prepared.region.w, prepared.region.h, fillCalls.length === 1 ? [218, 208, 198, 255] : [224, 214, 204, 255]),
    });

    const ok = await liftThing(here, new Float32Array(4), new AbortController().signal);
    expect(ok).toBe(true);
    expect(fillCalls).toHaveLength(2);
    // First ground: shrunk by floor(zoom) = 5 and never asks for the fill model.
    expect(fillCalls[0]!.idea).toBeUndefined();
    expect(fillCalls[0]!.region.w).toBeLessThanOrEqual(48);
    expect(fillCalls[0]!.region.h).toBeLessThanOrEqual(36);
    // Second (kept) ground: full size and keeps idea: 'ask', even though every dark cell turned out to be shadow.
    expect(fillCalls[1]!.idea).toBe('ask');
    expect(fillCalls[1]!.region.w).toBe(240);
    expect(fillCalls[1]!.region.h).toBe(180);

    expect(addDrawnLayers).toHaveBeenCalledTimes(1);
    const drawn = (addDrawnLayers.mock.calls[0] as unknown[])[2] as readonly DrawnLayer[];
    const behind = drawn.find(({ layer }) => layer.name === 'Filled Place')!;
    const moved = drawn.find(({ layer }) => layer.name === 'Moved Thing')!;
    // Kept ground pixels come from the full-size second fill ([224, 214, 204]), never the small first fill ([218, 208, 198]).
    const centerIdx = ((80 - behind.layer.offset.y) * behind.layer.size.w + (85 - behind.layer.offset.x)) * 4;
    expect([behind.data[centerIdx], behind.data[centerIdx + 1], behind.data[centerIdx + 2]]).toEqual([224, 214, 204]);
    // Shadow beside the thing (x >= 110) moves with it.
    expect(moved.layer.offset.x + moved.layer.size.w).toBeGreaterThan(120);
    expect(terminatedWorkers).toBe(1);
  });

  it('draws only once at full size when no dark place is found', async () => {
    const { here } = makeScene();
    fakeBeside = null;
    fillHandler = async (prepared) => ({ kind: 'ok', pixels: solidPixels(prepared.region.w, prepared.region.h, [220, 210, 200, 255]) });
    // Ensure real darkBesideIn returns null on uniform white source.
    const ok = await liftThing(here, new Float32Array(4), new AbortController().signal);
    expect(ok).toBe(true);
    expect(fillCalls).toHaveLength(1);
    expect(fillCalls[0]!.idea).toBe('ask');
    // Unshrunk full-resolution fill around the 50x60 cut-out plus rim and 64 px surround margin.
    expect(fillCalls[0]!.region.w).toBeGreaterThanOrEqual(50 + 64);
    expect(fillCalls[0]!.region.h).toBeGreaterThanOrEqual(60 + 64);
  });

  it('stops cleanly on abort without adding layers', async () => {
    const { here, addDrawnLayers } = makeScene();
    const mask = new Uint8Array(48 * 36);
    for (let cy = 10; cy < 22; cy += 1) for (let cx = 22; cx < 34; cx += 1) mask[cy * 48 + cx] = 3;
    fakeBeside = { mask, width: 48, height: 36, zoom: 5 };
    const ac = new AbortController();
    fillHandler = async () => {
      ac.abort();
      return { kind: 'cancelled' };
    };
    const ok = await liftThing(here, new Float32Array(4), ac.signal);
    expect(ok).toBe(false);
    expect(addDrawnLayers).not.toHaveBeenCalled();
    expect(terminatedWorkers).toBe(1);
  });

  it('resolves to false without hanging when the worker errors between requests', async () => {
    const { here, addDrawnLayers } = makeScene();
    const read = here.renderer.readCompositeRegionPixelsSrgbAsync.bind(here.renderer);
    (here.renderer as { readCompositeRegionPixelsSrgbAsync: typeof read }).readCompositeRegionPixelsSrgbAsync = async (...args) => {
      // Worker dies after `beside` while the page is awaiting GPU readback before `setup`.
      triggerWorkerError?.();
      return read(...args);
    };
    const ok = await liftThing(here, new Float32Array(4), new AbortController().signal);
    expect(ok).toBe(false);
    expect(fillCalls).toHaveLength(0);
    expect(addDrawnLayers).not.toHaveBeenCalled();
    expect(terminatedWorkers).toBe(1);
  });

  it('matches prepareSelectionFill and applySelectionFill byte for byte when unshrunk', () => {
    const width = 96, height = 72;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = (i * 13) & 255;
      data[i * 4 + 1] = (i * 29 + 7) & 255;
      data[i * 4 + 2] = (i * 53 + 19) & 255;
      data[i * 4 + 3] = 255;
    }
    const before: ReadbackPixels = { width, height, data };
    const place: PixelBox = { x: 16, y: 12, w: 60, h: 44 };
    const taken = new Float32Array(place.w * place.h);
    const hole = new Float32Array(width * height);
    for (let y = 8; y < 34; y += 1) {
      for (let x = 10; x < 48; x += 1) {
        const edge = Math.min(x - 10, 47 - x, y - 8, 33 - y);
        const share = edge < 4 ? (edge + 1) / 5 : 1;
        taken[y * place.w + x] = share;
        hole[(place.y + y) * width + place.x + x] = share;
      }
    }

    const refPrep = prepareSelectionFill(createRasterLayer({ name: '', width, height }), before, createSelectionFromNormalizedMask(width, height, hole), 'texture');
    if ('skip' in refPrep) throw new Error('unexpected skip');
    const ownPrep = prepareGroundFill(before, taken, place);
    expect(ownPrep).not.toBeNull();
    expect(ownPrep!.work.region).toEqual(refPrep.region);
    expect(ownPrep!.work.pixels).toEqual(refPrep.pixels);
    expect(ownPrep!.work.state).toEqual(refPrep.state);

    const filled = solidPixels(refPrep.region.w, refPrep.region.h, [123, 145, 167, 255]);
    const refApplied = applySelectionFill(refPrep, filled);
    const refGround = new Uint8Array(place.w * place.h * 4);
    for (let row = 0; row < place.h; row += 1) {
      const from = ((place.y + row) * width + place.x) * 4;
      refGround.set(data.subarray(from, from + place.w * 4), row * place.w * 4);
    }
    for (let y = 0; y < refApplied.rect.h; y += 1) {
      refGround.set(
        refApplied.output.subarray(y * refApplied.rect.w * 4, (y + 1) * refApplied.rect.w * 4),
        ((y + refApplied.rect.y - place.y) * place.w + refApplied.rect.x - place.x) * 4,
      );
    }
    const ownGround = applyGroundFill(before, place, ownPrep!.meta, filled);
    expect(ownGround).toEqual(refGround);
  });
});
