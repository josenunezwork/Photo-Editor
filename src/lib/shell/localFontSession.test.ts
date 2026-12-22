import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LocalFontDiscoveryResult, LocalFontFaceMetadata } from './fontCatalog';

const discoverLocalFonts = vi.fn<() => Promise<LocalFontDiscoveryResult>>();
const localFontAccessCapability = vi.fn(() => ({
  status: 'available' as const,
  message: 'Installed fonts are private until you choose Load Installed Fonts.',
}));

vi.mock('./fontCatalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./fontCatalog')>();
  return {
    ...actual,
    discoverLocalFonts: () => discoverLocalFonts(),
    localFontAccessCapability: () => localFontAccessCapability(),
  };
});

const {
  canLoadSessionLocalFonts,
  getLocalFontSessionSnapshot,
  loadSessionLocalFonts,
  resetLocalFontSessionForTests,
  subscribeLocalFontSession,
} = await import('./localFontSession');

function deferred() {
  let resolve: (result: LocalFontDiscoveryResult) => void = () => undefined;
  const promise = new Promise<LocalFontDiscoveryResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const SAMPLE_FACES: LocalFontFaceMetadata[] = [
  { family: 'Acme Sans', fullName: 'Acme Sans Regular', postscriptName: 'AcmeSans-Regular', style: 'Regular' },
  { family: 'Acme Sans', fullName: 'Acme Sans Bold', postscriptName: 'AcmeSans-Bold', style: 'Bold' },
];

beforeEach(() => {
  discoverLocalFonts.mockReset();
  localFontAccessCapability.mockReset();
  localFontAccessCapability.mockReturnValue({
    status: 'available',
    message: 'Installed fonts are private until you choose Load Installed Fonts.',
  });
  resetLocalFontSessionForTests();
});

afterEach(() => {
  resetLocalFontSessionForTests();
});

describe('localFontSession', () => {
  it('starts idle without calling discoverLocalFonts on snapshot reads', () => {
    const initial = getLocalFontSessionSnapshot();
    expect(initial).toEqual({
      faces: [],
      status: 'idle',
      message: 'Installed fonts are private until you choose Load Installed Fonts.',
    });
    expect(canLoadSessionLocalFonts(initial.status)).toBe(true);
    expect(discoverLocalFonts).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent loads, notifies subscribers, and caches loaded faces for the session', async () => {
    const pending = deferred();
    discoverLocalFonts.mockReturnValue(pending.promise);
    const statuses: string[] = [];
    const unsubscribe = subscribeLocalFontSession(() => {
      statuses.push(getLocalFontSessionSnapshot().status);
    });

    const first = loadSessionLocalFonts();
    const second = loadSessionLocalFonts();
    expect(first).toBe(second);
    expect(discoverLocalFonts).toHaveBeenCalledTimes(1);
    expect(getLocalFontSessionSnapshot().status).toBe('loading');

    pending.resolve({ status: 'loaded', faces: SAMPLE_FACES, message: 'Loaded 1 installed font family.' });
    const settled = await first;

    expect(settled).toEqual({
      faces: SAMPLE_FACES,
      status: 'loaded',
      message: 'Loaded 1 installed font family.',
    });
    expect(statuses).toEqual(['loading', 'loaded']);
    expect(canLoadSessionLocalFonts(settled.status)).toBe(false);

    // Subsequent calls return the cached session without re-querying.
    const cached = await loadSessionLocalFonts();
    expect(cached).toBe(settled);
    expect(discoverLocalFonts).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('allows retrying after denied or error and ignores stale promises after reset', async () => {
    discoverLocalFonts.mockResolvedValueOnce({
      status: 'denied',
      faces: [],
      message: 'Access to installed fonts was not granted. Built-in fonts are still available.',
    });
    const denied = await loadSessionLocalFonts();
    expect(denied.status).toBe('denied');
    expect(canLoadSessionLocalFonts(denied.status)).toBe(true);

    const stale = deferred();
    discoverLocalFonts.mockReturnValueOnce(stale.promise);
    const inFlight = loadSessionLocalFonts();
    resetLocalFontSessionForTests();

    stale.resolve({ status: 'loaded', faces: SAMPLE_FACES, message: 'Loaded 1 installed font family.' });
    await inFlight;

    expect(getLocalFontSessionSnapshot()).toEqual({
      faces: [],
      status: 'idle',
      message: 'Installed fonts are private until you choose Load Installed Fonts.',
    });
  });

  it('settles to retryable error status instead of staying stuck loading if discovery rejects', async () => {
    discoverLocalFonts.mockRejectedValueOnce(new Error('unexpected failure'));
    const settled = await loadSessionLocalFonts();

    expect(settled).toEqual({
      faces: [],
      status: 'error',
      message: 'Installed fonts could not be loaded. Built-in fonts are still available.',
    });
    expect(getLocalFontSessionSnapshot()).toEqual(settled);
    expect(canLoadSessionLocalFonts(settled.status)).toBe(true);

    discoverLocalFonts.mockResolvedValueOnce({
      status: 'loaded',
      faces: SAMPLE_FACES,
      message: 'Loaded 1 installed font family.',
    });
    const retried = await loadSessionLocalFonts();
    expect(retried.status).toBe('loaded');
    expect(retried.faces).toEqual(SAMPLE_FACES);
  });
});
