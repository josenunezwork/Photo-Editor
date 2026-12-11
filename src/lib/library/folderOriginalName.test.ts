import { describe, expect, it } from 'vitest';

import { matchPhotosToProductList, parseProductListCsv } from '@/lib/library/organization-lazy/productListMatch';
import { recentLibraryHandle } from '@/lib/library/recentAssetView';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { isProjectPhoto } from '@/ui/projects/browserModel';
import { groupNeedCheckRows, formatNeedCheckCsv } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';

// A kept photo's original name: handle photos keep it in `originalHandle`, folder photos in `originalFolder`
// (the path's last segment). Names only; no folder bytes are read.

const GRANT = 'a'.repeat(32);

function base(id: string, title: string, layerCount = 2): LibraryDocumentRef {
  return {
    id, title, width: 800, height: 600, layerCount, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  };
}

/** As saveProjectEdit writes a kept folder photo today: snapshot head, folder link moved into `originalFolder`. */
function keptFolder(id: string, path: string, title = 'Front view'): LibraryDocumentRef {
  return { ...base(id, title), originalFolder: { grantId: GRANT, path } };
}

function keptHandle(id: string, name: string, title = 'Front view'): LibraryDocumentRef {
  return { ...base(id, title), originalHandle: { kind: 'file', name } as FileSystemFileHandle };
}

const neverKept = (id: string, title = 'Front view'): LibraryDocumentRef => base(id, title);

async function matchedSku(photo: LibraryDocumentRef): Promise<string | null> {
  const parsed = await parseProductListCsv('Handle,Title,Variant SKU\r\nwidget,Widget,SKU-123\r\n');
  if (!parsed.ok) throw new Error('csv did not parse');
  const report = await matchPhotosToProductList([photo], parsed.candidates);
  return report?.matched[0]?.candidate.sku ?? null;
}

function needCheckFilename(photo: LibraryDocumentRef): string {
  const groups = groupNeedCheckRows([{ ordinal: 0, documentRefId: photo.id, state: 'needs-check', reason: 'Needs check' }]);
  const csv = formatNeedCheckCsv(groups, new Map([[photo.id, photo]]), false);
  return csv.split('\r\n')[1]!.split(',')[0]!;
}

describe('kept folder photo original name', () => {
  it('matches the product list by the folder original file name', async () => {
    expect(await matchedSku(keptFolder('f', 'shop/front/SKU-123.jpg'))).toBe('SKU-123');
    // Top-level file (no folder segments) reads the same way.
    expect(await matchedSku(keptFolder('f2', 'SKU-123.jpg'))).toBe('SKU-123');
  });

  it('leaves handle and never-kept photos at their current results', async () => {
    expect(await matchedSku(keptHandle('h', 'SKU-123.jpg'))).toBe('SKU-123');
    expect(await matchedSku(neverKept('n'))).toBeNull();
    expect(await matchedSku(neverKept('n2', 'SKU-123'))).toBe('SKU-123');
    // A handle original wins over a folder link if a record ever carried both.
    expect(await matchedSku({ ...keptHandle('hb', 'SKU-123.jpg'), originalFolder: { grantId: GRANT, path: 'other.jpg' } })).toBe('SKU-123');
  });

  it('shows the folder original file name on a Need a Check row', () => {
    expect(needCheckFilename(keptFolder('f', 'shop/front/SKU-123.jpg'))).toBe('SKU-123.jpg');
    expect(needCheckFilename(keptHandle('h', 'SKU-9.jpg'))).toBe('SKU-9.jpg');
    expect(needCheckFilename(neverKept('n'))).toBe('Front view');
  });

  it('counts a kept folder photo by its original file name', () => {
    // Keeping a look adds layers, so the title alone no longer says "photo".
    expect(isProjectPhoto(keptFolder('f', 'shop/front/SKU-123.jpg'))).toBe(true);
    expect(isProjectPhoto(keptFolder('fp', 'shop/front/layout.psd'))).toBe(false);
    expect(isProjectPhoto(keptHandle('h', 'SKU-123.jpg'))).toBe(true);
    expect(isProjectPhoto(neverKept('n'))).toBe(false);
    expect(isProjectPhoto(neverKept('n1', 'Front view'))).toBe(false);
    expect(isProjectPhoto(base('n2', 'Front view', 1))).toBe(true);
  });

  it('keeps recent-file reopen on handles only: a folder original has no handle to give', () => {
    const project = { id: 'p', documents: [keptFolder('f', 'shop/SKU-123.jpg', 'SKU-123.jpg')] } as unknown as LibraryProject;
    expect(recentLibraryHandle({ kind: 'image', name: 'SKU-123.jpg' } as Parameters<typeof recentLibraryHandle>[0], [project])).toBeUndefined();
  });
});
