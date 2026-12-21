import { describe, expect, it } from 'vitest';

import { DIRECTORY_SCAN_MAX_FILES } from '@/lib/platform/fsAccess';

import { DOCUMENT_IO_ERROR_COPY } from '@/ui/canvas/hooks/documentIoErrorCopy';
import { PROJECTS_SECTION_COPY } from '@/ui/hub/projectsSectionCopy';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';

import {
  DROP_SOURCE_READ_FAILED,
  PROJECT_FOLDER_SCAN_MAX_FILES,
  addFolderTooltip,
  folderScanDepthNotice,
  folderScanLimitNotice,
  folderScanUnreadableSubfoldersNotice,
  folderScanWasTruncated,
  importFolderTooltip,
  projectIngestScanning,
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
    expect(PROJECT_FOLDER_SCAN_MAX_FILES).toBe(5_000);
    expect(folderScanWasTruncated(1_200, PROJECT_FOLDER_SCAN_MAX_FILES)).toBe(false);
    expect(folderScanWasTruncated(5_000, PROJECT_FOLDER_SCAN_MAX_FILES)).toBe(true);
  });
});

describe('folderScanDepthNotice', () => {
  it('reports skipped subfolders and the depth limit in a complete sentence', () => {
    expect(folderScanDepthNotice(1, 6)).toBe('Skipped 1 subfolder past the 6-level scan limit.');
    expect(folderScanDepthNotice(2, 6)).toBe('Skipped 2 subfolders past the 6-level scan limit.');
  });
});

describe('folderScanUnreadableSubfoldersNotice', () => {
  it('reports unreadable subfolders in a complete sentence', () => {
    expect(folderScanUnreadableSubfoldersNotice(1)).toBe('Skipped 1 unreadable subfolder.');
    expect(folderScanUnreadableSubfoldersNotice(3)).toBe('Skipped 3 unreadable subfolders.');
  });
});

describe('folderScanLimitNotice', () => {
  it('does not claim an ingest completed before the scanned files are added', () => {
    expect(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES)).toBe(
      'The folder scan reached the limit of 5000 photos.',
    );
    expect(folderScanLimitNotice('tabs')).toBe('Opened the first 200 images from that folder.');
  });

  it('states the bound it was actually given', () => {
    expect(folderScanLimitNotice('ingest', 50)).toContain('limit of 50 photos');
    expect(folderScanLimitNotice('tabs', 50)).toContain('the first 50 images');
  });

  it('ends each standalone toast with a period', () => {
    for (const kind of ['ingest', 'tabs'] as const) {
      expect(folderScanLimitNotice(kind).endsWith('.')).toBe(true);
    }
  });

  it('does not assert unscanned files exist when the folder held exactly the cap', () => {
    expect(folderScanLimitNotice('ingest')).not.toContain('Added');
    expect(folderScanLimitNotice('ingest')).not.toContain('the rest');
    expect(folderScanLimitNotice('tabs')).not.toContain('every');
  });
});

describe('the folder tooltips state the bound', () => {
  it('replaces the "every image" promise with the cap', () => {
    expect(addFolderTooltip()).toBe('Add up to 5000 photos from a folder');
    expect(importFolderTooltip()).toBe('Open up to 200 supported images from a folder as tabs');
  });

  it('keeps sentence case and takes no trailing period', () => {
    for (const copy of [addFolderTooltip(), importFolderTooltip()]) {
      expect(copy.endsWith('.')).toBe(false);
      expect(copy).not.toContain('every');
    }
  });
});

describe('project import says photos', () => {
  it('counts what a folder scan found as photos', () => {
    expect(projectIngestScanning(12)).toBe('Scanning folder… 12 photos found');
  });
});

describe('a folder or drop that could not be read', () => {
  it('says it one way: what failed, that the files are unchanged, then what to do, never starting with "Could not"', () => {
    expect(PROJECTS_SECTION_COPY.importFolderFailed).toBe(DOCUMENT_IO_ERROR_COPY.openFolder);
    expect(PROJECTS_SECTION_COPY.importFolderFailed).toBe('The folder could not be read. Your files are unchanged. Check that you can access the folder and try again.');
    expect(DROP_SOURCE_READ_FAILED).toBe('The dropped files could not be read. Your files are unchanged. Drop them again.');
    // A failure after the files were read says they were not all added, not that they could not be read.
    expect(PROJECT_CARD_COPY.importFailed).toBe('The import stopped before every dropped file was added. Your files are unchanged. Drop them again.');
    for (const notice of [PROJECTS_SECTION_COPY.importFolderFailed, DROP_SOURCE_READ_FAILED, PROJECT_CARD_COPY.importFailed]) expect(notice).not.toMatch(/^Could not/);
  });
});
