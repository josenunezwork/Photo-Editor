import { describe, expect, it } from 'vitest';
import { automationProjectExportNames } from './automationProjectExportNames';
import { canonicalExportFileName } from '@/lib/export/exportFormats';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';

describe('project automation export filenames', () => {
  it('de-collides Unicode, case, punctuation and previously suffixed display names after sanitation', () => {
    const titles = ['café.jpg', 'cafè.jpg', 'CAF_.jpg', 'caf__2.jpg', '../caf_.jpg', 'Pick.jpg', 'Pick.jpg.jpg', 'Pick_jpg.jpg', 'A.jpg.photo.jpg', 'A.jpg.photo.png'];
    const names = automationProjectExportNames(titles.map((title, index) => ({ id: String(index), title })), 'jpeg');
    expect(new Set(names.map(entry => entry.fileName.toLowerCase())).size).toBe(titles.length);
    expect(names.every(entry => sanitizeFileName(entry.fileName) === entry.fileName)).toBe(true);
    expect(names.every(entry => !entry.fileName.includes('/'))).toBe(true);
    const delivered = names.map(entry => canonicalExportFileName(sanitizeFileName(entry.fileName.replace(/\.(?:png|jpe?g|webp|avif|tiff?)$/i, '')), 'jpeg'));
    expect(delivered).toEqual(names.map(entry => entry.fileName));

    expect(automationProjectExportNames([{ id: 'sku', title: '4C-horizontal-mailbox_front-loading.jpg' }], 'jpeg'))
      .toEqual([{ id: 'sku', fileName: '4C-horizontal-mailbox_front-loading.jpg' }]);
  });
});
