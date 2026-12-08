import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_GRID_DERIVATIVES, readGridDerivative, resetGridDerivativeStoreForTests, writeGridDerivative } from './projectGridDerivativeStore';
import { renderProjectThumbnail } from './projectThumbnailRender';

/** Counts how often a stored photo's full-size composite is inflated to draw its grid preview. */

const fitted = vi.hoisted(() => vi.fn());
vi.mock('./projectDocuments', () => ({ loadProjectDocumentFittedComposite: fitted }));

function stubCanvas(): void {
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { putImageData: () => undefined, drawImage: () => undefined }; }
    async convertToBlob() { return new Blob([`webp-${this.width}x${this.height}`], { type: 'image/webp' }); }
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
  it('inflates a stored composite once across visits and smaller tiles', async () => {
    const first = await renderProjectThumbnail(snapshot('photo-48mp', 1024));
    // A later visit (new worker, empty session cache) and a smaller tile both reuse the kept preview.
    resetGridDerivativeStoreForTests();
    const again = await renderProjectThumbnail(snapshot('photo-48mp', 1024));
    const smaller = await renderProjectThumbnail(snapshot('photo-48mp', 480));

    expect(fitted).toHaveBeenCalledTimes(1);
    expect(again).toEqual(first);
    expect(smaller).toEqual(first);
    expect(first?.renderedEdge).toBe(1024);
  });

  it('renders again only for a larger edge than it kept, and keeps the larger one', async () => {
    await renderProjectThumbnail(snapshot('small-first', 300));
    await renderProjectThumbnail(snapshot('small-first', 600));
    await renderProjectThumbnail(snapshot('small-first', 600));

    expect(fitted.mock.calls.map(([, edge]) => edge)).toEqual([300, 600]);
    expect((await readGridDerivative('small-first'))?.edge).toBe(600);
  });

  it('keeps each snapshot apart', async () => {
    await renderProjectThumbnail(snapshot('a', 1024));
    await renderProjectThumbnail(snapshot('b', 1024));
    expect(fitted).toHaveBeenCalledTimes(2);
    expect(fitted.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    expect(await readGridDerivative('a')).not.toBeNull();
    expect(await readGridDerivative('c')).toBeNull();
  });

  it('ignores a kept entry that is not a local image', async () => {
    await writeGridDerivative('tampered', { edge: 1024, displayUrl: 'https://example.test/x.webp', durableUrl: null });
    const rendered = await renderProjectThumbnail(snapshot('tampered', 1024));
    expect(fitted).toHaveBeenCalledOnce();
    expect(rendered?.displayUrl.startsWith('data:image/webp;base64,')).toBe(true);
  });

  it('renders as before when storage is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    resetGridDerivativeStoreForTests();
    await renderProjectThumbnail(snapshot('no-storage', 1024));
    await renderProjectThumbnail(snapshot('no-storage', 1024));
    expect(fitted).toHaveBeenCalledTimes(2);
  });

  it('keeps at most the newest entries, dropping the oldest', async () => {
    const entry = { edge: 8, displayUrl: 'data:image/webp;base64,AA==', durableUrl: null };
    let now = 1;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    for (let index = 0; index <= MAX_GRID_DERIVATIVES; index += 1) await writeGridDerivative(`p${index}`, entry);
    expect(await readGridDerivative('p0')).toBeNull();
    expect(await readGridDerivative('p1')).not.toBeNull();
    expect(await readGridDerivative(`p${MAX_GRID_DERIVATIVES}`)).not.toBeNull();
  });
});
