import { describe, expect, it, vi } from 'vitest';

import { photosImportNotice } from '@/ui/hub/startSectionCopy';

import type { PlatformHost } from './host/platformHost';
import { importFromPhotos } from './photosLibraryImport';

const person = { isTrusted: true };
const item = (name: string) => ({ name, bytes: new Uint8Array([1]) });
const hostWith = (photos: unknown) => ({ photos }) as unknown as PlatformHost;

describe('importFromPhotos', () => {
  it('says how many of the picked pictures came in and names the rest', async () => {
    const pick = vi.fn(async () => ({ ok: true, value: { items: [item('photo-1.heic'), item('photo-2.jpg')], left: ['IMG_3.cr2'] } }));
    const result = await importFromPhotos(person, { host: hostWith({ pick }), drop: () => true });
    expect(photosImportNotice(result)).toBe('2 of 3 pictures came in. Left out: “IMG_3.cr2”.');
  });

  it('says so when not one picture came in', async () => {
    const pick = async () => ({ ok: true, value: { items: [], left: ['IMG_3.cr2'] } });
    const drop = vi.fn(() => true);
    expect(photosImportNotice(await importFromPhotos(person, { host: hostWith({ pick }), drop }))).toBe('Could not import “IMG_3.cr2” from Photos.');
    expect(drop).not.toHaveBeenCalled();
  });

  it('takes a large pick in several replies and hands it on as one', async () => {
    const pick = async () => ({ ok: true, value: { items: [item('photo-1.heic')], left: [], waiting: 2 } });
    const next = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { items: [item('photo-2.heic')], left: [], waiting: 1 } })
      .mockResolvedValueOnce({ ok: true, value: { items: [item('photo-3.heic')], left: [] } });
    const drop = vi.fn((_files: readonly File[]) => true);
    expect(photosImportNotice(await importFromPhotos(person, { host: hostWith({ pick, next }), drop }))).toBeNull();
    expect(drop.mock.calls.map(([files]) => files.map(file => file.name))).toEqual([['photo-1.heic', 'photo-2.heic', 'photo-3.heic']]);
  });

  it('keeps what came in and counts the rest when a later reply fails', async () => {
    const pick = async () => ({ ok: true, value: { items: [item('photo-1.heic')], left: [], waiting: 2 } });
    const next = async () => ({ ok: false, code: 'failed' });
    expect(photosImportNotice(await importFromPhotos(person, { host: hostWith({ pick, next }), drop: () => true })))
      .toBe('1 of 3 pictures came in. Import the others again.');
  });

  it('still imports from an older shell, which tells of nothing left out', async () => {
    const pick = async () => ({ ok: true, value: { items: [item('photo-1.heic')] } });
    const result = await importFromPhotos(person, { host: hostWith({ pick }), drop: () => true });
    expect([result.status, photosImportNotice(result)]).toEqual(['imported', null]);
  });
});
