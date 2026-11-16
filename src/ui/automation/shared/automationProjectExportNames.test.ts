import { describe, expect, it } from 'vitest';
import { automationProjectExportNames } from './automationProjectExportNames';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';

describe('project automation export filenames', () => {
  it('de-collides Unicode, case, punctuation and previously suffixed display names after sanitation', () => {
    const titles = ['café.jpg', 'cafè.jpg', 'CAF_.jpg', 'caf__2.jpg', '../caf_.jpg'];
    const names = automationProjectExportNames(titles.map((title, index) => ({ id: String(index), title })), 'jpeg');
    expect(new Set(names.map(entry => entry.fileName.toLowerCase())).size).toBe(titles.length);
    expect(names.every(entry => sanitizeFileName(entry.fileName) === entry.fileName)).toBe(true);
    expect(names.every(entry => !entry.fileName.includes('/'))).toBe(true);
  });
});
