/**
 * tests/fixtures/formats/raw-patches.dng (3,474 bytes) is `writeSyntheticDng({ patches: PATCHES, columns: 3,
 * patchSize: 16 }).bytes` from rawDng.testFixture.ts, written to disk with `writeFileSync` by a two-line script run
 * through `npx vite-node`. The last test pins it byte for byte, so regenerating it is the same call.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { writeSyntheticDng } from './rawDng.testFixture';
import {
  RAW_WASM_SOURCE_PATH, RawImageDecodeError, decodeRawImage, hasRawImageExtension, sniffRawContainer,
} from './rawImageDecode';

const repoFile = (path: string) => new URL(`../../../${path}`, import.meta.url);
const wasm = new Uint8Array(readFileSync(repoFile(RAW_WASM_SOURCE_PATH)));
const MAX = 64_000_000;

const PATCHES: [number, number, number][] = [
  [200, 60, 40], [60, 160, 80], [50, 80, 190],
  [128, 128, 128], [230, 210, 160], [90, 50, 120],
];

/** CIE76 ΔE between two sRGB 8-bit colours (D65). */
function deltaE(a: readonly number[], b: readonly number[]): number {
  const lab = (rgb: readonly number[]) => {
    const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
    const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
    const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
    const f = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const [l1, a1, b1] = lab(a); const [l2, a2, b2] = lab(b);
  return Math.hypot(l1! - l2!, a1! - a2!, b1! - b2!);
}

const pixel = (image: { width: number; data: Uint8Array }, x: number, y: number) =>
  Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));

function tiffHead(entries: [number, number, number, number][], little = true): Uint8Array {
  const out = new Uint8Array(64);
  const view = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]);
  view.setUint32(4, 8, little);
  view.setUint16(8, entries.length, little);
  entries.forEach(([tag, type, count, value], i) => {
    view.setUint16(10 + i * 12, tag, little);
    view.setUint16(12 + i * 12, type, little);
    view.setUint32(14 + i * 12, count, little);
    view.setUint32(18 + i * 12, value, little);
  });
  return out;
}

describe('sniffRawContainer', () => {
  it('tells DNG from a plain TIFF and recognises the common RAW containers without decoding', () => {
    const dng = writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 8 }).bytes;
    expect(sniffRawContainer(dng)).toBe('dng');
    expect(sniffRawContainer(tiffHead([[256, 4, 1, 8], [257, 4, 1, 8]]))).toBeNull();
    expect(sniffRawContainer(tiffHead([[256, 4, 1, 8], [50706, 1, 4, 0x0104]], false))).toBe('dng');
    const cr2 = tiffHead([[256, 4, 1, 8]]); cr2.set([0x43, 0x52, 2, 0], 8); new DataView(cr2.buffer).setUint32(4, 16, true);
    expect(sniffRawContainer(cr2)).toBe('cr2');
    // NEF and ARW keep a reduced-size preview in the first IFD (NewSubfileType 1) and the sensor data in SubIFDs (330).
    const sony = tiffHead([[254, 4, 1, 1], [271, 2, 4, 0x594e4f53], [330, 4, 1, 60]]); // Make "SONY", inline
    expect(sniffRawContainer(sony)).toBe('arw');
    const nikon = tiffHead([[254, 4, 1, 1], [330, 4, 1, 60]], false); nikon.set([0, 3], 8);
    new DataView(nikon.buffer).setUint16(34, 271); new DataView(nikon.buffer).setUint16(36, 2);
    new DataView(nikon.buffer).setUint32(38, 6); new DataView(nikon.buffer).setUint32(42, 50);
    nikon.set(new TextEncoder().encode('NIKON\0'), 50);
    expect(sniffRawContainer(nikon)).toBe('nef');
    // A TIFF the makers' own software exports names the same Make and stays a TIFF.
    expect(sniffRawContainer(tiffHead([[254, 4, 1, 0], [271, 2, 4, 0x594e4f53]]))).toBeNull();
    const ascii = (text: string) => { const out = new Uint8Array(64); out.set(new TextEncoder().encode(text)); return out; };
    expect(sniffRawContainer(ascii('FUJIFILMCCD-RAW 0201'))).toBe('raf');
    expect(sniffRawContainer(ascii('\0\0\0\x18ftypcrx \0\0\0\x01'))).toBe('cr3');
    expect(sniffRawContainer(ascii('IIRO\x08\0\0\0'))).toBe('orf');
    expect(sniffRawContainer(ascii('IIU\0\x18\0\0\0'))).toBe('rw2');
    expect(sniffRawContainer(ascii('\0\0\0\x18ftypheic\0\0\0\0'))).toBeNull();
    expect(sniffRawContainer(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(0)]))).toBeNull();
    expect(sniffRawContainer(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(20).fill(0)]))).toBeNull();
    expect(hasRawImageExtension('A.DNG')).toBe(true);
    expect(hasRawImageExtension('a.nef')).toBe(true);
    expect(hasRawImageExtension('a.tif')).toBe(false);
  });
});

describe('decodeRawImage', () => {
  it('develops DNG patches within ΔE 3 of the colours written, with the as-shot white balance applied', async () => {
    const { bytes, width, height } = writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 16 });
    const image = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
    expect([image.width, image.height]).toEqual([width, height]);
    PATCHES.forEach((expected, index) => {
      const got = pixel(image, (index % 3) * 16 + 8, Math.floor(index / 3) * 16 + 8);
      expect(got[3]).toBe(255);
      expect(deltaE(got.slice(0, 3), expected), `patch ${String(index)} ${got.join(',')} vs ${expected.join(',')}`).toBeLessThan(3);
    });
  });

  it('applies the orientation: 6 turns the image a quarter clockwise', async () => {
    const { bytes, width, height } = writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 16, orientation: 6 });
    const image = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
    expect([image.width, image.height]).toEqual([height, width]);
    // Sensor top-left patch (red) lands top-right; sensor top-right patch (blue) lands bottom-right.
    expect(deltaE(pixel(image, image.width - 8, 8).slice(0, 3), PATCHES[0]!)).toBeLessThan(3);
    expect(deltaE(pixel(image, image.width - 8, image.height - 8).slice(0, 3), PATCHES[2]!)).toBeLessThan(3);
  });

  it('refuses a file over the pixel limit from its header', async () => {
    const { bytes } = writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 16 });
    await expect(decodeRawImage(bytes, { rendering: 'plain', maxPixels: 48 * 32 - 1, wasm })).rejects.toThrow(/larger than 1535 pixels/u);
  });

  it('refuses a binary that is not the pinned one, and an offline first use, with a plain reason', async () => {
    const { bytes } = writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 8 });
    await expect(decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, expectedSha256: '0'.repeat(64) }))
      .rejects.toMatchObject({ name: 'RawDecoderUnavailableError', message: expect.stringMatching(/is not the decoder/u) as unknown, cause: { message: expect.stringMatching(/is not the pinned/u) as unknown } });
    await expect(decodeRawImage(bytes, { maxPixels: MAX, expectedSha256: '3'.repeat(64) })).rejects.toThrow(/no page to load it from/u);
    vi.stubGlobal('location', new URL('http://127.0.0.1/app/'));
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    try {
      await expect(decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, expectedSha256: '1'.repeat(64) }))
        .rejects.toThrow(/network is unavailable/u);
      fetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, expectedSha256: '2'.repeat(64) })).rejects.toMatchObject({ name: 'RawDecoderUnavailableError', cause: { message: 'HTTP 404' } });
      expect(String(fetch.mock.calls[0]![0])).toMatch(/native\/raw-wasm\/raw_decoder\.wasm$/u);
    } finally { fetch.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('refuses the proprietary containers and damaged DNGs as RawImageDecodeError', async () => {
    const cr2 = tiffHead([[256, 4, 1, 8]]); cr2.set([0x43, 0x52, 2, 0], 8); new DataView(cr2.buffer).setUint32(4, 16, true);
    await expect(decodeRawImage(cr2, { rendering: 'plain', maxPixels: MAX, wasm })).rejects.toThrow(/CR2\) is not supported yet/u);
    const { bytes } = writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 8 });
    const truncated = bytes.slice(0, 400);
    await expect(decodeRawImage(truncated, { rendering: 'plain', maxPixels: MAX, wasm })).rejects.toBeInstanceOf(RawImageDecodeError);
    // The instance survives (or is replaced after a trap): a good file still decodes.
    expect((await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm })).width).toBe(24);
  });

  it('ships the LGPL notice with the crate and the committed tiny DNG fixture decodes', async () => {
    expect(readFileSync(repoFile('native/raw-wasm/NOTICE'), 'utf8')).toMatch(/rawloader 0\.37\.2[\s\S]*LGPL-2\.1/u);
    expect(readFileSync(repoFile('native/raw-wasm/Cargo.toml'), 'utf8')).toContain('LGPL-2.1');
    const committed = new Uint8Array(readFileSync(repoFile('tests/fixtures/formats/raw-patches.dng')));
    expect(committed.length).toBeLessThan(64 * 1024);
    expect(committed).toEqual(writeSyntheticDng({ patches: PATCHES, columns: 3, patchSize: 16, orientation: 1 }).bytes);
    const image = await decodeRawImage(committed, { rendering: 'plain', maxPixels: MAX, wasm });
    expect([image.width, image.height]).toEqual([48, 32]);
  });
});
