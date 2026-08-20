import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from './pngWriter';

/**
 * An independent inverse, written against RFC 2083 rather than against the
 * writer, so a shared misunderstanding cannot make both agree.
 */
function decodeRgba8Png(bytes: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  let offset = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const start = offset + 8;

    if (type === 'IHDR') {
      width = view.getUint32(start, false);
      height = view.getUint32(start + 4, false);
      expect(bytes[start + 8]).toBe(8); // bit depth
      expect(bytes[start + 9]).toBe(6); // truecolour with alpha
      expect(bytes[start + 12]).toBe(0); // not interlaced
    }

    if (type === 'IDAT') {
      idat.push(bytes.subarray(start, start + length));
    }

    if (type === 'IEND') {
      break;
    }

    offset = start + length + 4;
  }

  const merged = new Uint8Array(idat.reduce((total, part) => total + part.length, 0));
  let mergeOffset = 0;

  for (const part of idat) {
    merged.set(part, mergeOffset);
    mergeOffset += part.length;
  }

  const raw = unzlibSync(merged);
  const stride = width * 4;
  const data = new Uint8Array(stride * height);
  let rawOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const filter = raw[rawOffset] ?? 0;

    rawOffset += 1;

    for (let index = 0; index < stride; index += 1) {
      const value = raw[rawOffset] ?? 0;

      rawOffset += 1;

      const left = index >= 4 ? data[y * stride + index - 4] ?? 0 : 0;
      const up = y > 0 ? data[(y - 1) * stride + index] ?? 0 : 0;
      const upLeft = y > 0 && index >= 4 ? data[(y - 1) * stride + index - 4] ?? 0 : 0;
      let recon: number;

      if (filter === 0) recon = value;
      else if (filter === 1) recon = value + left;
      else if (filter === 2) recon = value + up;
      else if (filter === 3) recon = value + ((left + up) >> 1);
      else {
        const estimate = left + up - upLeft;
        const dLeft = Math.abs(estimate - left);
        const dUp = Math.abs(estimate - up);
        const dUpLeft = Math.abs(estimate - upLeft);
        const predictor = dLeft <= dUp && dLeft <= dUpLeft ? left : dUp <= dUpLeft ? up : upLeft;

        recon = value + predictor;
      }

      data[y * stride + index] = recon & 0xff;
    }
  }

  return { data, height, width };
}

/** Every alpha where premultiplied 8-bit storage measurably destroys colour, plus the ends. */
const ALPHAS = [0, 1, 2, 3, 5, 8, 13, 16, 32, 64, 100, 128, 200, 254, 255];
const COLORS = [
  [200, 100, 37],
  [255, 128, 1],
  [17, 233, 91],
  [1, 2, 3],
  [254, 253, 252],
];

function alphaSweep(): { width: number; height: number; data: Uint8Array } {
  const width = ALPHAS.length;
  const height = COLORS.length;
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const color = COLORS[y] ?? [0, 0, 0];
      const offset = (y * width + x) * 4;

      data[offset] = color[0] ?? 0;
      data[offset + 1] = color[1] ?? 0;
      data[offset + 2] = color[2] ?? 0;
      data[offset + 3] = ALPHAS[x] ?? 0;
    }
  }

  return { data, height, width };
}

/**
 * What a premultiplied 8-bit canvas backing store does to straight alpha: round
 * on the way in, divide back out on the way to the encoder. This models the
 * encoder being replaced, so the fidelity assertion below is measured against a
 * concrete alternative rather than against nothing.
 */
function throughPremultipliedStorage(pixels: { width: number; height: number; data: Uint8Array }): Uint8Array {
  const out = new Uint8Array(pixels.data.length);

  for (let index = 0; index < pixels.data.length; index += 4) {
    const alpha = pixels.data[index + 3] ?? 0;

    out[index + 3] = alpha;

    for (let channel = 0; channel < 3; channel += 1) {
      const straight = pixels.data[index + channel] ?? 0;
      const premultiplied = Math.round((straight * alpha) / 255);

      out[index + channel] = alpha === 0 ? 0 : Math.min(255, Math.round((premultiplied * 255) / alpha));
    }
  }

  return out;
}

describe('encodeRgba8Png', () => {
  it('round-trips straight-alpha pixels byte for byte', () => {
    const source = alphaSweep();
    const decoded = decodeRgba8Png(encodeRgba8Png(source));

    expect(decoded.width).toBe(source.width);
    expect(decoded.height).toBe(source.height);
    expect([...decoded.data]).toEqual([...source.data]);
  });

  it('preserves the colour a premultiplied canvas would have destroyed', () => {
    // This is the seam the project writers were losing. If the writer ever goes
    // back through a canvas, `lossy` and `decoded` converge and this fails.
    const source = alphaSweep();
    const lossy = throughPremultipliedStorage(source);
    const decoded = decodeRgba8Png(encodeRgba8Png(source)).data;

    let damaged = 0;

    for (let index = 0; index < source.data.length; index += 1) {
      if (lossy[index] !== source.data[index]) {
        damaged += 1;
      }
    }

    // The alternative really is lossy on this input — otherwise the assertion below proves nothing.
    expect(damaged).toBeGreaterThan(20);
    expect([...decoded]).toEqual([...source.data]);
  });

  it('keeps RGB under a fully transparent pixel', () => {
    // Premultiplied storage cannot represent this at all: alpha 0 erases RGB.
    const source = { data: Uint8Array.from([120, 45, 200, 0]), height: 1, width: 1 };

    expect([...decodeRgba8Png(encodeRgba8Png(source)).data]).toEqual([120, 45, 200, 0]);
  });

  it('encodes a non-square image with the rows in order', () => {
    const width = 3;
    const height = 5;
    const data = new Uint8Array(width * height * 4);

    for (let index = 0; index < width * height; index += 1) {
      data.set([index * 7, index * 3, index, 255 - index], index * 4);
    }

    const decoded = decodeRgba8Png(encodeRgba8Png({ data, height, width }));

    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(5);
    expect([...decoded.data]).toEqual([...data]);
  });

  it('compresses flat regions rather than emitting them raw', () => {
    const width = 64;
    const height = 64;
    const data = new Uint8Array(width * height * 4).fill(200);
    const encoded = encodeRgba8Png({ data, height, width });

    // Filtering plus deflate; a filter-0-only writer would land far above this.
    expect(encoded.length).toBeLessThan(data.length / 20);
  });

  it('rejects a buffer that does not match its dimensions', () => {
    expect(() => encodeRgba8Png({ data: new Uint8Array(8), height: 2, width: 2 })).toThrow('does not match');
  });
});
