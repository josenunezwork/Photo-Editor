import { afterEach, describe, expect, it, vi } from 'vitest';

import { holdPhoto } from './otherPhoto';
import {
  handleOtherPhotoRequest,
  type CutThing,
  type OtherPhotoAnswer,
  type OtherPhotoRequest,
  type OtherPhotoState,
  type PhotoPixels,
} from './otherPhoto.worker';

const otherWorkerHarness = vi.hoisted(() => ({
  deferredRead: null as (() => void) | null,
  terminated: 0,
}));

vi.mock('./otherPhoto.worker?worker', () => ({
  default: class FakeOtherPhotoWorker {
    onmessage: ((event: MessageEvent<OtherPhotoAnswer>) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    private readonly state: OtherPhotoState = { photo: null };
    postMessage(request: OtherPhotoRequest) {
      if (request.kind === 'read' && request.fromLook) {
        otherWorkerHarness.deferredRead = () => {
          this.onmessage?.({
            data: { id: request.id, value: { width: request.width, height: request.height, data: new Uint8Array(request.width * request.height * 4).fill(77) } },
          } as MessageEvent<OtherPhotoAnswer>);
        };
        return;
      }
      queueMicrotask(() => {
        void handleOtherPhotoRequest(request, this.state).then(
          (value) => this.onmessage?.({ data: { id: request.id, value } } as MessageEvent<OtherPhotoAnswer>),
          (error) => this.onmessage?.({ data: { id: request.id, error: String(error) } } as MessageEvent<OtherPhotoAnswer>),
        );
      });
    }
    terminate() {
      otherWorkerHarness.terminated += 1;
    }
  },
}));

function filledRgba(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = rgba[0];
    data[at + 1] = rgba[1];
    data[at + 2] = rgba[2];
    data[at + 3] = rgba[3];
  }
  return data;
}

describe('otherPhoto.worker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    otherWorkerHarness.deferredRead = null;
    otherWorkerHarness.terminated = 0;
  });

  it('copies an ImageBitmap into RAM on open and closes it, so clearing the bitmap later cannot blank cut()', async () => {
    const width = 24, height = 24;
    let backing = filledRgba(width, height, [180, 90, 40, 255]);
    const close = vi.fn(() => { backing = new Uint8Array(width * height * 4); });

    class FakeImageBitmap {
      readonly width = width;
      readonly height = height;
      close = close;
    }

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      private pixels: Uint8ClampedArray;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this.pixels = new Uint8ClampedArray(w * h * 4);
      }
      getContext() {
        return {
          imageSmoothingQuality: 'high',
          clearRect: () => { this.pixels.fill(0); },
          putImageData: (image: { data: Uint8ClampedArray }) => { this.pixels.set(image.data); },
          drawImage: (_source: unknown, sx: number, sy: number, sw: number, sh: number) => {
            for (let row = 0; row < sh; row += 1) {
              const from = ((sy + row) * width + sx) * 4;
              this.pixels.set(backing.subarray(from, from + sw * 4), row * sw * 4);
            }
          },
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(this.pixels.slice(0, w * h * 4)),
          }),
        };
      }
    }

    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const state: OtherPhotoState = { photo: null };
    const bitmap = new FakeImageBitmap() as unknown as ImageBitmap;
    await handleOtherPhotoRequest({ id: 1, kind: 'open', photo: bitmap }, state);
    // The bitmap was read and closed immediately during open; its backing is now all zeros.
    expect(close).toHaveBeenCalledTimes(1);
    expect(backing.every((value) => value === 0)).toBe(true);

    const mark = new Float32Array(width * height);
    for (let y = 6; y < 18; y += 1) for (let x = 6; x < 18; x += 1) mark[y * width + x] = 1;
    const cut = await handleOtherPhotoRequest({ id: 2, kind: 'cut', mark, width, height }, state) as CutThing | null;
    expect(cut).not.toBeNull();
    let opaque = 0;
    for (let at = 0; at < cut!.mask.length; at += 1) {
      if (cut!.mask[at]! > 0.5 && cut!.data[at * 4 + 3]! === 255) opaque += 1;
    }
    expect(opaque).toBeGreaterThan(50);
  });

  it('returns null from cut() when the held pixels are all transparent', async () => {
    const width = 20, height = 20;
    const state: OtherPhotoState = { photo: null };
    await handleOtherPhotoRequest({ id: 1, kind: 'open', photo: { width, height, data: new Uint8Array(width * height * 4) } }, state);
    const mark = new Float32Array(width * height);
    for (let y = 5; y < 15; y += 1) for (let x = 5; x < 15; x += 1) mark[y * width + x] = 1;
    const cut = await handleOtherPhotoRequest({ id: 2, kind: 'cut', mark, width, height }, state);
    expect(cut).toBeNull();
  });

  it('reads from state.look without overwriting it when fromLook is true', async () => {
    const full = { width: 16, height: 16, data: filledRgba(16, 16, [10, 20, 30, 255]) };
    const look = { width: 8, height: 8, data: filledRgba(8, 8, [200, 100, 50, 255]) };
    const state: OtherPhotoState = { photo: full, look };
    const read = await handleOtherPhotoRequest({ id: 3, kind: 'read', width: 8, height: 8, keepLook: false, fromLook: true }, state) as PhotoPixels;
    expect([read.width, read.height]).toEqual([8, 8]);
    expect([read.data[0], read.data[1], read.data[2], read.data[3]]).toEqual([200, 100, 50, 255]);
    expect(state.look).toBe(look);
  });

  it('resolves readAsync to null immediately on per-press abort without closing the shared worker', async () => {
    const sessionAbort = new AbortController();
    const photo = await holdPhoto(
      { width: 16, height: 16, data: filledRgba(16, 16, [40, 80, 120, 255]) },
      { name: 'Photo', origin: {} },
      sessionAbort.signal,
    );
    const pressAbort = new AbortController();
    const pending = photo.readAsync!(8, pressAbort.signal);
    expect(otherWorkerHarness.deferredRead).not.toBeNull();
    pressAbort.abort();
    expect(await pending).toBeNull();
    // Even if the worker later replies, the worker stays alive for the next press until sessionAbort fires.
    otherWorkerHarness.deferredRead!();
    expect(otherWorkerHarness.terminated).toBe(0);
    sessionAbort.abort();
    expect(otherWorkerHarness.terminated).toBe(1);
  });
});
