import { describe, expect, it } from 'vitest';
import { askProjectExportPhotos, askProjectExportRequest } from './askProjectExport';
import type { LibraryDocumentRef } from '@/lib/library/types';

describe('Ask project exports', () => {
  it.each([
    ['export everything as square 2000 px JPEGs for my shop', 'all', 'square', 2000],
    ['export the picks for Instagram', 'picks', 'square', 1080],
    ['export these at 2048 px for the web', 'selection', 'long-edge', 2048],
  ])('routes %s to the local project delivery plan', (text, scope, kind, pixels) => {
    expect(askProjectExportRequest(String(text))).toMatchObject({ scope, preset: { format: 'jpeg', background: 'white', size: { kind, pixels } } });
  });
  it('does not silently replace other formats or invalid sizes', () => {
    for (const text of ['warm everything', 'export this photo', 'export all as PNG', 'export all at 99999 px']) expect(askProjectExportRequest(text)).toBeNull();
  });
  it('takes exactly all, flagged picks, or the retained selection in project order', () => {
    const photos = [{ id: 'a', flag: 'pick' }, { id: 'b', flag: 'reject' }, { id: 'c' }] as LibraryDocumentRef[];
    expect(askProjectExportPhotos(askProjectExportRequest('export everything')!, photos, ['c'])).toEqual(photos);
    expect(askProjectExportPhotos(askProjectExportRequest('export the picks')!, photos, ['c'])).toEqual([photos[0]]);
    expect(askProjectExportPhotos(askProjectExportRequest('export these')!, photos, ['c', 'a'])).toEqual([photos[0], photos[2]]);
    expect(askProjectExportPhotos(askProjectExportRequest('export these')!, photos, [])).toEqual([]);
  });
});
