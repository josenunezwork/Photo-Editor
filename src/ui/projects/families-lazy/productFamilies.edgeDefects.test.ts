/**
 * Behaviour and defect-exposing tests for product-family grouping:
 * studio/scene splitting with manual overrides, long titles against storage guards,
 * pairing after "Not This Product", odd characters, empty/one/many, and reload persistence.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { customFamilyForPair, groupProductFamilies, parseProductNameStem } from './productFamilies';
import { assessFamilyFraming, extractProductShape, type ProductShapeSignature, type ScannedProductShape } from './productFamilyShapes';

vi.mock('@/lib/library/projectDocuments', () => ({
  deleteProjectDocumentSnapshot: vi.fn(async () => {}),
  reconcileProjectDocumentTileIntegrity: vi.fn(async () => ({
    report: { referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0 },
    deletedTileIds: [],
  })),
}));

function makePhoto(
  id: string,
  title: string,
  extra: Partial<LibraryDocumentRef> = {},
): LibraryDocumentRef {
  return {
    id,
    title,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...extra,
  };
}

function makeStudioShape(): ProductShapeSignature | null {
  const width = 160;
  const height = 160;
  const data = new Uint8Array(width * height * 4);
  data.fill(255);
  for (let y = 30; y < 130; y += 1) {
    for (let x = 40; x < 120; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = 60;
      data[offset + 1] = 80;
      data[offset + 2] = 110;
    }
  }
  return extractProductShape({ width, height, data });
}

const initialLibrary = useLibraryStore.getState();

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLibraryStore.setState(initialLibrary);
});

describe('product family grouping real defects', () => {
  it.fails(
    'DEFECT (productFamilies.ts:397-415): a studio photo must not vanish from both families and loose when a stem bucket has 1 studio photo, >=2 scene photos, and a manual override targeting that stem',
    () => {
      const studioShape = makeStudioShape();
      expect(studioShape?.plainStudio).toBe(true);

      const photos = [
        makePhoto('studio-1', 'parcel-mailbox-gray.jpg'),
        makePhoto('scene-1', 'parcel-mailbox-tan.jpg'),
        makePhoto('scene-2', 'parcel-mailbox-blue.jpg'),
        makePhoto('moved', 'special-edition.jpg', {
          productFamily: { kind: 'family', id: 'stem:parcel-mailbox', label: 'Parcel Mailbox' },
        }),
      ];
      // studio-1 has a measured plainStudio shape; scene-1 and scene-2 are measured non-studio (null).
      const shapes = new Map<string, ScannedProductShape>([
        ['studio-1', studioShape],
        ['scene-1', null],
        ['scene-2', null],
        ['moved', studioShape],
      ]);

      const projection = groupProductFamilies(photos, shapes);
      const visibleIds = [
        ...projection.families.flatMap((family) => family.photos.map((photo) => photo.id)),
        ...projection.loose.map((photo) => photo.id),
      ].sort();

      // Every photo in the project must appear in either a family or Not grouped — never silently dropped.
      expect(visibleIds).toEqual(['moved', 'scene-1', 'scene-2', 'studio-1']);
    },
  );

  it.fails(
    'DEFECT (productFamilies.ts:499-503 vs libraryRecordGuards.ts:493-507): pairing or moving a photo into a family derived from a >240-char photo title must be storable in Library storage',
    async () => {
      // 254 chars: valid OS filename (<=255) and in-app Rename length (<=256), yet stem:<slug> exceeds MAX_PRODUCT_FAMILY_CHARS (240).
      const longTitle = `${Array.from({ length: 20 }, (_, i) => `industrial${i + 1}`).join('-')}.jpg`;
      expect(longTitle.length).toBeGreaterThan(240);
      expect(longTitle.length).toBeLessThanOrEqual(255);

      const anchor = makePhoto('anchor', longTitle);
      const other = makePhoto('other', 'companion-photo.jpg');
      const project: LibraryProject = await saveProject({
        id: 'proj-long-family',
        name: 'Long Names',
        createdAt: 1,
        updatedAt: 1,
        documents: [anchor, other],
      });
      useLibraryStore.setState({ hydrated: true, projects: [project] });

      const pair = customFamilyForPair(anchor);
      const result = await useLibraryStore.getState().setDocumentsProductFamily(project.id, [
        { refId: anchor.id, productFamily: { kind: 'family', id: pair.id, label: pair.label } },
        { refId: other.id, productFamily: { kind: 'family', id: pair.id, label: pair.label } },
      ]);
      expect(result.status).toBe('changed');
    },
  );

  it.fails(
    'DEFECT (productFamilies.ts:499-503): pairing a loose photo with a photo pulled out via Not This Product must create a new 2-photo group instead of merging both back into the old auto family',
    () => {
      // Three mailbox photos auto-group; user pulled c out with "Not This Product" (productFamily: loose).
      const a = makePhoto('a', 'parcel-mailbox-gray.jpg');
      const b = makePhoto('b', 'parcel-mailbox-tan.jpg');
      const c = makePhoto('c', 'parcel-mailbox-blue.jpg', { productFamily: { kind: 'loose' } });
      const d = makePhoto('d', 'pedestal-black.jpg');

      const before = groupProductFamilies([a, b, c, d]);
      expect(before.families).toHaveLength(1);
      expect(before.families[0]?.photos.map((p) => p.id)).toEqual(['a', 'b']);
      expect(before.loose.map((p) => p.id)).toEqual(['c', 'd']);

      // User drags d onto c (or clicks "Group with parcel-mailbox-blue.jpg") to form a new group of [c, d].
      const pair = customFamilyForPair(c);
      const target = { kind: 'family' as const, id: pair.id, label: pair.label };
      const after = groupProductFamilies([
        a,
        b,
        { ...c, productFamily: target },
        { ...d, productFamily: target },
      ]);

      // Expect 2 separate families: [a, b] and [c, d] — NOT one merged 4-photo family [a, b, c, d].
      expect(after.families).toHaveLength(2);
      expect(after.families.map((family) => family.photos.map((p) => p.id))).toEqual([
        ['a', 'b'],
        ['c', 'd'],
      ]);
    },
  );
});

describe('product family grouping edge cases: empty, single, odd names, decode failure, and reload', () => {
  it('handles empty, single-photo, decode-failed, and odd-character photo titles without dropping or throwing', () => {
    expect(groupProductFamilies([])).toEqual({ families: [], loose: [], flaggedFamilies: [] });

    const single = [makePhoto('one', 'mailbox-red.jpg')];
    const singleProjection = groupProductFamilies(single);
    expect(singleProjection.families).toEqual([]);
    expect(singleProjection.loose.map((p) => p.id)).toEqual(['one']);

    // Odd titles: extension-only, whitespace, punctuation, Unicode/emoji.
    const oddPhotos = [
      makePhoto('ext', '.jpg'),
      makePhoto('ws', '   '),
      makePhoto('sym', '!!!@@@###.png'),
      makePhoto('cjk1', '商品A-1.jpg'),
      makePhoto('cjk2', '商品A-2.jpg'),
    ];
    for (const photo of oddPhotos) {
      expect(() => parseProductNameStem(photo.title)).not.toThrow();
      const pair = customFamilyForPair(photo);
      expect(pair.id.length).toBeGreaterThan(0);
      expect(pair.label.length).toBeGreaterThan(0);
    }
    const oddProjection = groupProductFamilies(oddPhotos);
    const totalOdd = oddProjection.families.reduce((n, f) => n + f.photos.length, 0) + oddProjection.loose.length;
    expect(totalOdd).toBe(oddPhotos.length);

    // Decode-failed photos stay out of automatic families and land in Not grouped.
    const decodePhotos = [makePhoto('d1', 'linen-jacket_1.jpg'), makePhoto('d2', 'linen-jacket_2.jpg')];
    const decodeProjection = groupProductFamilies(
      decodePhotos,
      new Map<string, ScannedProductShape>([['d1', 'decode-failed']]),
    );
    expect(decodeProjection.families).toEqual([]);
    expect(decodeProjection.loose.map((p) => p.id)).toEqual(['d1', 'd2']);
  });

  it('handles zero-member and single-member framing checks and extreme aspect ratios safely', () => {
    expect(assessFamilyFraming([])).toBeNull();
    expect(assessFamilyFraming([{ width: 1000, height: 1000, shape: null }])).toBeNull();
    expect(assessFamilyFraming([
      { width: 10_000, height: 10_000, shape: null },
      { width: 20_000, height: 20_000, shape: null },
    ])).toBeNull();
    expect(assessFamilyFraming([
      { width: 10_000, height: 10_000, shape: null },
      { width: 10_000, height: 5_000, shape: null },
    ])?.kind).toBe('same-product-framed-differently');
  });

  it('persists manual family pairing and Undo across an IndexedDB reload', async () => {
    const p1 = makePhoto('p1', 'alpha-item.jpg');
    const p2 = makePhoto('p2', 'beta-item.jpg');
    const saved = await saveProject({
      id: 'proj-family-reload',
      name: 'Family Reload',
      createdAt: 1,
      updatedAt: 1,
      documents: [p1, p2],
    });
    useLibraryStore.setState({ hydrated: true, projects: [saved] });

    const pair = customFamilyForPair(p1);
    const override = { kind: 'family' as const, id: pair.id, label: pair.label };
    const written = await useLibraryStore.getState().setDocumentsProductFamily(saved.id, [
      { refId: 'p1', productFamily: override },
      { refId: 'p2', productFamily: override },
    ]);
    expect(written.status).toBe('changed');
    expect(written.receipt?.changes).toHaveLength(2);

    // Reload from IndexedDB and verify the custom family survives.
    useLibraryStore.setState({ hydrated: false, projects: [] });
    await useLibraryStore.getState().hydrateLibrary();
    const reloaded = (await loadProjectStrict(saved.id))!;
    const grouped = groupProductFamilies(reloaded.documents);
    expect(grouped.families).toHaveLength(1);
    expect(grouped.families[0]?.custom).toBe(true);
    expect(grouped.families[0]?.photos.map((p) => p.id)).toEqual(['p1', 'p2']);

    // Undo restores both back to ungrouped in storage.
    const undone = await useLibraryStore.getState().undoProjectChange(written.receipt!);
    expect(undone).toEqual({ status: 'done', restored: 2, changedSince: 0, missing: 0 });
    const afterUndo = (await loadProjectStrict(saved.id))!;
    expect(groupProductFamilies(afterUndo.documents).families).toEqual([]);
  });
});
