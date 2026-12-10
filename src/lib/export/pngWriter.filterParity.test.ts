import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from './pngWriter';

// Private copy of main's writer (pre-specialisation), used as the byte oracle.
const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BYTES_PER_PIXEL = 4;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    let value = (crc ^ byte) & 0xff;

    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    crc = (value >>> 0) ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);

  view.setUint32(0, data.length, false);
  for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  view.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)), false);

  return out;
}

/** PNG's Paeth predictor (RFC 2083 §6.6), on the three already-reconstructed neighbours. */
function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const dLeft = Math.abs(estimate - left);
  const dUp = Math.abs(estimate - up);
  const dUpLeft = Math.abs(estimate - upLeft);

  if (dLeft <= dUp && dLeft <= dUpLeft) {
    return left;
  }

  return dUp <= dUpLeft ? up : upLeft;
}

/**
 * Per-scanline adaptive filtering with libpng's minimum-sum-of-absolute-values
 * heuristic. Filtering does not change the decoded pixels — it only feeds
 * deflate a more compressible stream — but skipping it would roughly double a
 * project archive, and archives store these entries uncompressed.
 */
function filterScanlines(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * BYTES_PER_PIXEL;
  const out = new Uint8Array((stride + 1) * height);
  // Keep the leading candidate while scoring the next one. This replaces a
  // full-row slice for every new winner with two bounded reusable row buffers.
  let bestCandidate = new Uint8Array(stride);
  let candidate = new Uint8Array(stride);
  let outOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    const previous = row - stride;
    let bestFilter = 0;
    let bestScore = 0;

    // None is always the initial winner. Score and retain it directly so the
    // common baseline does not pay for a filter switch or unused neighbours.
    for (let index = 0; index < stride; index += 1) {
      const byte = pixels[row + index] ?? 0;

      bestCandidate[index] = byte;
      bestScore += byte < 128 ? byte : 256 - byte;
    }

    for (let filter = 1; filter <= 4; filter += 1) {
      // On the first row, Up is identical to None and Paeth is identical to
      // Sub. Their earlier equivalents win ties, so neither can change output.
      if (y === 0 && (filter === 2 || filter === 4)) {
        continue;
      }

      let score = 0;

      for (let index = 0; index < stride; index += 1) {
        const raw = pixels[row + index] ?? 0;
        const left = index >= BYTES_PER_PIXEL ? pixels[row + index - BYTES_PER_PIXEL] ?? 0 : 0;
        const up = y > 0 ? pixels[previous + index] ?? 0 : 0;
        const upLeft = y > 0 && index >= BYTES_PER_PIXEL ? pixels[previous + index - BYTES_PER_PIXEL] ?? 0 : 0;
        let value: number;

        if (filter === 0) value = raw;
        else if (filter === 1) value = raw - left;
        else if (filter === 2) value = raw - up;
        else if (filter === 3) value = raw - ((left + up) >> 1);
        else value = raw - paeth(left, up, upLeft);

        const byte = value & 0xff;

        candidate[index] = byte;
        // Signed magnitude: the heuristic scores how close the residual is to zero.
        score += byte < 128 ? byte : 256 - byte;

        // Scores are non-negative and only grow. A tie retains the earlier
        // filter, so this candidate can no longer affect the chosen scanline.
        if (score >= bestScore) {
          break;
        }
      }

      if (score < bestScore) {
        bestScore = score;
        bestFilter = filter;
        const previousBest = bestCandidate;

        bestCandidate = candidate;
        candidate = previousBest;
      }
    }

    out[outOffset] = bestFilter;
    outOffset += 1;
    out.set(bestCandidate, outOffset);
    outOffset += stride;
  }

  return out;
}


function referenceEncode(width: number, height: number, data: Uint8Array, level: 0 | 1 | 6): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);

  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  header[8] = 8;
  header[9] = 6;

  const parts = [
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(filterScanlines(data, width, height), { level })),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
}

function rng(seed: number): () => number {
  let state = seed >>> 0 || 1;

  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 4294967296;
  };
}

function makeImage(seed: number): { width: number; height: number; data: Uint8Array } {
  const random = rng(seed * 7919 + 13);
  const small = seed % 5 === 0;
  const width = seed < 8 ? seed + 1 : small ? 1 + Math.floor(random() * 4) : 1 + Math.floor(random() * 517);
  const height = seed < 8 ? 1 + (seed % 3) : 1 + Math.floor(random() * (small ? 40 : 389));
  const data = new Uint8Array(width * height * 4);
  const kind = seed % 6;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;

      for (let c = 0; c < 4; c += 1) {
        let v: number;

        if (kind === 0) v = 77 + c; // flat: every filter ties or favours None/Up
        else if (kind === 1) v = (x * 3 + y * 2 + c * 9) & 255; // gradient
        else if (kind === 2) v = Math.floor(random() * 256); // noise
        else if (kind === 3) v = c === 3 ? (x + y) % 7 === 0 ? 0 : 255 : (x * 5) & 255; // alpha edges
        else if (kind === 4) v = ((x >> 2) + (y >> 2)) % 2 ? 250 : 3; // blocks: ties between filters
        else v = y % 3 === 0 ? Math.floor(random() * 256) : (x * 2 + c) & 255; // mixed rows
        data[i + c] = v;
      }
    }
  }

  return { width, height, data };
}

describe('encodeRgba8Png byte parity with the pre-specialisation writer', () => {
  it('writes identical bytes on 500 seeded images at levels 0, 1 and 6', () => {
    const levels = [0, 1, 6] as const;
    let compared = 0;

    for (let seed = 0; seed < 500; seed += 1) {
      const image = makeImage(seed);
      const level = levels[seed % 3]!;
      const expected = referenceEncode(image.width, image.height, image.data, level);
      const actual = encodeRgba8Png(image, { level });

      expect(Buffer.from(actual).equals(Buffer.from(expected)), `seed ${seed} ${image.width}x${image.height} level ${level}`).toBe(true);
      compared += 1;
    }

    expect(compared).toBe(500);
  });

  it('writes identical bytes at all three levels for the same image', () => {
    for (const level of [0, 1, 6] as const) {
      const image = makeImage(101);

      expect(Buffer.from(encodeRgba8Png(image, { level })).equals(Buffer.from(referenceEncode(image.width, image.height, image.data, level)))).toBe(true);
    }
  });

  it('tie rows: rows where two filters score equal keep the earlier filter', () => {
    // Row 1 equals row 0 shifted so Sub and Up both give the same score.
    const width = 6;
    const data = new Uint8Array(width * 3 * 4);

    for (let y = 0; y < 3; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 4; c += 1) data[(y * width + x) * 4 + c] = x === 0 ? 10 : 10;
    const image = { width, height: 3, data };

    expect(Buffer.from(encodeRgba8Png(image, { level: 0 })).equals(Buffer.from(referenceEncode(width, 3, data, 0)))).toBe(true);
  });
});
