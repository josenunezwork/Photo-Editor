// Save and export words say where the file went: the desktop app saves straight to Downloads, a browser
// owns its downloads. Both halves run against the real copy with the host swapped in.

import { afterEach, describe, expect, it } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { DOCUMENT_IO_ERROR_COPY } from '@/ui/canvas/hooks/documentIoErrorCopy';
import { imageExportedCopy, LAYERED_EXPORT_COPY } from '@/ui/canvas/hooks/layeredExportCopy';
import { projectSaveDownloadedCopy, projectSaveTabChangedReason, savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { PROJECT_SAVE_DETAILS_COPY } from '@/ui/dialogs/projectSaveDetailsCopy';
import { projectArchiveRequestCopy } from '@/ui/projects/projectArchiveReceiptCopy';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => { installPlatformHost(webPlatformHost); });

const allWords = (): string[] => [
  projectSaveDownloadedCopy('a.gimpshop'),
  projectSaveTabChangedReason('a.gimpshop', 'downloaded'),
  DOCUMENT_IO_ERROR_COPY.downloadUnconfirmed,
  LAYERED_EXPORT_COPY.requested('a.psd', null),
  LAYERED_EXPORT_COPY.unconfirmed('a.psd'),
  imageExportedCopy('a.jpg'),
  PROJECT_DETAIL_COPY.archivePartialRequested,
  PROJECT_DETAIL_COPY.archivePartialFailed,
  projectArchiveRequestCopy('requested'),
  PROJECT_BATCH_EXPORT_COPY.requestedPhotos(8),
  PROJECT_DOCUMENT_SELECTION_COPY.summary(0, 0, 0, 0, 0, 8),
  PROJECT_DOCUMENT_SELECTION_COPY['download-requested'],
  PROJECT_DOCUMENT_SELECTION_COPY.zipNotice,
  PROJECT_DOCUMENT_SELECTION_COPY.exportNotice,
];

describe('save and export words', () => {
  it('detects the desktop app by its sections, never the web host', () => {
    expect(savesGoStraightToDownloads(webPlatformHost)).toBe(false);
    expect(savesGoStraightToDownloads(desktopHost)).toBe(true);
  });

  it('keeps the browser wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(projectSaveDownloadedCopy('a.gimpshop')).toBe('Sent a.gimpshop to your browser downloads — check that it arrived; the browser owns the copy.');
    expect(imageExportedCopy('a.jpg')).toBe('Exported a.jpg');
    expect(PROJECT_BATCH_EXPORT_COPY.requestedPhotos(8)).toBe('8 photos sent to Downloads');
    expect(PROJECT_DOCUMENT_SELECTION_COPY.summary(0, 0, 0, 0, 0, 8)).toBe('8 photos sent to your browser downloads');
    expect(projectArchiveRequestCopy('requested')).toBe('Download started; confirm your browser saved it.');
    expect(LAYERED_EXPORT_COPY.requested('a.psd', 'One warning.')).toBe('Download requested for “a.psd”. Check your browser downloads; saving to disk is not confirmed. One warning.');
  });

  it('says where the file went in the desktop app, with no browser words', () => {
    installPlatformHost(desktopHost);
    expect(projectSaveDownloadedCopy('a.gimpshop')).toBe('Saved a.gimpshop to Downloads.');
    expect(imageExportedCopy('a.jpg')).toBe('Saved a.jpg to Downloads');
    expect(PROJECT_BATCH_EXPORT_COPY.requestedPhotos(8)).toBe('8 photos saved to Downloads');
    expect(PROJECT_DOCUMENT_SELECTION_COPY.summary(0, 0, 0, 0, 0, 8)).toBe('8 photos saved to Downloads');
    expect(projectArchiveRequestCopy('requested')).toBe('Backup saved to Downloads.');
    expect(PROJECT_DETAIL_COPY.archivePartialRequested).toBe('Backup saved to Downloads.');
    expect(LAYERED_EXPORT_COPY.requested('a.psd', 'One warning.')).toBe('Saved “a.psd” to Downloads. One warning.');
    const words = allWords();
    expect(words).toHaveLength(14);
    for (const text of words) expect(text, text).not.toMatch(/browser/iu);
  });

  it('reads the host on every use, so a host installed after import still counts', () => {
    const web = allWords();
    installPlatformHost(desktopHost);
    const desktop = allWords();
    web.forEach((text, index) => { expect(desktop[index], text).not.toBe(text); });
  });
});

describe('project save details', () => {
  it('drops the earlier-save note right after a save and keeps it once edits follow', () => {
    expect(PROJECT_SAVE_DETAILS_COPY.historical(4, 4)).toBeNull();
    expect(PROJECT_SAVE_DETAILS_COPY.historical(4, 5)).toMatch(/^This describes an earlier save/u);
    expect(PROJECT_SAVE_DETAILS_COPY.historical(4, undefined)).toMatch(/^This describes an earlier save/u);
  });

  it('names the file-copy action in plain words', () => {
    expect(PROJECT_SAVE_DETAILS_COPY.collectionSeparateFileNote).not.toMatch(/archive|downloads/iu);
    expect(PROJECT_SAVE_DETAILS_COPY.collectionSeparateFileNote).toContain('Save a Copy as File');
  });
});
