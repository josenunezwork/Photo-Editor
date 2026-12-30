import { zlibSync } from 'fflate';

import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

/**
 * An exact 8-bit RGBA PNG writer.
 *
 * ## Why this exists rather than reusing the canvas encoder
 *
 * A canvas encoder writes via `putImageData` and `convertToBlob`. Its backing
 * store is **premultiplied 8-bit**, so straight-alpha RGB is multiplied by
 * alpha on the way in, rounded, and divided back out on the way to the encoder.
 * The error is bounded by roughly `255 / (2a)`: one code value at alpha 128,
 * four at alpha 32, sixteen at alpha 8, and total colour destruction below
 * that — measured in Chromium, `(200, 100, 37, 1)` comes back out of the PNG as
 * `(255, 0, 0, 1)`.
 *
 * That is tolerable for a flattened export, where the viewer sees the composite
 * anyway. It is not tolerable for a project file, whose whole purpose is to
 * hand back the exact layer the editor had: soft brush edges, feathered masks
 * and anti-aliased text edges all live in the low-alpha band where the loss is
 * largest, and a save/open cycle bakes it in.
 *
 * Nothing here touches a canvas, so the bytes written are the bytes handed in.
 *
 * ## Scope
 *
 * Colour type 6 (truecolour with alpha), bit depth 8, no interlacing — exactly
 * the profile both project writers already emit and both readers already
 * accept. It is deliberately not a general PNG library: no palettes, no 16-bit,
 * no ancillary chunks. `finalizeRasterExport` remains the place metadata and
 * pixel density are attached.
 */

const SIGNATURE = /* @__PURE__ */ Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BYTES_PER_PIXEL = 4;
const COLOR_TYPE_RGBA = 6;
const BIT_DEPTH_8 = 8;

const CRC_TABLE = /* @__PURE__ */ (() => {
  const table = new Uint32Array(256);

  for (let index = 0; index < 256; index += 1) {
    let value = index;

    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }

    table[index] = value >>> 0;
  }

  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (let index = 0; index < bytes.length; index += 1) {
    crc = (CRC_TABLE[(crc ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);

  view.setUint32(0, data.length, false);

  for (let index = 0; index < 4; index += 1) {
    out[4 + index] = type.charCodeAt(index);
  }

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

// One specialised scorer per filter. Each writes the filtered row into `dst` and returns
// the signed-magnitude score. Scores only grow, so checking `>= limit` once per pixel
// (instead of per byte) stops at the same decision: a row that finishes below `limit`
// never crossed it, and a row that stops has score >= limit (a tie keeps the earlier
// filter). In-range indices make the `!` reads safe; the first pixel has no left or
// upper-left neighbour (read as 0) and row 0 has no upper neighbour.

/** Sub: raw - left. */
function scoreSub(px: Uint8Array, row: number, stride: number, dst: Uint8Array, limit: number): number {
  let score = 0;

  for (let index = 0; index < 4; index += 1) {
    const byte = px[row + index]!;

    dst[index] = byte;
    score += byte < 128 ? byte : 256 - byte;
  }

  if (score >= limit) {
    return score;
  }

  for (let index = 4; index < stride; index += 4) {
    for (let k = index; k < index + 4; k += 1) {
      const byte = (px[row + k]! - px[row + k - 4]!) & 0xff;

      dst[k] = byte;
      score += byte < 128 ? byte : 256 - byte;
    }

    if (score >= limit) {
      return score;
    }
  }

  return score;
}

/** Up: raw - up (rows below the first only). */
function scoreUp(px: Uint8Array, row: number, previous: number, stride: number, dst: Uint8Array, limit: number): number {
  let score = 0;

  for (let index = 0; index < stride; index += 4) {
    for (let k = index; k < index + 4; k += 1) {
      const byte = (px[row + k]! - px[previous + k]!) & 0xff;

      dst[k] = byte;
      score += byte < 128 ? byte : 256 - byte;
    }

    if (score >= limit) {
      return score;
    }
  }

  return score;
}

/** Average: raw - floor((left + up) / 2); `hasUp` is false on the first row. */
function scoreAverage(
  px: Uint8Array,
  row: number,
  previous: number,
  stride: number,
  hasUp: boolean,
  dst: Uint8Array,
  limit: number,
): number {
  let score = 0;

  for (let index = 0; index < 4; index += 1) {
    const byte = (px[row + index]! - (hasUp ? px[previous + index]! >> 1 : 0)) & 0xff;

    dst[index] = byte;
    score += byte < 128 ? byte : 256 - byte;
  }

  if (score >= limit) {
    return score;
  }

  for (let index = 4; index < stride; index += 4) {
    for (let k = index; k < index + 4; k += 1) {
      const up = hasUp ? px[previous + k]! : 0;
      const byte = (px[row + k]! - ((px[row + k - 4]! + up) >> 1)) & 0xff;

      dst[k] = byte;
      score += byte < 128 ? byte : 256 - byte;
    }

    if (score >= limit) {
      return score;
    }
  }

  return score;
}

/** Paeth (rows below the first only). The first pixel's predictor reduces to Up. */
function scorePaeth(px: Uint8Array, row: number, previous: number, stride: number, dst: Uint8Array, limit: number): number {
  let score = 0;

  for (let index = 0; index < 4; index += 1) {
    const byte = (px[row + index]! - px[previous + index]!) & 0xff;

    dst[index] = byte;
    score += byte < 128 ? byte : 256 - byte;
  }

  if (score >= limit) {
    return score;
  }

  for (let index = 4; index < stride; index += 4) {
    for (let k = index; k < index + 4; k += 1) {
      const byte = (px[row + k]! - paeth(px[row + k - 4]!, px[previous + k]!, px[previous + k - 4]!)) & 0xff;

      dst[k] = byte;
      score += byte < 128 ? byte : 256 - byte;
    }

    if (score >= limit) {
      return score;
    }
  }

  return score;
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

    // None is always the initial winner. Score and retain it directly.
    for (let index = 0; index < stride; index += 1) {
      const byte = pixels[row + index]!;

      bestCandidate[index] = byte;
      bestScore += byte < 128 ? byte : 256 - byte;
    }

    // On the first row, Up is identical to None and Paeth is identical to
    // Sub. Their earlier equivalents win ties, so neither can change output.
    for (let filter = 1; filter <= 4; filter += 1) {
      let score: number;

      if (filter === 1) score = scoreSub(pixels, row, stride, candidate, bestScore);
      else if (y === 0 && (filter === 2 || filter === 4)) continue;
      else if (filter === 2) score = scoreUp(pixels, row, previous, stride, candidate, bestScore);
      else if (filter === 3) score = scoreAverage(pixels, row, previous, stride, y > 0, candidate, bestScore);
      else score = scorePaeth(pixels, row, previous, stride, candidate, bestScore);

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

/** Structurally identical to `PixelBuffer`, declared here so the encoder and the writer do not import each other. */
export interface Rgba8Pixels {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface PngWriterOptions {
  /** fflate deflate level, 0-9. Defaults to 6, matching the project ZIP writer. */
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

/**
 * Encodes straight-alpha RGBA8 pixels to PNG bytes with no colour conversion,
 * no premultiplication, and no canvas anywhere on the path.
 */
export function encodeRgba8Png(pixels: Rgba8Pixels, options: PngWriterOptions = {}): Uint8Array<ArrayBuffer> {
  const expectedLength = checkedRgba8BufferByteLength(pixels.width, pixels.height, 'PNG image');

  if (pixels.data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match PNG image dimensions.');
  }

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);

  headerView.setUint32(0, pixels.width, false);
  headerView.setUint32(4, pixels.height, false);
  header[8] = BIT_DEPTH_8;
  header[9] = COLOR_TYPE_RGBA;
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering
  header[12] = 0; // no interlace

  const ihdr = chunk('IHDR', header);
  const idat = chunk('IDAT', zlibSync(filterScanlines(pixels.data, pixels.width, pixels.height), { level: options.level ?? 6 }));
  const iend = chunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(SIGNATURE.length + ihdr.length + idat.length + iend.length);
  let offset = 0;

  for (const part of [SIGNATURE, ihdr, idat, iend]) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
}

/** Scores sparse pixels per row; only the winning predictor touches the full row. */
function fastFilterScanlines(pixels: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const stride = width * 4;
  const out = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    const prevRow = row - stride;
    let winner = 0;
    let best = Infinity;
    for (let filter = 0; filter <= 4; filter += 1) {
      if (y === 0 && (filter === 2 || filter === 4)) continue;
      let score = 0;
      for (let x = 0; x < width; x += 16) {
        const base = x * 4;
        for (let channel = 0; channel < 4; channel += 1) {
          const index = base + channel;
          const raw = pixels[row + index]!;
          let pred = 0;
          if (filter === 1) pred = index >= 4 ? pixels[row + index - 4]! : 0;
          else if (filter === 2) pred = pixels[prevRow + index]!;
          else if (filter === 3) pred = ((index >= 4 ? pixels[row + index - 4]! : 0) + (y > 0 ? pixels[prevRow + index]! : 0)) >> 1;
          else if (filter === 4) pred = paeth(index >= 4 ? pixels[row + index - 4]! : 0, pixels[prevRow + index]!, index >= 4 ? pixels[prevRow + index - 4]! : 0);
          const byte = (raw - pred) & 255;
          score += byte < 128 ? byte : 256 - byte;
        }
      }
      if (score < best) { best = score; winner = filter; }
    }
    const offset = y * (stride + 1);
    out[offset] = winner;
    const dst = offset + 1;
    if (winner === 0) {
      out.set(pixels.subarray(row, row + stride), dst);
    } else if (winner === 1) {
      out[dst] = pixels[row]!;
      out[dst + 1] = pixels[row + 1]!;
      out[dst + 2] = pixels[row + 2]!;
      out[dst + 3] = pixels[row + 3]!;
      for (let index = 4; index < stride; index += 1) {
        out[dst + index] = (pixels[row + index]! - pixels[row + index - 4]!) & 255;
      }
    } else if (winner === 2) {
      for (let index = 0; index < stride; index += 1) {
        out[dst + index] = (pixels[row + index]! - pixels[prevRow + index]!) & 255;
      }
    } else if (winner === 3) {
      if (y === 0) {
        out[dst] = pixels[row]!;
        out[dst + 1] = pixels[row + 1]!;
        out[dst + 2] = pixels[row + 2]!;
        out[dst + 3] = pixels[row + 3]!;
        for (let index = 4; index < stride; index += 1) {
          out[dst + index] = (pixels[row + index]! - (pixels[row + index - 4]! >> 1)) & 255;
        }
      } else {
        out[dst] = (pixels[row]! - (pixels[prevRow]! >> 1)) & 255;
        out[dst + 1] = (pixels[row + 1]! - (pixels[prevRow + 1]! >> 1)) & 255;
        out[dst + 2] = (pixels[row + 2]! - (pixels[prevRow + 2]! >> 1)) & 255;
        out[dst + 3] = (pixels[row + 3]! - (pixels[prevRow + 3]! >> 1)) & 255;
        for (let index = 4; index < stride; index += 1) {
          out[dst + index] = (pixels[row + index]! - ((pixels[row + index - 4]! + pixels[prevRow + index]!) >> 1)) & 255;
        }
      }
    } else {
      out[dst] = (pixels[row]! - pixels[prevRow]!) & 255;
      out[dst + 1] = (pixels[row + 1]! - pixels[prevRow + 1]!) & 255;
      out[dst + 2] = (pixels[row + 2]! - pixels[prevRow + 2]!) & 255;
      out[dst + 3] = (pixels[row + 3]! - pixels[prevRow + 3]!) & 255;
      for (let index = 4; index < stride; index += 1) {
        out[dst + index] = (pixels[row + index]! - paeth(pixels[row + index - 4]!, pixels[prevRow + index]!, pixels[prevRow + index - 4]!)) & 255;
      }
    }
  }
  return out;
}

/** Synchronous byte buffer variant of {@link encodeRgba8PngFast} for worker pipelines that transfer `ArrayBuffer`s. */
export function encodeRgba8PngFastBytes(pixels: Rgba8Pixels): Uint8Array<ArrayBuffer> {
  if (pixels.data.byteLength !== checkedRgba8BufferByteLength(pixels.width, pixels.height, 'PNG image')) {
    throw new Error('Pixel buffer size does not match PNG image dimensions.');
  }
  const filtered = fastFilterScanlines(pixels.data, pixels.width, pixels.height);
  const compressed = zlibSync(filtered, { level: 1 });
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, pixels.width); view.setUint32(4, pixels.height);
  header[8] = BIT_DEPTH_8; header[9] = COLOR_TYPE_RGBA;
  const ihdr = chunk('IHDR', header);
  const idat = chunk('IDAT', compressed);
  const iend = chunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(SIGNATURE.length + ihdr.length + idat.length + iend.length);
  let offset = 0;
  for (const part of [SIGNATURE, ihdr, idat, iend]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Fast deflate trades a little compression for export latency without changing a pixel. */
export async function encodeRgba8PngFast(pixels: Rgba8Pixels): Promise<Blob> {
  return new Blob([encodeRgba8PngFastBytes(pixels)], { type: 'image/png' });
}
