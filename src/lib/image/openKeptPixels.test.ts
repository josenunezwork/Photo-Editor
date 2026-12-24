/** Placing a HEIC decodes it once: the size check's pixels are the ones uploaded, and none stay behind however the place ends. */
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ResourceManager } from '@/engine/ResourceManager';
import type { ForeignImageDecodeReply, ForeignImageDecodeRequest } from './decodeWorkerClient';
import { decodeToLayer, probePlacedImageSourceSize } from './open';

const worker = vi.hoisted(() => ({ requests: [] as unknown[], reply: null as (() => unknown) | null }));
vi.mock('./decodeWorkerClient', async original => ({
  ...await original<typeof import('./decodeWorkerClient')>(),
  // A plain function: a `vi.fn` would keep every reply it gave, and the pixels with it.
  decodeForeignImageInWorker: async (request: unknown) => { worker.requests.push(request); return worker.reply!(); },
}));

const HEIC = readFileSync(new URL('../../../tests/fixtures/formats/heic.heic', import.meta.url));
const heicFile = () => new File([HEIC], 'photo.heic', { type: 'image/heic' });
const foreign = { width: 3, height: 2, iccProfile: null };
const resources = () => ({ createLayerSourceTexture: () => undefined, dispose: () => undefined }) as unknown as ResourceManager;
const place = (file: File, probe: Awaited<ReturnType<typeof probePlacedImageSourceSize>>, upload: (id: string, source: TexImageSource) => void, maxTextureSize = 16) =>
  decodeToLayer(file, resources(), upload, { x: 0, y: 0 }, { maxTextureSize, probe });

class FakeBitmap {
  closed = 0;
  close() { this.closed += 1; }
}

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;
async function isCollected(ref: WeakRef<object>): Promise<boolean> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise(resolve => setTimeout(resolve, 0));
    collect();
  }
  return ref.deref() === undefined;
}

describe('the pixels a placed HEIC was measured from', () => {
  let made = null as WeakRef<object> | null;
  beforeEach(() => {
    worker.requests.length = 0;
    made = null;
    worker.reply = (): ForeignImageDecodeReply => {
      const data = new Uint8Array(24).fill(7);
      made = new WeakRef(data.buffer);
      return { pixels: { width: 3, height: 2, data }, foreign };
    };
    vi.stubGlobal('document', {});
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('ImageBitmap', FakeBitmap);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('are uploaded without a second decode, then belong to nobody', async () => {
    const file = heicFile();
    const probe = await probePlacedImageSourceSize(file, 16, { keepPixels: true });
    expect(probe).toMatchObject({ width: 3, height: 2, source: { width: 3, height: 2 } });
    const seen: number[] = [];
    const { layer } = await place(file, probe, (_, source) => { seen.push(...(source as ImageData).data); });
    expect(layer.size).toEqual({ w: 3, h: 2 });
    expect(seen).toEqual(Array.from({ length: 24 }, () => 7));
    // The browser converts a profile's colours when the photo is placed, so its pixels stay the ones a place always gave.
    expect(worker.requests).toEqual([{ foreign: 'surface', file, maxTextureSize: 16, browserColour: true } satisfies ForeignImageDecodeRequest]);
    expect(await isCollected(made!)).toBe(true);
    expect(probe.kept!.take()).toBeNull();
  });

  it('are freed by a release while the measurement is still held', async () => {
    const probe = await probePlacedImageSourceSize(heicFile(), 16, { keepPixels: true });
    expect(await isCollected(made!)).toBe(false);
    probe.kept!.release();
    expect(await isCollected(made!)).toBe(true);
    expect(probe.kept!.take()).toBeNull();
  });

  it('are not kept for a caller that did not ask', async () => {
    worker.reply = () => ({ png: new File([], 'photo.heic', { type: 'image/png' }), width: 3, height: 2 });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
    vi.stubGlobal('Image', class { naturalWidth = 3; naturalHeight = 2; onload: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    expect((await probePlacedImageSourceSize(heicFile(), 16)).kept).toBeUndefined();
  });

  it('close a bitmap once on release, after a failed upload, and when they no longer fit', async () => {
    const bitmaps: FakeBitmap[] = [];
    worker.reply = () => { const bitmap = new FakeBitmap(); bitmaps.push(bitmap); return { bitmap, foreign }; };
    const released = await probePlacedImageSourceSize(heicFile(), 16, { keepPixels: true });
    released.kept!.release();
    released.kept!.release();
    expect(bitmaps.map(each => each.closed)).toEqual([1]);

    const file = heicFile();
    const failing = await probePlacedImageSourceSize(file, 16, { keepPixels: true });
    await expect(place(file, failing, () => { throw new Error('upload failed'); })).rejects.toThrow('upload failed');
    failing.kept!.release();
    expect(bitmaps.map(each => each.closed)).toEqual([1, 1]);

    const tooLarge = await probePlacedImageSourceSize(file, 16, { keepPixels: true });
    worker.reply = () => { throw Object.assign(new Error('stopped'), { name: 'ImageDecodeStalledError' }); };
    await expect(place(file, tooLarge, () => undefined, 2)).rejects.toThrow('stopped');
    expect(bitmaps.map(each => each.closed)).toEqual([1, 1, 1]);
  });
});
