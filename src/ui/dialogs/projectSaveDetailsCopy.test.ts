import { afterEach, describe, expect, it } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import type { ProjectSaveOutcome } from '@/lib/project/projectSaveOutcome';
import type { ProjectSaveDestination } from '@/lib/project/projectSavePresentation';

import { PROJECT_SAVE_DETAILS_COPY } from './projectSaveDetailsCopy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

const reviewDestination: ProjectSaveDestination = {
  tabId: 'tab',
  documentId: 'doc',
  documentEpoch: 1,
  kind: 'correspondence-review',
  fileName: 'hero.gimpshop',
  openedFileName: 'hero.gimpshop',
};

const outcome = (delivery: ProjectSaveOutcome['delivery']): ProjectSaveOutcome => ({
  fileName: 'hero.gimpshop',
  delivery,
  editorCompletion: 'complete',
});

afterEach(() => {
  installPlatformHost(webPlatformHost);
});

describe('PROJECT_SAVE_DETAILS_COPY across platforms', () => {
  it('keeps browser wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(PROJECT_SAVE_DETAILS_COPY.browserCaveat).toBe(
      'Check that the file arrived in your browser downloads. The editor cannot confirm its arrival.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.repeatDownload).toBe(
      'Another Save may request another copy. Check your browser downloads before continuing.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.copyRecovery).toBe(
      'Save Project As downloads a copy and may switch Save to browser downloads, ending updates to the opened file even if the editor cannot finish every step.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.destination(reviewDestination)).toBe(
      'This file can’t be saved in place any more. Use Save Project As to download a copy.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.delivery(outcome('download-requested'))).toBe(
      'Sent “hero.gimpshop” to your browser downloads.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.delivery(outcome('download-unconfirmed'))).toBe(
      'The download for “hero.gimpshop” could not be confirmed. It may already have reached your browser downloads.',
    );
  });

  it('says Saved to Downloads on desktop with no arrival-confirmation or browser words', () => {
    installPlatformHost(desktopHost);
    expect(PROJECT_SAVE_DETAILS_COPY.browserCaveat).toBe('Saved to Downloads.');
    expect(PROJECT_SAVE_DETAILS_COPY.repeatDownload).toBe(
      'Another Save may save another copy. Check your Downloads folder before continuing.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.copyRecovery).toBe(
      'Save Project As saves a copy to Downloads and may switch Save to your Downloads folder, ending updates to the opened file even if the editor cannot finish every step.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.destination(reviewDestination)).toBe(
      'This file can’t be saved in place any more. Use Save Project As to save a copy.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.delivery(outcome('download-requested'))).toBe(
      'Saved “hero.gimpshop” to Downloads.',
    );
    expect(PROJECT_SAVE_DETAILS_COPY.delivery(outcome('download-unconfirmed'))).toBe(
      'Saving “hero.gimpshop” to Downloads could not be confirmed. It may already be in your Downloads folder.',
    );

    const desktopStrings = [
      PROJECT_SAVE_DETAILS_COPY.browserCaveat,
      PROJECT_SAVE_DETAILS_COPY.repeatDownload,
      PROJECT_SAVE_DETAILS_COPY.copyRecovery,
      PROJECT_SAVE_DETAILS_COPY.destination(reviewDestination),
      PROJECT_SAVE_DETAILS_COPY.delivery(outcome('download-requested')),
      PROJECT_SAVE_DETAILS_COPY.delivery(outcome('download-unconfirmed')),
    ];
    for (const line of desktopStrings) {
      expect(line, line).not.toMatch(/browser|confirm its arrival/iu);
    }
  });

  it('does not claim a desktop save reached Downloads when delivery is unconfirmed', () => {
    installPlatformHost(desktopHost);
    expect(PROJECT_SAVE_DETAILS_COPY.caveatFor('download-requested')).toBe('Saved to Downloads.');
    const line = PROJECT_SAVE_DETAILS_COPY.caveatFor('download-unconfirmed');
    expect(line).not.toContain('Saved to Downloads.');
    expect(line).not.toMatch(/browser|confirm its arrival/iu);
    installPlatformHost(webPlatformHost);
    expect(PROJECT_SAVE_DETAILS_COPY.caveatFor('download-unconfirmed')).toBe(PROJECT_SAVE_DETAILS_COPY.browserCaveat);
  });

  it('claims a file landed in Downloads only where the app saved it there itself', () => {
    installPlatformHost(webPlatformHost);
    expect(PROJECT_SAVE_DETAILS_COPY.where(outcome('download-requested'), reviewDestination)).toBe('Sent to your browser downloads.');
    const download: ProjectSaveDestination = { ...reviewDestination, kind: 'download', openedFileName: null };
    for (const line of [
      PROJECT_SAVE_DETAILS_COPY.where(outcome('download-unconfirmed'), download),
      PROJECT_SAVE_DETAILS_COPY.where(null, download),
      PROJECT_SAVE_DETAILS_COPY.destination(download),
      PROJECT_SAVE_DETAILS_COPY.subtitle('hero.gimpshop', 'sent'),
      PROJECT_SAVE_DETAILS_COPY.browserCaveat,
      PROJECT_SAVE_DETAILS_COPY.repeatDownload,
    ]) expect(line).not.toContain('Downloads folder');
    installPlatformHost(desktopHost);
    expect(PROJECT_SAVE_DETAILS_COPY.where(outcome('download-requested'), reviewDestination)).toBe('Saved to your Downloads folder.');
  });

  it('reads the host per use so switching hosts updates the copy immediately', () => {
    installPlatformHost(desktopHost);
    expect(PROJECT_SAVE_DETAILS_COPY.browserCaveat).toBe('Saved to Downloads.');
    installPlatformHost(webPlatformHost);
    expect(PROJECT_SAVE_DETAILS_COPY.browserCaveat).toBe(
      'Check that the file arrived in your browser downloads. The editor cannot confirm its arrival.',
    );
  });
});
