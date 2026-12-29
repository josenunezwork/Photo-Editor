import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  clearProjectProductDetails,
  extractProductImageRef,
  matchPhotosToProductList,
  parseProductListCsv,
  saveProjectProductListMatches,
} from './productListMatch';
import { useLibraryStore } from '@/state/libraryStore';

function makePhoto(id: string, title: string, handleFileName?: string): LibraryDocumentRef {
  return {
    id,
    title,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1_000,
    source: handleFileName
      ? { kind: 'handle', handle: { kind: 'file', name: handleFileName } as FileSystemFileHandle }
      : { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('parseProductListCsv and matchPhotosToProductList', () => {
  it('parses Shopify CSV exports with BOM, multiline HTML bodies, unquoted inch marks, and image positions without fetching URLs', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('CSV parsing must never contact the network');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const csv =
      '\uFEFFHandle,Title,Body (HTML),Vendor,Variant SKU,Variant Price,Image Src,Image Position\r\n'
      + 'vertical-mailbox-3-doors,"Vertical Mailbox, 3 Doors","<p>Line 1\r\nLine ""2""</p>",Acme,MB-3705D,299.00,https://cdn.shopify.com/s/files/1/0123/files/05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg?v=1700000001,1\r\n'
      + 'vertical-mailbox-3-doors,,,,,,https://cdn.shopify.com/s/files/1/0123/files/05-vertical-mailbox-detail.jpg?v=1700000002,2\r\n'
      + 'locker-12-wide,Standard Locker 12" Wide x 18" Deep,<p>Steel</p>,Acme,61362GY-A,185.00,,\r\n';

    const parsed = await parseProductListCsv(csv);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.candidates[0]).toMatchObject({
      sku: 'MB-3705D',
      handle: 'vertical-mailbox-3-doors',
      title: 'Vertical Mailbox, 3 Doors',
    });
    expect(parsed.candidates[0]?.images).toEqual([
      {
        fileName: '05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg',
        fileNameLower: '05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg',
        stemLower: '05-vertical-mailbox-3-doors-surface-mounted-usps-access',
        position: 1,
      },
      {
        fileName: '05-vertical-mailbox-detail.jpg',
        fileNameLower: '05-vertical-mailbox-detail.jpg',
        stemLower: '05-vertical-mailbox-detail',
        position: 2,
      },
    ]);
    expect(parsed.candidates[1]).toMatchObject({
      sku: '61362GY-A',
      handle: 'locker-12-wide',
      title: 'Standard Locker 12" Wide x 18" Deep',
    });
    // Unused columns (Body HTML, Vendor, Variant Price) are never retained on candidates.
    expect(JSON.stringify(parsed.candidates)).not.toContain('Acme');
    expect(JSON.stringify(parsed.candidates)).not.toContain('299.00');
    expect(JSON.stringify(parsed.candidates)).not.toContain('<p>');
  });

  it('supports semicolon and tab delimiters, recovers from unclosed quotes, and refuses non-product files', async () => {
    const semiCsv = 'SKU;Title;Image\n62362TN-A;Tan Locker;02-62362TN-A_f.jpg\n';
    const semiParsed = await parseProductListCsv(semiCsv);
    expect(semiParsed.ok && semiParsed.candidates[0]?.sku).toBe('62362TN-A');

    const malformedQuotes = 'Handle,Title,Variant SKU\nbroken-quote,"Unclosed title value,SKU-900\n';
    const recovered = await parseProductListCsv(malformedQuotes);
    expect(recovered.ok).toBe(true);

    const notProductCsv = await parseProductListCsv('Date,Amount,Customer\n2026-01-01,42.00,Alice\n');
    expect(notProductCsv).toEqual({ ok: false, reason: 'not-product-list' });

    const binaryBlob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])]);
    expect(await parseProductListCsv(binaryBlob)).toEqual({ ok: false, reason: 'not-product-list' });

    expect(await parseProductListCsv('')).toEqual({ ok: false, reason: 'empty-file' });
    expect(extractProductImageRef('https://cdn.shopify.com')).toBeNull();
  });

  it('matches in strict priority order (image filename -> stem -> SKU in name) and separates ambiguous, unmatched, and absent rows', async () => {
    const csv = [
      'Handle,Title,Variant SKU,Image Src,Image Position',
      // Matched via exact image filename (even when photo stem differs from SKU/handle):
      'custom-pedestal,Deluxe Mailbox Post,MB-POST-09,https://shop.example/files/09-deluxe-post-custom-shot.jpg?v=2,2',
      // Matched via exact stem vs index-stripped stem:
      'traditional-mailbox-decorative-vertical-style,Traditional Vertical Mailbox,MB-TRAD-06,,',
      'locker-3700,Single Tier Locker 3700,3700,,',
      // Overlapping SKUs: 01-61362GY-A_f1 matches only 61362GY-A, while 20-S-61362GY-A_f3 contains both S-61362GY-A and 61362GY-A!
      'std-locker-gray,Standard Metal Locker Gray,61362GY-A,,',
      'sloping-hood-locker-gray,Sloping Hood Locker Gray,S-61362GY-A,,',
      // Absent row with no matching photo:
      'absent-bench,Maple Locker Bench,BENCH-MAPLE-99,,',
    ].join('\n');

    const parsed = await parseProductListCsv(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const photos = [
      makePhoto('p-img', '09-deluxe-post-custom-shot', '09-deluxe-post-custom-shot.jpg'),
      makePhoto('p-exact-stem', 'MB-TRAD-06.jpg', 'MB-TRAD-06.jpg'),
      makePhoto('p-prefixed-sku', '12-3700.jpg', '12-3700.jpg'),
      makePhoto('p-prefixed-handle', '06-traditional-mailbox-decorative-vertical-style'),
      makePhoto('p-sku', '01-61362GY-A_f1'),
      makePhoto('p-ambig', '20-S-61362GY-A_f3'),
      makePhoto('p-none', '67-band-room-1'),
    ];

    const report = await matchPhotosToProductList(photos, parsed.candidates);
    expect(report).not.toBeNull();
    if (!report) return;

    expect(report.matched.map((item) => ({
      id: item.photo.id,
      sku: item.candidate.sku,
      by: item.matchedBy,
      pos: item.imagePosition,
    }))).toEqual([
      { id: 'p-img', sku: 'MB-POST-09', by: 'image', pos: 2 },
      { id: 'p-exact-stem', sku: 'MB-TRAD-06', by: 'stem', pos: undefined },
      { id: 'p-prefixed-sku', sku: '3700', by: 'sku-in-name', pos: undefined },
      { id: 'p-prefixed-handle', sku: 'MB-TRAD-06', by: 'sku-in-name', pos: undefined },
      { id: 'p-sku', sku: '61362GY-A', by: 'sku-in-name', pos: undefined },
    ]);

    expect(report.ambiguous).toHaveLength(1);
    expect(report.ambiguous[0]?.photo.id).toBe('p-ambig');
    expect(report.ambiguous[0]?.candidates.map((entry) => entry.candidate.sku)).toEqual([
      'S-61362GY-A',
      '61362GY-A',
    ]);

    expect(report.unmatched.map((photo) => photo.id)).toEqual(['p-none']);
    expect(report.absentProducts.map((candidate) => candidate.sku)).toEqual(['BENCH-MAPLE-99']);
  });

  it('never matches contained SKUs inside longer alphanumeric tokens and sends hyphen-extended stems to needs-a-choice', async () => {
    const csv = [
      'Handle,Title,Variant SKU',
      'locker-3700,Single Tier Locker 3700,3700',
      'pedestal-abc,Pedestal Base,ABC',
    ].join('\n');

    const parsed = await parseProductListCsv(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const photos = [
      makePhoto('sub-num', '37005.jpg', '37005.jpg'),
      makePhoto('sub-img', 'IMG_37001.jpg', 'IMG_37001.jpg'),
      makePhoto('bounded-ok', 'IMG_3700.jpg', 'IMG_3700.jpg'),
      makePhoto('hyphen-ext', 'ABC-3.jpg', 'ABC-3.jpg'),
    ];

    const report = await matchPhotosToProductList(photos, parsed.candidates);
    expect(report).not.toBeNull();
    if (!report) return;

    expect(report.matched.map((item) => ({
      id: item.photo.id,
      sku: item.candidate.sku,
      by: item.matchedBy,
    }))).toEqual([
      { id: 'bounded-ok', sku: '3700', by: 'sku-in-name' },
    ]);

    expect(report.ambiguous.map((item) => ({
      id: item.photo.id,
      skus: item.candidates.map((entry) => entry.candidate.sku),
    }))).toEqual([
      { id: 'hyphen-ext', skus: ['ABC'] },
    ]);

    expect(report.unmatched.map((photo) => photo.id)).toEqual(['sub-num', 'sub-img']);

    // When SKU ABC-3 itself exists in the product list, ABC-3.jpg matches ABC-3 directly by stem.
    const parsedWithVariant = await parseProductListCsv(
      `${csv}\npedestal-abc-3,Pedestal Base 3,ABC-3\n`,
    );
    expect(parsedWithVariant.ok).toBe(true);
    if (!parsedWithVariant.ok) return;
    const variantReport = await matchPhotosToProductList(
      [makePhoto('hyphen-exact', 'ABC-3.jpg', 'ABC-3.jpg')],
      parsedWithVariant.candidates,
    );
    expect(variantReport?.matched.map((item) => ({
      id: item.photo.id,
      sku: item.candidate.sku,
      by: item.matchedBy,
    }))).toEqual([
      { id: 'hyphen-exact', sku: 'ABC-3', by: 'stem' },
    ]);
  });

  it('commits confirmed matches atomically and undoes them cleanly', async () => {
    const project: LibraryProject = {
      id: 'proj-sync',
      name: 'Catalogue',
      createdAt: 500,
      updatedAt: 500,
      documents: [
        makePhoto('p1', '01-61362GY-A_f1'),
        makePhoto('p2', '67-band-room-1'),
      ],
    };
    await saveProject(project);

    const saved = await saveProjectProductListMatches('proj-sync', 500, [
      {
        photoId: 'p1',
        product: {
          sku: '61362GY-A',
          handle: 'std-locker-gray',
          title: 'Standard Metal Locker Gray',
          imagePosition: 1,
        },
      },
    ], 'not-the-person');
    expect(saved.result.status).toBe('changed');
    expect(saved.receipt?.changes).toHaveLength(1);

    const afterSave = await loadProject('proj-sync');
    expect(afterSave?.documents[0]?.product).toEqual({
      sku: '61362GY-A',
      handle: 'std-locker-gray',
      title: 'Standard Metal Locker Gray',
      imagePosition: 1,
    });
    expect(afterSave?.documents[1]?.product).toBeUndefined();

    const undone = await useLibraryStore.getState().undoProjectChange(saved.receipt!);
    expect(undone).toEqual({ status: 'done', restored: 1, changedSince: 0, missing: 0 });
    expect((await loadProject('proj-sync'))?.documents[0]?.product).toBeUndefined();

    // Clear Product Details removes saved product metadata on selected photos and restores on Undo.
    await saveProjectProductListMatches('proj-sync', 500, [
      { photoId: 'p1', product: { sku: '61362GY-A', title: 'Standard Metal Locker Gray' } },
      { photoId: 'p2', product: { sku: 'BENCH-01', title: 'Locker Bench' } },
    ], 'not-the-person');
    const cleared = await clearProjectProductDetails('proj-sync', ['p1'], 'not-the-person');
    expect(cleared.result.status).toBe('changed');
    expect(cleared.receipt?.changes).toHaveLength(1);
    const afterClear = await loadProject('proj-sync');
    expect(afterClear?.documents[0]?.product).toBeUndefined();
    expect(afterClear?.documents[1]?.product).toEqual({ sku: 'BENCH-01', title: 'Locker Bench' });

    const restored = await useLibraryStore.getState().undoProjectChange(cleared.receipt!);
    expect(restored).toEqual({ status: 'done', restored: 1, changedSince: 0, missing: 0 });
    expect((await loadProject('proj-sync'))?.documents[0]?.product).toEqual({
      sku: '61362GY-A',
      title: 'Standard Metal Locker Gray',
    });
  });
});
