import { describe, expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { canImportFromPhotos, importFromPhotos, PHOTOS_IMPORT_MAX } from './photosLibraryImport';

const CLICK = { isTrusted: true };

function fakeHost(reply: unknown) {
  const pick = vi.fn(async (_request: { max: number }) => reply);
  const host = { ...webPlatformHost, photos: { pick } } as unknown as PlatformHost;
  return { host, pick };
}

describe('Import from Photos', () => {
  it('is not offered on the web and does nothing there', async () => {
    expect(canImportFromPhotos(webPlatformHost)).toBe(false);
    const drop = vi.fn();
    expect(await importFromPhotos(CLICK, { host: webPlatformHost, drop })).toEqual({ status: 'unavailable' });
    expect(drop).not.toHaveBeenCalled();
  });

  it('is offered where host.photos exists', () => {
    expect(canImportFromPhotos(fakeHost({ ok: false, code: 'cancelled' }).host)).toBe(true);
  });

  it('hands the picks to the existing open path as one drop of typed Files', async () => {
    const f = fakeHost({ ok: true, value: { items: [{ name: 'photo-1.heic', bytes: Uint8Array.from([1, 2, 3]) }, { name: 'photo-2.jpg', bytes: Uint8Array.from([4]) }] } });
    const drop = vi.fn((_files: readonly File[]) => true);
    expect(await importFromPhotos(CLICK, { host: f.host, drop })).toEqual({ status: 'imported', count: 2 });
    expect(f.pick).toHaveBeenCalledWith({ max: PHOTOS_IMPORT_MAX });
    const files = drop.mock.calls[0]![0];
    expect(files.map(file => [file.name, file.type, file.size])).toEqual([['photo-1.heic', 'image/heic', 3], ['photo-2.jpg', 'image/jpeg', 1]]);
  });

  it('says when the editor did not take the drop, and clamps max', async () => {
    const f = fakeHost({ ok: true, value: { items: [{ name: 'a.png', bytes: Uint8Array.from([1]) }] } });
    expect(await importFromPhotos(CLICK, { host: f.host, drop: () => false, max: 500 })).toEqual({ status: 'not-taken', count: 1 });
    expect(f.pick).toHaveBeenCalledWith({ max: PHOTOS_IMPORT_MAX });
  });

  it.each(['cancelled', 'denied', 'unavailable', 'too-large', 'timeout'] as const)('passes %s through', async (code) => {
    const drop = vi.fn();
    expect(await importFromPhotos(CLICK, { host: fakeHost({ ok: false, code }).host, drop })).toEqual({ status: code });
    expect(drop).not.toHaveBeenCalled();
  });

  it('maps other errors and a throwing host to failed', async () => {
    expect(await importFromPhotos(CLICK, { host: fakeHost({ ok: false, code: 'bad-reply' }).host })).toEqual({ status: 'failed' });
    const host = { ...webPlatformHost, photos: { pick: () => { throw new Error('boom'); } } } as unknown as PlatformHost;
    expect(await importFromPhotos(CLICK, { host })).toEqual({ status: 'failed' });
  });

  it('answers a person only: an untrusted (script-made) or missing event never opens the picker', async () => {
    const f = fakeHost({ ok: true, value: { items: [{ name: 'a.jpg', bytes: Uint8Array.from([1]) }] } });
    const drop = vi.fn(() => true);
    expect(await importFromPhotos({ isTrusted: false }, { host: f.host, drop })).toEqual({ status: 'refused' });
    expect(await importFromPhotos(undefined as unknown as { isTrusted: boolean }, { host: f.host, drop })).toEqual({ status: 'refused' });
    expect(f.pick).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
  });
});
