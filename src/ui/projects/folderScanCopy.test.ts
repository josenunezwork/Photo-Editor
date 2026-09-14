import { describe, expect, it } from 'vitest';

import { DIRECTORY_SCAN_MAX_FILES } from '@/lib/platform/fsAccess';

import {
  addFolderTooltip,
  folderScanLimitNotice,
  folderScanWasTruncated,
  importFolderTooltip,
} from './folderScanCopy';

describe('folderScanWasTruncated', () => {
  it('fires at exactly the cap and never below it', () => {
    expect(folderScanWasTruncated(DIRECTORY_SCAN_MAX_FILES - 1)).toBe(false);
    expect(folderScanWasTruncated(DIRECTORY_SCAN_MAX_FILES)).toBe(true);
    expect(folderScanWasTruncated(0)).toBe(false);
  });

  it('reads the shared cap so the walk and the notice cannot drift apart', () => {
    expect(folderScanWasTruncated(9, 10)).toBe(false);
    expect(folderScanWasTruncated(10, 10)).toBe(true);
    expect(DIRECTORY_SCAN_MAX_FILES).toBe(200);
  });
});

describe('folderScanLimitNotice', () => {
  it('says what happened to the files it did take, per scan kind', () => {
    expect(folderScanLimitNotice('ingest')).toBe(
      'Added the first 200 images from that folder. Add the rest in another pass.',
    );
    expect(folderScanLimitNotice('tabs')).toBe('Opened the first 200 images from that folder.');
  });

  it('states the bound it was actually given', () => {
    expect(folderScanLimitNotice('ingest', 50)).toContain('the first 50 images');
    expect(folderScanLimitNotice('tabs', 50)).toContain('the first 50 images');
  });

  it('ends each standalone toast with a period', () => {
    for (const kind of ['ingest', 'tabs'] as const) {
      expect(folderScanLimitNotice(kind).endsWith('.')).toBe(true);
    }
  });

  it('claims only "the first N", which stays true when the folder held exactly N', () => {
    expect(folderScanLimitNotice('ingest')).not.toContain('every');
    expect(folderScanLimitNotice('tabs')).not.toContain('every');
  });
});

describe('the folder tooltips state the bound', () => {
  it('replaces the "every image" promise with the cap', () => {
    expect(addFolderTooltip()).toBe('Add up to 200 images from a folder');
    expect(importFolderTooltip()).toBe('Open up to 200 supported images from a folder as tabs');
  });

  it('keeps sentence case and takes no trailing period', () => {
    for (const copy of [addFolderTooltip(), importFolderTooltip()]) {
      expect(copy.endsWith('.')).toBe(false);
      expect(copy).not.toContain('every');
    }
  });
});
