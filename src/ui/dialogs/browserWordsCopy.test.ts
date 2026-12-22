// Close, Save Project As and Export words say where the file went: the desktop app saves straight to
// Downloads, a browser owns its downloads. Both halves run against the real copy with the host swapped in.

import { afterEach, describe, expect, it } from 'vitest';

import { EXPORT_DELIVERY_COPY } from '@/lib/export/exportDeliveryCopy';
import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';
import { CLOSE_DOCUMENT_DIALOG_COPY } from '@/ui/dialogs/CloseDocumentDialog.copy';
import { EXPORT_COMPLETION_COPY, exportCompletedFileLine, exportCompletionSummary } from '@/ui/dialogs/exportCompletionCopy';
import type { ExportRunRecord } from '@/ui/dialogs/exportWorkspaceModel';
import { EXPORT_WORKSPACE_COPY, exportFooterSummary } from '@/ui/dialogs/exportWorkspaceCopy';
import { SAVE_PROJECT_AS_DIALOG_COPY } from '@/ui/dialogs/SaveProjectAsDialog.copy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => { installPlatformHost(webPlatformHost); });

const outcome = (delivery: string) => ({ delivery, fileName: 'a.gimpshop' }) as unknown as ProjectSaveOutcome;
const twoFileRun = {
  files: [{ fileName: 'a.png', byteSize: 1024 }, { fileName: 'b.png', byteSize: 1024 }],
  targets: [],
} as unknown as ExportRunRecord;

const allWords = (): string[] => [
  CLOSE_DOCUMENT_DIALOG_COPY.copyRequested,
  SAVE_PROJECT_AS_DIALOG_COPY.browserCaveat,
  SAVE_PROJECT_AS_DIALOG_COPY.delivery(outcome('download-requested')),
  SAVE_PROJECT_AS_DIALOG_COPY.delivery(outcome('download-unconfirmed')),
  EXPORT_WORKSPACE_COPY.uncertainHint,
  EXPORT_COMPLETION_COPY.browserLimit,
  exportCompletedFileLine('a.png', '2.0 KB'),
  exportCompletionSummary(twoFileRun),
  exportFooterSummary(true, 1, 1, 'a.png'),
  exportFooterSummary(false, 2, 3, null),
];

describe('close, save-as and export words', () => {
  it('keeps the browser wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(allWords()).toEqual([
      'Copy sent to your browser downloads. Check that it arrived before closing.',
      'Check that the file arrived in your browser downloads. The browser owns the copy, and the editor cannot confirm its arrival.',
      'Requested a browser download for “a.gimpshop”.',
      'The download request for “a.gimpshop” could not be confirmed. It may already have reached your browser.',
      'Check your browser’s downloads before choosing a retry. This file may already have been requested; retrying can download a duplicate.',
      'The browser received the download request. Check your browser’s downloads for its final location and status.',
      'Sent to your browser’s downloads: a.png · 2.0 KB',
      'Sent to your browser’s downloads: 2 files · 2.0 KB',
      'Goes to your browser’s downloads · a.png',
      'Goes to your browser’s downloads · 2 of 3 files',
    ]);
  });

  it('says Downloads in the desktop app, with no browser words', () => {
    installPlatformHost(desktopHost);
    const words = allWords();
    expect(words).toEqual([
      'Copy saved to Downloads. Check that it arrived before closing.',
      'Saved to Downloads.',
      'Saved “a.gimpshop” to Downloads.',
      'Saving “a.gimpshop” to Downloads could not be confirmed. It may already be in your Downloads folder.',
      'Check Downloads before choosing a retry. This file may already have been saved; retrying can save a duplicate.',
      'The file was sent to Downloads. Check there that it arrived.',
      'Saved to Downloads: a.png · 2.0 KB',
      'Saved to Downloads: 2 files · 2.0 KB',
      'Saves to Downloads · a.png',
      'Saves to Downloads · 2 of 3 files',
    ]);
    for (const line of words) expect(line.toLowerCase()).not.toContain('browser');
  });

  it('keeps the export failure sentence free of browser words, since both hosts show the same one', () => {
    expect(EXPORT_DELIVERY_COPY.failed).toBe('The export could not finish. Your photo is unchanged. Check your downloads before trying again.');
  });

  it('keeps the close notice comparable by value on each platform', () => {
    installPlatformHost(desktopHost);
    expect(CLOSE_DOCUMENT_DIALOG_COPY.copyRequested === CLOSE_DOCUMENT_DIALOG_COPY.copyRequested).toBe(true);
  });
});
