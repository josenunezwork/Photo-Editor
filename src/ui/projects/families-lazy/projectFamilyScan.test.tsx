// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeStoredThumbnail, libraryThumbnailReference, parseLibraryThumbnailReference, type StoredDocumentThumbnail } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectProductFamiliesGrid } from './ProjectProductFamiliesGrid';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';
import { cachedProductShape, scanProjectFamilyShapes } from './projectFamilyScan';

vi.mock('@/ui/projects/ProjectGridThumbnail', () => ({
  ProjectGridThumbnail: ({ photo }: { photo: LibraryDocumentRef }) => (
    <span data-testid={`thumb-${photo.id}`} />
  ),
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...actual,
    readLibraryThumbnailRecords: vi.fn(),
  };
});

const VALID_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAB3RJTUUH5AgSCg0wN6m5fQAAAB1pVFh0Q29tbWVudAAAAAAAQ3JlYXRlZCB3aXRoIEdJTVBkLmUHAAAAFklEQVQY02P8z8AARIQB46hC+AwDAwB/Igf9d7vWAAAAAElFTkSuQmCC';

function makeThumbRecord(projectId: string, refId: string, rev: string): StoredDocumentThumbnail {
  return encodeStoredThumbnail(projectId, refId, VALID_PNG_DATA_URL, rev)!;
}

function makeStudioImageData(width = 64, height = 64): ImageData {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 16; y < 48; y += 1) {
    for (let x = 18; x < 46; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = 30;
      data[idx + 1] = 60;
      data[idx + 2] = 110;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('caches thumbnail decode failures by revision, places failed photos in Not grouped, and does not rescan on rating', async () => {
  const projectId = 'proj-scan';
  const thumbGood1 = libraryThumbnailReference(projectId, 'd1', 'rev-1');
  const thumbGood2 = libraryThumbnailReference(projectId, 'd2', 'rev-1');
  const thumbCorrupt = libraryThumbnailReference(projectId, 'd3', 'rev-corrupt');
  const thumbRepaired = libraryThumbnailReference(projectId, 'd3', 'rev-repaired');

  const records = new Map<string, StoredDocumentThumbnail>([
    [thumbGood1, makeThumbRecord(projectId, 'd1', 'rev-1')],
    [thumbGood2, makeThumbRecord(projectId, 'd2', 'rev-1')],
    [thumbCorrupt, makeThumbRecord(projectId, 'd3', 'rev-corrupt')],
    [thumbRepaired, makeThumbRecord(projectId, 'd3', 'rev-repaired')],
  ]);
  vi.mocked(readLibraryThumbnailRecords).mockImplementation(async refs => {
    const out = new Map<string, StoredDocumentThumbnail>();
    for (const ref of refs) {
      if (ref && records.has(ref)) out.set(ref, records.get(ref)!);
    }
    return out;
  });

  let decodeAttempt = 0;
  const createImageBitmapMock = vi.fn(async () => {
    decodeAttempt += 1;
    // Third photo (`d3` at `rev-corrupt`) fails to decode once; fourth attempt (`rev-repaired`) succeeds.
    if (decodeAttempt === 3) {
      throw new DOMException('The source image could not be decoded.', 'EncodingError');
    }
    return {
      width: 64,
      height: 64,
      close: vi.fn(),
    } as unknown as ImageBitmap;
  });
  vi.stubGlobal('createImageBitmap', createImageBitmapMock);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => makeStudioImageData(64, 64),
  } as unknown as CanvasRenderingContext2D);

  const makeDoc = (id: string, title: string, thumbnail: string, rating?: number): LibraryDocumentRef => ({
    id,
    title,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...(rating !== undefined ? { rating } : {}),
  });

  const initialPhotos = [
    makeDoc('d1', '01-custom-door-engraving-silver.jpg', thumbGood1),
    makeDoc('d2', '28-custom-door-engraving-green.jpg', thumbGood2),
    makeDoc('d3', '31-custom-door-engraving-black.jpg', thumbCorrupt),
  ];

  // First scan decodes all three; `d3`'s failure is cached under its revision key.
  await scanProjectFamilyShapes(initialPhotos, new AbortController().signal);
  expect(createImageBitmapMock).toHaveBeenCalledTimes(3);
  expect(cachedProductShape(thumbCorrupt)).not.toBeUndefined();

  const { rerender } = render(
    <ProjectProductFamiliesGrid
      methodsRefusal={null} onUndo={vi.fn()} onUndoFocusLost={vi.fn()}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={initialPhotos}
      projectId={projectId}
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );

  // `d1` and `d2` group into Door Engraving, while `d3` (failed decode) goes to Not grouped despite sharing the name stem.
  const doorRow = screen.getByRole('region', { name: 'Door Engraving' });
  const notGroupedRow = screen.getByRole('region', { name: COPY.looseTitle });
  expect(within(doorRow).getByTitle((title: string) => title.includes('01-custom-door-engraving-silver.jpg'))).toBeTruthy();
  expect(within(doorRow).getByTitle((title: string) => title.includes('28-custom-door-engraving-green.jpg'))).toBeTruthy();
  expect(within(doorRow).queryByTitle((title: string) => title.includes('31-custom-door-engraving-black.jpg'))).toBeNull();
  expect(within(notGroupedRow).getByTitle((title: string) => title.includes('31-custom-door-engraving-black.jpg'))).toBeTruthy();
  expect(document.querySelector('[data-project-families-scanning]')).toBeNull();

  // Rating a photo updates `photos` without changing thumbnail revisions: no rescan starts and no scanning indicator flashes.
  vi.mocked(readLibraryThumbnailRecords).mockClear();
  createImageBitmapMock.mockClear();
  const ratedPhotos = [
    makeDoc('d1', '01-custom-door-engraving-silver.jpg', thumbGood1, 5),
    initialPhotos[1]!,
    initialPhotos[2]!,
  ];
  rerender(
    <ProjectProductFamiliesGrid
      methodsRefusal={null} onUndo={vi.fn()} onUndoFocusLost={vi.fn()}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={ratedPhotos}
      projectId={projectId}
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );
  expect(document.querySelector('[data-project-families-scanning]')).toBeNull();
  expect(readLibraryThumbnailRecords).not.toHaveBeenCalled();
  expect(createImageBitmapMock).not.toHaveBeenCalled();

  // When `d3` gets a new thumbnail revision (`rev-repaired`), only that new revision is scanned and joins Door Engraving.
  const repairedPhotos = [
    ratedPhotos[0]!,
    ratedPhotos[1]!,
    makeDoc('d3', '31-custom-door-engraving-black.jpg', thumbRepaired),
  ];
  await scanProjectFamilyShapes(repairedPhotos, new AbortController().signal);
  expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
  rerender(
    <ProjectProductFamiliesGrid
      methodsRefusal={null} onUndo={vi.fn()} onUndoFocusLost={vi.fn()}
      onActivatePhoto={vi.fn()}
      onMakeFamilyConsistent={vi.fn()}
      onOpenPhoto={vi.fn()}
      onQuickLookPhoto={vi.fn()}
      onRenamePhoto={vi.fn()}
      onToggleCheckPhoto={vi.fn()}
      photos={repairedPhotos}
      projectId={projectId}
      selectedIds={new Set()}
      selectionMode={false}
      square={false}
      tileSize={{ width: 168, height: 140 }}
      working={false}
    />,
  );
  expect(within(screen.getByRole('region', { name: 'Door Engraving' })).getByTitle((title: string) => title.includes('31-custom-door-engraving-black.jpg'))).toBeTruthy();
});

it('retains up to 5,120 scanned shapes without evicting earlier thumbnails', async () => {
  const projectId = 'proj-cache-5120';
  const count = 5120;
  const thumbRef = (i: number) => libraryThumbnailReference(projectId, `d-${i}`, `cache-rev-${i}`);
  const sampleRecord = makeThumbRecord(projectId, 'd-0', 'cache-rev-0');
  const smallImage = makeStudioImageData(16, 16);

  vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
    queueMicrotask(() => cb({ didTimeout: false, timeRemaining: () => 50 }));
    return 1;
  });
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  vi.mocked(readLibraryThumbnailRecords).mockImplementation(async refs => {
    const out = new Map<string, StoredDocumentThumbnail>();
    for (const ref of refs) {
      if (!ref) continue;
      const parsed = parseLibraryThumbnailReference(ref);
      out.set(ref, { ...sampleRecord, rev: parsed?.rev ?? 'cache-rev-0' });
    }
    return out;
  });
  const createImageBitmapMock = vi.fn(async () => ({
    width: 16,
    height: 16,
    close: vi.fn(),
  }) as unknown as ImageBitmap);
  vi.stubGlobal('createImageBitmap', createImageBitmapMock);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => smallImage,
  } as unknown as CanvasRenderingContext2D);

  const makeDoc = (i: number): LibraryDocumentRef => ({
    id: `d-${i}`,
    title: `item-${i}.jpg`,
    width: 16,
    height: 16,
    layerCount: 1,
    thumbnail: thumbRef(i),
    addedAt: i,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i}` },
  });

  const docs = Array.from({ length: count }, (_, i) => makeDoc(i));
  await scanProjectFamilyShapes(docs, new AbortController().signal);
  expect(createImageBitmapMock).toHaveBeenCalledTimes(count);
  expect(cachedProductShape(thumbRef(0))).not.toBeUndefined();
  expect(cachedProductShape(thumbRef(count - 1))).not.toBeUndefined();

  // Re-scanning earlier entries hits the cache with zero decodes.
  createImageBitmapMock.mockClear();
  await scanProjectFamilyShapes(docs.slice(0, 16), new AbortController().signal);
  expect(createImageBitmapMock).not.toHaveBeenCalled();

  // Entry 5,121 evicts the oldest cached entry (0) while keeping entry 1 cached.
  await scanProjectFamilyShapes([makeDoc(count)], new AbortController().signal);
  expect(cachedProductShape(thumbRef(0))).toBeUndefined();
  expect(cachedProductShape(thumbRef(1))).not.toBeUndefined();
});

it('throttles family scan progress updates to at most 4 per second while delivering initial and final updates', async () => {
  const projectId = 'proj-throttle';
  const batchCount = 40;
  const total = batchCount * 8;
  const sampleRecord = makeThumbRecord(projectId, 'p-0', 't-0');
  const smallImage = makeStudioImageData(16, 16);

  let fakeNow = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
  vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
    queueMicrotask(() => {
      fakeNow += 25;
      cb({ didTimeout: false, timeRemaining: () => 50 });
    });
    return 1;
  });
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  vi.mocked(readLibraryThumbnailRecords).mockImplementation(async refs => {
    const out = new Map<string, StoredDocumentThumbnail>();
    for (const ref of refs) {
      if (!ref) continue;
      const parsed = parseLibraryThumbnailReference(ref);
      out.set(ref, { ...sampleRecord, rev: parsed?.rev ?? 't-0' });
    }
    return out;
  });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({
    width: 16,
    height: 16,
    close: vi.fn(),
  }) as unknown as ImageBitmap));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => smallImage,
  } as unknown as CanvasRenderingContext2D);

  const docs: LibraryDocumentRef[] = Array.from({ length: total }, (_, i) => ({
    id: `t-${i}`,
    title: `item-${i}.jpg`,
    width: 16,
    height: 16,
    layerCount: 1,
    thumbnail: libraryThumbnailReference(projectId, `t-${i}`, `throttle-rev-${i}`),
    addedAt: i,
    source: { kind: 'snapshot', tileDocumentId: `tile-t-${i}` },
  }));

  const calls: Array<{ at: number; done: number; total: number; size: number }> = [];
  await scanProjectFamilyShapes(docs, new AbortController().signal, (shapes, done, count) => {
    calls.push({ at: fakeNow, done, total: count, size: shapes.size });
  });

  // 40 batches × 25 ms = 1,000 ms elapsed: initial + 4 throttled updates (<= 4/s), not 41 calls.
  expect(calls[0]).toMatchObject({ done: 0, total });
  expect(calls.at(-1)).toMatchObject({ done: total, total, size: total });
  expect(calls.length).toBeLessThanOrEqual(5);
  for (let i = 1; i < calls.length - 1; i += 1) {
    expect(calls[i]!.at - calls[i - 1]!.at).toBeGreaterThanOrEqual(250);
  }
});
