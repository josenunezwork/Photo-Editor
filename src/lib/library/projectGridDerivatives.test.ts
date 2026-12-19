import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearGridDerivatives,
  deleteGridDerivative,
  MAX_GRID_DERIVATIVE_BYTES,
  MAX_GRID_DERIVATIVES,
  readGridDerivative,
  resetGridDerivativeStoreForTests,
  writeGridDerivative,
} from './projectGridDerivativeStore';
import { renderProjectThumbnail } from './projectThumbnailRender';

/**
 * Counts how often a stored photo's full-size composite is inflated to draw its grid preview, and
 * how large an image each tile is given.
 */

const fitted = vi.hoisted(() => vi.fn());
vi.mock('./projectSnapshotCompositeRead', () => ({ loadSnapshotFittedComposite: fitted }));

function stubCanvas(): void {
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { putImageData: () => undefined, drawImage: () => undefined }; }
    async convertToBlob() { return new Blob([`webp-${this.width}x${this.height}`], { type: 'image/webp' }); }
  });
  // Decodes the fake WebP above back to its size, and resizes when asked.
  vi.stubGlobal('createImageBitmap', async (source: Blob | { width: number; height: number }, options?: { resizeWidth?: number; resizeHeight?: number }) => {
    let width: number;
    let height: number;
    if (source instanceof Blob) {
      const match = /webp-(\d+)x(\d+)/u.exec(await source.text())!;
      width = Number(match[1]);
      height = Number(match[2]);
    } else {
      ({ width, height } = source);
    }
    return { width: options?.resizeWidth ?? width, height: options?.resizeHeight ?? height, close: () => undefined };
  });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  resetGridDerivativeStoreForTests();
  stubCanvas();
  fitted.mockImplementation(async (_id: string, edge: number) => {
    const height = edge;
    const width = Math.round(edge * 2 / 3);
    return { pixels: { width, height, data: new Uint8Array(width * height * 4) }, sourceWidth: 4000, sourceHeight: 6000 };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  resetGridDerivativeStoreForTests();
});

const snapshot = (tileDocumentId: string, edge: number) => ({ source: { kind: 'snapshot' as const, tileDocumentId }, edge });

describe('kept grid previews of stored photos', () => {
  it('inflates a stored composite once across visits and tile sizes, and gives each tile its own size', async () => {
    const small = await renderProjectThumbnail(snapshot('photo-48mp', 360));
    // A later visit (new worker, empty session cache), a larger tile and a smaller one.
    resetGridDerivativeStoreForTests();
    const large = await renderProjectThumbnail(snapshot('photo-48mp', 900));
    const smaller = await renderProjectThumbnail(snapshot('photo-48mp', 240));

    expect(fitted).toHaveBeenCalledTimes(1);
    expect(fitted).toHaveBeenCalledWith('photo-48mp', 1024);
    expect((await readGridDerivative('photo-48mp'))?.edge).toBe(1024);
    // Decoded size per tile follows the tile, not the kept 1024 px preview.
    expect([small?.renderedEdge, large?.renderedEdge, smaller?.renderedEdge]).toEqual([360, 900, 240]);
  });

  it('decodes a visible grid of small tiles at their size', async () => {
    let decodedBytes = 0;
    for (let index = 0; index < 24; index += 1) {
      const rendered = await renderProjectThumbnail(snapshot(`grid-${index}`, 360));
      decodedBytes += rendered!.renderedEdge * Math.round(rendered!.renderedEdge * 2 / 3) * 4;
    }
    // 24 tiles at 360 px, as before the previews were kept; 1024 px each would be about 8x this.
    expect(decodedBytes).toBe(24 * 360 * 240 * 4);
  });

  it('stores nothing for a snapshot deleted while its preview was rendering', async () => {
    fitted.mockImplementationOnce(async () => {
      await deleteGridDerivative('deleted-mid-render');
      return { pixels: { width: 683, height: 1024, data: new Uint8Array(683 * 1024 * 4) }, sourceWidth: 4000, sourceHeight: 6000 };
    });
    expect(await renderProjectThumbnail(snapshot('deleted-mid-render', 360))).not.toBeNull();
    expect(await readGridDerivative('deleted-mid-render')).toBeNull();
  });

  it('keeps each snapshot apart', async () => {
    await renderProjectThumbnail(snapshot('a', 360));
    await renderProjectThumbnail(snapshot('b', 360));
    expect(fitted.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    expect(await readGridDerivative('a')).not.toBeNull();
    expect(await readGridDerivative('c')).toBeNull();
  });

  it('ignores a kept entry that is not a local image', async () => {
    await writeGridDerivative('tampered', { edge: 1024, displayUrl: 'https://example.test/x.webp' });
    const rendered = await renderProjectThumbnail(snapshot('tampered', 360));
    expect(fitted).toHaveBeenCalledOnce();
    expect(rendered?.displayUrl.startsWith('data:image/webp;base64,')).toBe(true);
  });

  it('renders as before when storage is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    resetGridDerivativeStoreForTests();
    await renderProjectThumbnail(snapshot('no-storage', 360));
    await renderProjectThumbnail(snapshot('no-storage', 360));
    expect(fitted).toHaveBeenCalledTimes(2);
  });

  it('keeps the newest entries within the byte cap', async () => {
    const big = `data:image/webp;base64,${'A'.repeat(Math.floor(MAX_GRID_DERIVATIVE_BYTES / 4))}`;
    let now = 1;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    for (let index = 0; index < 5; index += 1) await writeGridDerivative(`big${index}`, { edge: 1024, displayUrl: big });
    expect(await readGridDerivative('big0')).toBeNull();
    expect(await readGridDerivative('big1')).toBeNull();
    expect(await readGridDerivative('big2')).not.toBeNull();
    expect(await readGridDerivative('big4')).not.toBeNull();
  });

  it('keeps at most the newest entries by count', async () => {
    const entry = { edge: 8, displayUrl: 'data:image/webp;base64,AA==' };
    let now = 1;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    for (let index = 0; index <= MAX_GRID_DERIVATIVES; index += 1) await writeGridDerivative(`p${index}`, entry);
    expect(await readGridDerivative('p0')).toBeNull();
    expect(await readGridDerivative('p1')).not.toBeNull();
    expect(await readGridDerivative(`p${MAX_GRID_DERIVATIVES}`)).not.toBeNull();
  });

  it('gives all its space back when cleared, and says how much it held', async () => {
    await renderProjectThumbnail(snapshot('kept', 360));
    const held = await clearGridDerivatives();
    expect(held).toBeGreaterThan(0);
    expect(await readGridDerivative('kept')).toBeNull();
    expect(await clearGridDerivatives()).toBe(0);
  });
});
