import { afterEach, describe, expect, it } from 'vitest';

import { installPlatformHost, webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

import { RECENTS_SECTION_COPY as COPY } from './recentsSectionCopy';

const desktopHost = Object.freeze({
  ...webPlatformHost,
  memory: Object.freeze({ limits: () => Promise.resolve({ totalBytes: 1, jsHeapBytes: 1 }) }),
}) as unknown as PlatformHost;

afterEach(() => {
  installPlatformHost(webPlatformHost);
});

describe('RECENTS_SECTION_COPY', () => {
  it('uses Choose Photos… for the empty-state primary action, matching Start', () => {
    expect(COPY.startAction).toBe('Choose Photos…');
    expect(COPY.emptyDescription).toBe('Photos and projects you open, save or export appear here.');
  });

  it('keeps the existing browser file-picker wording on the web', () => {
    installPlatformHost(webPlatformHost);
    expect(COPY.activityHeading).toBe('Files');
    expect(COPY.pickAgainLabel('Shop.gimpshop')).toBe('Choose Shop.gimpshop again');
    expect(COPY.reopenLabel('Shop.jpg')).toBe('Reopen Shop.jpg');
  });

  it('uses Open on desktop', () => {
    installPlatformHost(desktopHost);
    expect(COPY.pickAgainLabel('Shop.gimpshop')).toBe('Open Shop.gimpshop');
    expect(COPY.reopenLabel('Shop.jpg')).toBe('Reopen Shop.jpg');

    const strings = [
      COPY.emptyTitle,
      COPY.emptyDescription,
      COPY.startAction,
      COPY.activityHeading,
      COPY.reopenLabel('Shop.jpg'),
      COPY.pickAgainLabel('Shop.gimpshop'),
    ];
    for (const text of strings) {
      expect(text, text).not.toMatch(/browser|file picker|pick |choose .* again/iu);
    }
  });

  it('reads the platform host dynamically after import', () => {
    expect(COPY.pickAgainLabel('Shop.gimpshop')).toBe('Choose Shop.gimpshop again');

    installPlatformHost(desktopHost);
    expect(COPY.pickAgainLabel('Shop.gimpshop')).toBe('Open Shop.gimpshop');

    installPlatformHost(webPlatformHost);
  });
});
