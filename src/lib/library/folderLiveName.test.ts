import { describe, expect, it } from 'vitest';

import { matchPhotosToProductList, parseProductListCsv } from '@/lib/library/organization-lazy/productListMatch';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isProjectPhoto } from '@/ui/projects/browserModel';
import { groupNeedCheckRows, formatNeedCheckCsv } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';

// A photo still linked live to its folder (`source.kind === 'folder'`, never kept) has its file name only in
// `source.path`; its last segment is the name. Names only; no folder bytes are read.

const GRANT = 'a'.repeat(32);

/** As bulk folder ingest writes a live folder photo today. */
function liveFolder(id: string, path: string, title = 'Untitled', layerCount = 2): LibraryDocumentRef {
  return { id, title, width: 800, height: 600, layerCount, thumbnail: null, addedAt: 1, source: { kind: 'folder', grantId: GRANT, path } };
}

function snapshot(id: string, title = 'Untitled', layerCount = 2): LibraryDocumentRef {
  return { id, title, width: 800, height: 600, layerCount, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } };
}

function liveHandle(id: string, name: string, title = 'Untitled'): LibraryDocumentRef {
  return { ...snapshot(id, title), source: { kind: 'handle', handle: { kind: 'file', name } as FileSystemFileHandle } };
}

const keptFolder = (id: string, path: string, title = 'Untitled'): LibraryDocumentRef =>
  ({ ...snapshot(id, title), originalFolder: { grantId: GRANT, path } });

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

describe('live folder photo file name', () => {
  it('matches the product list by the live folder file name', async () => {
    let reached = 0;
    for (const path of ['boxes/SKU-123.jpg', 'SKU-123.jpg', 'a/b/SKU-123.png']) {
      expect(await matchedSku(liveFolder(`f-${path}`, path))).toBe('SKU-123');
      reached += 1;
    }
    expect(reached).toBe(3);
  });

  it('shows the live folder file name on a Need a Check row', () => {
    expect(needCheckFilename(liveFolder('f', 'boxes/SKU-123.jpg'))).toBe('SKU-123.jpg');
  });

  it('counts a live folder photo by its file extension, not its title', () => {
    expect(isProjectPhoto(liveFolder('f', 'boxes/SKU-123.jpg'))).toBe(true);
    expect(isProjectPhoto(liveFolder('fp', 'boxes/layout.psd', 'Untitled', 1))).toBe(false);
  });

  it('falls back to the title for empty or odd folder paths', async () => {
    for (const path of ['', 'boxes/', '  ']) {
      const photo = liveFolder(`o-${path}`, path, 'SKU-123');
      expect(await matchedSku(photo)).toBe('SKU-123');
      expect(needCheckFilename(photo)).toBe('SKU-123');
      expect(isProjectPhoto(photo)).toBe(false);
    }
  });

  it('leaves handle, kept folder and no-source photos at their current results', async () => {
    expect(await matchedSku(liveHandle('h', 'SKU-123.jpg'))).toBe('SKU-123');
    expect(await matchedSku(keptFolder('k', 'shop/SKU-123.jpg'))).toBe('SKU-123');
    expect(await matchedSku(snapshot('n'))).toBeNull();
    expect(needCheckFilename(liveHandle('h', 'SKU-9.jpg'))).toBe('SKU-9.jpg');
    expect(needCheckFilename(keptFolder('k', 'shop/SKU-9.jpg'))).toBe('SKU-9.jpg');
    expect(needCheckFilename(snapshot('n'))).toBe('Untitled');
    expect(isProjectPhoto(liveHandle('h', 'SKU-123.jpg'))).toBe(true);
    expect(isProjectPhoto(keptFolder('k', 'shop/SKU-123.jpg'))).toBe(true);
    expect(isProjectPhoto(snapshot('n'))).toBe(false);
  });
});
