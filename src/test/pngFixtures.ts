import { zlibSync } from 'fflate';

/**
 * Test-only PNG authoring for the encodings the production writer never emits:
 * greyscale, palette, sub-byte bit depths, `tRNS` transparency and Adam7
 * interlace. Kept out of `src/lib` on purpose — nothing shipped needs it.
 *
 * Every fixture built here is cross-checked against `pngjs` in
 * `src/lib/image/pngDecoderFormats.test.ts`, so a bug in this builder shows up
 * as a disagreement with an independent reader rather than being mirrored by
 * the decoder under test.
 */

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
] as const;

export interface PngFixture {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace?: 0 | 1;
  palette?: number[];
  transparency?: number[];
  /** Stored sample value at (x, y) for one channel, before any scaling. */
  sample: (x: number, y: number, channel: number) => number;
}

export function pngChunk(type: string, payload: Uint8Array): Uint8Array {
  const result = new Uint8Array(payload.length + 12);
  const view = new DataView(result.buffer);
  view.setUint32(0, payload.length);
  result.set(Array.from(type, (character) => character.charCodeAt(0)), 4);
  result.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of result.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  view.setUint32(result.length - 4, (crc ^ 0xffffffff) >>> 0);
  return result;
}

/** Rewrite one IHDR data byte and restore the chunk's checksum. */
export function patchPngHeader(bytes: Uint8Array, index: number, value: number): Uint8Array {
  const header = bytes.slice(16, 29);
  header[index] = value;
  return Uint8Array.from([...bytes.subarray(0, 8), ...pngChunk('IHDR', header), ...bytes.subarray(33)]);
}

/** The spec's filter set, applied forward — the decoder under test reverses it. */
function filterRow(row: Uint8Array, previous: Uint8Array, unit: number, type: number): Uint8Array {
  const out = new Uint8Array(row.length + 1);
  out[0] = type;

  for (let x = 0; x < row.length; x += 1) {
    const left = x >= unit ? row[x - unit]! : 0;
    const up = previous[x]!;
    const corner = x >= unit ? previous[x - unit]! : 0;
    let predictor = 0;
    if (type === 1) predictor = left;
    else if (type === 2) predictor = up;
    else if (type === 3) predictor = Math.floor((left + up) / 2);
    else if (type === 4) {
      const estimate = left + up - corner;
      const dl = Math.abs(estimate - left);
      const du = Math.abs(estimate - up);
      const dc = Math.abs(estimate - corner);
      predictor = dl <= du && dl <= dc ? left : du <= dc ? up : corner;
    }
    out[x + 1] = (row[x]! - predictor) & 255;
  }

  return out;
}

export function buildPng(fixture: PngFixture): Uint8Array {
  const { width, height, bitDepth, colorType, interlace = 0 } = fixture;
  const channels = CHANNELS[colorType]!;
  const unit = Math.max(1, Math.ceil(channels * bitDepth / 8));
  const passes = interlace === 1 ? ADAM7 : ([[0, 0, 1, 1]] as const);
  const scanlines: number[] = [];

  for (const [xStart, yStart, xStep, yStep] of passes) {
    const passWidth = Math.ceil(Math.max(0, width - xStart) / xStep);
    const passHeight = Math.ceil(Math.max(0, height - yStart) / yStep);
    if (passWidth === 0 || passHeight === 0) continue;
    const rowBytes = Math.ceil(passWidth * channels * bitDepth / 8);
    let previous = new Uint8Array(rowBytes);

    for (let y = 0; y < passHeight; y += 1) {
      const row = new Uint8Array(rowBytes);
      for (let x = 0; x < passWidth; x += 1) {
        for (let channel = 0; channel < channels; channel += 1) {
          const value = fixture.sample(xStart + x * xStep, yStart + y * yStep, channel);
          const index = x * channels + channel;
          if (bitDepth === 8) {
            row[index] = value;
          } else {
            const perByte = 8 / bitDepth;
            const shift = 8 - bitDepth * (index % perByte) - bitDepth;
            row[Math.floor(index / perByte)]! |= (value & ((1 << bitDepth) - 1)) << shift;
          }
        }
      }
      // Rotate through all five filters so no fixture proves only one of them.
      scanlines.push(...filterRow(row, previous, unit, y % 5));
      previous = row;
    }
  }

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = bitDepth;
  header[9] = colorType;
  header[12] = interlace;

  return Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    ...pngChunk('IHDR', header),
    ...(fixture.palette ? pngChunk('PLTE', Uint8Array.from(fixture.palette)) : []),
    ...(fixture.transparency ? pngChunk('tRNS', Uint8Array.from(fixture.transparency)) : []),
    ...pngChunk('IDAT', zlibSync(Uint8Array.from(scanlines))),
    ...pngChunk('IEND', new Uint8Array()),
  ]);
}

/**
 * The straight RGBA a correct reader must produce for a fixture, computed from
 * the fixture's declaration rather than by decoding it.
 */
export function expectedRgba(fixture: PngFixture): Uint8Array {
  const { width, height, bitDepth, colorType } = fixture;
  const scale = 255 / ((1 << bitDepth) - 1);
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * 4;
      if (colorType === 3) {
        const index = fixture.sample(x, y, 0);
        data[target] = fixture.palette![index * 3]!;
        data[target + 1] = fixture.palette![index * 3 + 1]!;
        data[target + 2] = fixture.palette![index * 3 + 2]!;
        data[target + 3] = fixture.transparency?.[index] ?? 255;
      } else if (colorType === 0 || colorType === 4) {
        const grey = fixture.sample(x, y, 0) * scale;
        data[target] = data[target + 1] = data[target + 2] = grey;
        data[target + 3] = colorType === 4 ? fixture.sample(x, y, 1) : 255;
      } else {
        data[target] = fixture.sample(x, y, 0) * scale;
        data[target + 1] = fixture.sample(x, y, 1) * scale;
        data[target + 2] = fixture.sample(x, y, 2) * scale;
        data[target + 3] = colorType === 6 ? fixture.sample(x, y, 3) : 255;
      }
    }
  }

  return data;
}
