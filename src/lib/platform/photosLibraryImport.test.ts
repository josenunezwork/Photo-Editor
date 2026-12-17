// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { OPEN_MAX_ATTEMPTS, OPEN_RETRY_MS } from '@/lib/platform/desktopFileOpen';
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

  describe('queued delivery (the Finder-open retry)', () => {
    const one = () => fakeHost({ ok: true, value: { items: [{ name: 'a.png', bytes: Uint8Array.from([1]) }] } });
    function timers() {
      const queue: Array<{ fn: () => void; ms: number }> = [];
      return { queue, setTimer: (fn: () => void, ms: number) => { queue.push({ fn, ms }); return queue.length; } };
    }

    it('keeps the picks and delivers them once the editor takes the drop', async () => {
      const t = timers();
      let ready = false;
      const drop = vi.fn((_files: readonly File[]) => ready);
      const pending = importFromPhotos(CLICK, { host: one().host, drop, retry: true, setTimer: t.setTimer });
      await vi.waitFor(() => { expect(t.queue.length).toBe(1); });
      expect(t.queue[0]!.ms).toBe(OPEN_RETRY_MS);
      t.queue.shift()!.fn();
      await vi.waitFor(() => { expect(t.queue.length).toBe(1); });
      ready = true;
      t.queue.shift()!.fn();
      expect(await pending).toEqual({ status: 'imported', count: 1 });
      expect(drop).toHaveBeenCalledTimes(3);
      expect(drop.mock.calls[2]![0].map(file => file.name)).toEqual(['a.png']);
    });

    it('gives up as not-taken after the same attempt ceiling the Finder path uses', async () => {
      const t = timers();
      const drop = vi.fn((_files: readonly File[]) => false);
      const pending = importFromPhotos(CLICK, { host: one().host, drop, retry: true, setTimer: t.setTimer });
      for (let i = 0; i < OPEN_MAX_ATTEMPTS - 1; i++) {
        await vi.waitFor(() => { expect(t.queue.length).toBe(1); });
        t.queue.shift()!.fn();
      }
      expect(await pending).toEqual({ status: 'not-taken', count: 1 });
      expect(drop).toHaveBeenCalledTimes(OPEN_MAX_ATTEMPTS);
      expect(t.queue.length).toBe(0);
    });

    it('retries the default editor drop (no injected drop) without being asked', async () => {
      const t = timers();
      const seen: boolean[] = [];
      // jsdom has no DataTransfer/DragEvent; the drop path needs only a cancelable event.
      vi.stubGlobal('DataTransfer', class { readonly items = { add: () => undefined }; });
      vi.stubGlobal('DragEvent', class extends Event {});
      const onDrop = (event: Event) => { seen.push(true); if (seen.length >= 2) event.preventDefault(); };
      window.addEventListener('drop', onDrop);
      try {
        const pending = importFromPhotos(CLICK, { host: one().host, setTimer: t.setTimer });
        await vi.waitFor(() => { expect(t.queue.length).toBe(1); });
        t.queue.shift()!.fn();
        expect(await pending).toEqual({ status: 'imported', count: 1 });
        expect(seen.length).toBe(2);
      } finally {
        window.removeEventListener('drop', onDrop);
        vi.unstubAllGlobals();
      }
    });

    it('does not retry a caller-supplied drop that refuses (its target is gone)', async () => {
      const t = timers();
      const drop = vi.fn((_files: readonly File[]) => false);
      expect(await importFromPhotos(CLICK, { host: one().host, drop, setTimer: t.setTimer })).toEqual({ status: 'not-taken', count: 1 });
      expect(drop).toHaveBeenCalledTimes(1);
      expect(t.queue.length).toBe(0);
    });
  });
});
