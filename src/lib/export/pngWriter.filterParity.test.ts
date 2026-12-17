import { unzlibSync, zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from './pngWriter';

type Level = 0 | 1 | 6 | 9;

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


function referenceEncode(width: number, height: number, data: Uint8Array, level: Level): Uint8Array {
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

interface Image {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Filter type byte of every scanline in an encoded PNG (single IDAT, as both writers emit). */
function chosenFilters(png: Uint8Array, width: number, height: number): number[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;

  while (offset < png.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));

    if (type === 'IDAT') {
      const raw = unzlibSync(png.subarray(offset + 8, offset + 8 + length));
      const stride = width * 4 + 1;

      return Array.from({ length: height }, (_, y) => raw[y * stride]!);
    }
    offset += length + 12;
  }

  throw new Error('no IDAT');
}

const KINDS = ['flat', 'gradient', 'noise', 'alphaEdges', 'blocks', 'mixedRows', 'rgbOpaque', 'grey', 'alphaHoles'] as const;

function makeImage(seed: number): Image {
  const random = rng(seed * 7919 + 13);
  const small = seed % 5 === 0;
  // Seeds 0-7 are tiny; seeds 10-19 are 1xN and seeds 20-29 Nx1.
  let width = seed < 8 ? seed + 1 : small ? 1 + Math.floor(random() * 4) : 1 + Math.floor(random() * 517);
  let height = seed < 8 ? 1 + (seed % 3) : 1 + Math.floor(random() * (small ? 40 : 389));

  if (seed >= 10 && seed < 20) width = 1;
  if (seed >= 20 && seed < 30) height = 1;

  const data = new Uint8Array(width * height * 4);
  const kind = KINDS[seed % KINDS.length]!;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const grey = Math.floor(random() * 256);
      const hole = random() < 0.2;

      for (let c = 0; c < 4; c += 1) {
        let v: number;

        if (kind === 'flat') v = 77 + c; // every filter ties or favours None/Up
        else if (kind === 'gradient') v = (x * 3 + y * 2 + c * 9) & 255;
        else if (kind === 'noise') v = Math.floor(random() * 256);
        else if (kind === 'alphaEdges') v = c === 3 ? (x + y) % 7 === 0 ? 0 : 255 : (x * 5) & 255;
        else if (kind === 'blocks') v = ((x >> 2) + (y >> 2)) % 2 ? 250 : 3; // ties between filters
        else if (kind === 'mixedRows') v = y % 3 === 0 ? Math.floor(random() * 256) : (x * 2 + c) & 255;
        else if (kind === 'rgbOpaque') v = c === 3 ? 255 : (x * (c + 1) + y * 7 + Math.floor(random() * 9)) & 255;
        else if (kind === 'grey') v = c === 3 ? 255 : (grey >> 2) + ((x + y) & 127);
        // Straight alpha: holes keep arbitrary colour under alpha 0.
        else v = c === 3 ? hole ? 0 : 128 + Math.floor(random() * 128) : Math.floor(random() * 256);
        data[i + c] = v;
      }
    }
  }

  return { width, height, data };
}

/**
 * Images on which one filter's residual is zero (or nearly) on the rows below the first, so the
 * adaptive heuristic is driven to that filter: the writer has no forced-filter mode, so
 * this is how each specialised scorer is made to produce the written row.
 */
function makeWinnerImage(filter: 0 | 1 | 2 | 3 | 4, width: number, height: number, seed: number): Image {
  const random = rng(seed);
  const data = new Uint8Array(width * height * 4);
  const at = (x: number, y: number, c: number) => (x < 0 || y < 0 ? 0 : data[(y * width + x) * 4 + c]!);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 4; c += 1) {
        const r = Math.floor(random() * 256);
        let v: number;

        if (y === 0 || filter === 1 && x > 0) {
          // Sub: a fresh row start, then each byte repeats its left neighbour plus a per-row ramp.
          v = filter === 1 && x > 0 ? (at(x - 1, y, c) + (y * 3 + c)) & 255 : filter === 0 ? r < 26 ? 9 : 0 : r;
        } else if (filter === 0) v = r < 26 ? 9 : 0; // sparse spikes: any predictor doubles them
        else if (filter === 1) v = r;
        else if (filter === 2) v = at(x, y - 1, c);
        else if (filter === 3) v = (at(x - 1, y, c) + at(x, y - 1, c)) >> 1;
        // Paeth: left half repeats the row above, right half repeats its left neighbour.
        // Paeth predicts both exactly; Up misses the right half and Sub the left.
        else v = x < width >> 1 ? at(x, y - 1, c) : x === width >> 1 ? r : at(x - 1, y, c);
        data[(y * width + x) * 4 + c] = v;
      }
    }
  }

  return { width, height, data };
}

function expectSameBytes(image: Image, level: Level, label: string): Uint8Array {
  const expected = referenceEncode(image.width, image.height, image.data, level);
  const actual = encodeRgba8Png(image, { level });

  expect(Buffer.from(actual).equals(Buffer.from(expected)), `${label} ${image.width}x${image.height} level ${level}`).toBe(true);

  return actual;
}

const LEVELS = [0, 1, 6, 9] as const;

describe('encodeRgba8Png byte parity with the pre-specialisation writer', () => {
  it('writes identical bytes on 500 seeded images at levels 0, 1, 6 and 9, and every filter wins some rows', () => {
    const chosen = [0, 0, 0, 0, 0];
    const kinds = new Set<string>();
    let compared = 0;

    for (let seed = 0; seed < 500; seed += 1) {
      const image = makeImage(seed);
      const actual = expectSameBytes(image, LEVELS[seed % 4]!, `seed ${seed}`);

      for (const filter of chosenFilters(actual, image.width, image.height)) chosen[filter]! += 1;
      kinds.add(KINDS[seed % KINDS.length]!);
      compared += 1;
    }

    expect(compared).toBe(500);
    expect(kinds.size).toBe(KINDS.length);
    // Rule 12: each specialised scorer wrote rows that ended up in the file.
    expect(chosen.map(count => count > 0), `rows per filter ${chosen.join(',')}`).toEqual([true, true, true, true, true]);
  });

  it('drives each filter to win in turn, including 1xN and Nx1 shapes, at every level', () => {
    const shapes = [[37, 23], [1, 31], [29, 1], [2, 2], [256, 9]] as const;
    const won = [0, 0, 0, 0, 0];

    for (const filter of [0, 1, 2, 3, 4] as const) {
      for (const [width, height] of shapes) {
        for (const level of LEVELS) {
          const image = makeWinnerImage(filter, width, height, filter * 131 + width * 7 + height);
          const rows = chosenFilters(expectSameBytes(image, level, `winner ${filter}`), width, height);

          won[filter]! += rows.filter((chosenFilter, y) => y > 0 && chosenFilter === filter).length;
        }
      }
    }

    // Every filter is the written choice on rows of its own image.
    expect(won.map(count => count > 0), `rows won per filter ${won.join(',')}`).toEqual([true, true, true, true, true]);
  });

  it('tie rows: rows where two filters score equal keep the earlier filter', () => {
    const width = 6;
    const data = new Uint8Array(width * 3 * 4).fill(10);
    const image = { width, height: 3, data };

    for (const level of LEVELS) expectSameBytes(image, level, 'tie');
  });
});
