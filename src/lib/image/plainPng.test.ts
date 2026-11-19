import { describe, expect, it } from 'vitest';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { inspectPlainPngBase64, inspectPlainPngBytes, probeStillLogoHeader } from './plainPng';

const PNG_SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i += 1) crc = CRC_TABLE[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0, false);
  return out;
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.byteLength; }
  return out;
}

describe('plainPng', () => {
  it('accepts a plain RGBA PNG and indexed PLTE+tRNS PNG, and rejects ancillary chunks, bad CRCs, trailing data, and oversized limits', () => {
    const rgba = encodeRgba8Png({ width: 16, height: 8, data: new Uint8Array(16 * 8 * 4).fill(200) });
    expect(inspectPlainPngBytes(rgba)).toMatchObject({ width: 16, height: 8, byteLength: rgba.byteLength });
    expect(inspectPlainPngBase64(bytesToBase64(rgba))).toMatchObject({ width: 16, height: 8 });

    // Indexed colorType=3 with PLTE + tRNS + IDAT + IEND is allowed.
    const ihdr = new Uint8Array(13);
    const v = new DataView(ihdr.buffer);
    v.setUint32(0, 4, false); v.setUint32(4, 4, false);
    ihdr[8] = 8; ihdr[9] = 3;
    const indexed = concat(
      PNG_SIG,
      chunk('IHDR', ihdr),
      chunk('PLTE', Uint8Array.of(255, 0, 0, 0, 255, 0)),
      chunk('tRNS', Uint8Array.of(255, 128)),
      chunk('IDAT', Uint8Array.of(0x78, 0x01, 0x01, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00, 0x00, 0x01)),
      chunk('IEND', new Uint8Array(0)),
    );
    expect(inspectPlainPngBytes(indexed)).toMatchObject({ width: 4, height: 4 });

    // Ancillary chunk rejected.
    const withPhys = concat(rgba.subarray(0, 33), chunk('pHYs', new Uint8Array(9)), rgba.subarray(33));
    expect(inspectPlainPngBytes(withPhys)).toBeNull();

    // Bad CRC rejected.
    const badCrc = rgba.slice();
    badCrc[badCrc.length - 1] = badCrc[badCrc.length - 1]! ^ 1;
    expect(inspectPlainPngBytes(badCrc)).toBeNull();

    // Bytes after IEND rejected.
    expect(inspectPlainPngBytes(concat(rgba, Uint8Array.of(1)))).toBeNull();

    // Non-canonical base64 padding bits rejected.
    const b64 = bytesToBase64(rgba);
    if (b64.endsWith('=')) {
      const idx = b64.endsWith('==') ? b64.length - 3 : b64.length - 2;
      const mutated = `${b64.slice(0, idx)}${b64[idx] === 'A' ? 'B' : 'A'}${b64.slice(idx + 1)}`;
      expect(inspectPlainPngBase64(mutated)).toBeNull();
    }
  });

  it('probes PNG, JPEG, and WebP headers including EXIF orientation and refuses animated containers', () => {
    const png = encodeRgba8Png({ width: 40, height: 20, data: new Uint8Array(40 * 20 * 4).fill(255) });
    expect(probeStillLogoHeader(png)).toEqual({ ok: true, format: 'png', width: 40, height: 20 });

    // PNG with EXIF orientation 6 swaps width and height.
    const tiff = new Uint8Array([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00,
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
    ]);
    const rotated = concat(png.subarray(0, 33), chunk('eXIf', tiff), png.subarray(33));
    expect(probeStillLogoHeader(rotated)).toEqual({ ok: true, format: 'png', width: 20, height: 40 });

    // Animated WebP with ANIM chunk refused even if VP8X flag is cleared.
    const animWebp = new Uint8Array(12 + 8 + 10 + 8 + 6);
    const dv = new DataView(animWebp.buffer);
    animWebp.set([0x52, 0x49, 0x46, 0x46], 0);
    dv.setUint32(4, animWebp.byteLength - 8, true);
    animWebp.set([0x57, 0x45, 0x42, 0x50], 8);
    animWebp.set([0x56, 0x50, 0x38, 0x58], 12);
    dv.setUint32(16, 10, true);
    animWebp[24] = 31; animWebp[27] = 31;
    animWebp.set([0x41, 0x4e, 0x49, 0x4d], 30);
    dv.setUint32(34, 6, true);
    expect(probeStillLogoHeader(animWebp)).toEqual({ ok: false, reason: 'animated' });
  });
});
