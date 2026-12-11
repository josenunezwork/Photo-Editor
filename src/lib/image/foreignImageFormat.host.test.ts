import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getPlatformHost, installPlatformHost, webPlatformHost, type PlatformHost, type PlatformImageSection } from '@/lib/platform/host/platformHost';

import { decodeForeignImageSurface, toBrowserDecodableImageFile } from './foreignImageFormat';

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)));
const heicFile = () => new File([fixture('heic.heic')], 'phone.heic', { type: 'image/heic' });
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Stands in for the system decoder's PNG; the tests only follow where it goes. */
const SYSTEM_PNG = Uint8Array.from([...PNG_SIGNATURE, 0x53, 0x59, 0x53]);

afterEach(() => {
  installPlatformHost(webPlatformHost);
});

function installImage(decodeHeic: () => Promise<unknown>) {
  const section = { decodeHeic: vi.fn(decodeHeic) };
  installPlatformHost({ ...webPlatformHost, image: section as unknown as PlatformImageSection } as PlatformHost);
  return section;
}

async function bytesOf(file: File): Promise<number[]> {
  return [...new Uint8Array(await file.arrayBuffer())];
}

describe('HEIC through the host system decoder (desktop editor open path only)', () => {
  it('routes an opted-in HEIC to the host and opens its PNG', async () => {
    const image = installImage(async () => ({ ok: true, value: { png: SYSTEM_PNG, width: 64, height: 48 } }));
    const file = heicFile();
    const opened = await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image });
    expect(image.decodeHeic).toHaveBeenCalledTimes(1);
    expect((image.decodeHeic.mock.calls[0] as unknown as [{ bytes: Uint8Array }])[0].bytes).toEqual(fixture('heic.heic'));
    expect(opened.name).toBe('phone.heic');
    expect(opened.type).toBe('image/png');
    expect(await bytesOf(opened)).toEqual([...SYSTEM_PNG]);
    // The surface route steps aside for it, and asking again does not decode again.
    expect(await decodeForeignImageSurface(file, undefined, { systemImage: getPlatformHost().image })).toBeNull();
    expect(await bytesOf(await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image }))).toEqual([...SYSTEM_PNG]);
    expect(image.decodeHeic).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a coded refusal', async () => ({ ok: false, code: 'failed' })],
    ['a throw', async () => { throw new Error('bridge gone'); }],
  ])('falls back to libheif silently on %s', async (_label, decodeHeic) => {
    const image = installImage(decodeHeic);
    const opened = await toBrowserDecodableImageFile(heicFile(), { systemImage: getPlatformHost().image });
    expect(image.decodeHeic).toHaveBeenCalledTimes(1);
    expect(opened.type).toBe('image/png');
    const bytes = await bytesOf(opened);
    expect(bytes.slice(0, 8)).toEqual(PNG_SIGNATURE);
    expect(bytes).not.toEqual([...SYSTEM_PNG]);
  });

  it('keeps libheif for every caller that does not opt in (batch ingest, previews, workers, scripts)', async () => {
    const image = installImage(async () => ({ ok: true, value: { png: SYSTEM_PNG, width: 64, height: 48 } }));
    const opened = await toBrowserDecodableImageFile(heicFile());
    expect(image.decodeHeic).not.toHaveBeenCalled();
    expect(await bytesOf(opened)).not.toEqual([...SYSTEM_PNG]);
    expect(await decodeForeignImageSurface(heicFile(), undefined)).toBeNull();
    expect(image.decodeHeic).not.toHaveBeenCalled();
  });

  it('keeps libheif on the web, where the host has no image section', async () => {
    expect(webPlatformHost.image).toBeNull();
    const opened = await toBrowserDecodableImageFile(heicFile(), { systemImage: getPlatformHost().image });
    expect((await bytesOf(opened)).slice(0, 8)).toEqual(PNG_SIGNATURE);
  });

  it('never sends a file that is not HEIC', async () => {
    const image = installImage(async () => ({ ok: true, value: { png: SYSTEM_PNG, width: 64, height: 48 } }));
    const png = new File([fixture('png-8bit.png')], 'flat.png', { type: 'image/png' });
    expect(await toBrowserDecodableImageFile(png, { systemImage: getPlatformHost().image })).toBe(png);
    const named = new File([fixture('jpeg-srgb.jpg')], 'mislabelled.heic', { type: 'image/heic' });
    await toBrowserDecodableImageFile(named, { systemImage: getPlatformHost().image });
    expect(image.decodeHeic).not.toHaveBeenCalled();
  });
});
