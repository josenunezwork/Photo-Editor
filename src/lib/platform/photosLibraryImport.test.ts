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

  it('still imports from an older shell, which tells of nothing left out', async () => {
    const pick = async () => ({ ok: true, value: { items: [item('photo-1.heic')] } });
    const result = await importFromPhotos(person, { host: hostWith({ pick }), drop: () => true });
    expect([result.status, photosImportNotice(result)]).toEqual(['imported', null]);
  });
});
