import { describe, expect, it } from 'vitest';

import { DIGITAL_SOURCE_TYPE, exportMetadataXmp } from '@/lib/export/metadata';

import { flattenRgbaOverWhite } from './frameRenderer';
import { writeGifStream } from './gifWriter';
import { MP4_XMP_UUID, writeMp4File } from './mp4Writer';

interface ParsedMp4Box {
  readonly type: string;
  readonly offset: number;
  readonly size: number;
  readonly payloadOffset: number;
  readonly payloadEnd: number;
}

function parseBoxes(bytes: Uint8Array, start = 0, end = bytes.byteLength): ParsedMp4Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: ParsedMp4Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = view.getUint32(offset, false);
    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    expect(size).toBeGreaterThanOrEqual(8);
    expect(offset + size).toBeLessThanOrEqual(end);
    out.push({ type, offset, size, payloadOffset: offset + 8, payloadEnd: offset + size });
    offset += size;
  }
  expect(offset).toBe(end);
  return out;
}

/** Minimal spec-compliant GIF89a LZW decoder to round-trip test our GIF writer. */
function decodeGif(bytes: Uint8Array): {
  readonly width: number;
  readonly height: number;
  readonly loopCount: number | null;
  readonly palette: Uint8Array;
  readonly frames: Array<{ readonly delayCs: number; readonly rgba: Uint8Array }>;
} {
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  expect(header).toBe('GIF89a');
  const width = bytes[6]! | (bytes[7]! << 8);
  const height = bytes[8]! | (bytes[9]! << 8);
  const packed = bytes[10]!;
  expect(packed & 0x80).toBe(0x80);
  const gctCount = 1 << ((packed & 0x07) + 1);
  let pos = 13;
  const palette = bytes.slice(pos, pos + gctCount * 3);
  pos += gctCount * 3;

  const canvas = new Uint8Array(width * height * 4);
  const frames: Array<{ readonly delayCs: number; readonly rgba: Uint8Array }> = [];
  let loopCount: number | null = null;
  let delayCs = 0;
  let hasTrans = false;
  let transIndex = -1;

  const readSubBlocks = (): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (pos < bytes.length) {
      const len = bytes[pos++]!;
      if (len === 0) break;
      chunks.push(bytes.subarray(pos, pos + len));
      pos += len;
      total += len;
    }
    const merged = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      merged.set(c, at);
      at += c.length;
    }
    return merged;
  };

  const lzwDecode = (minCodeSize: number, data: Uint8Array, expectedLen: number): Uint8Array => {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let bitPos = 0;
    const readCode = (): number => {
      let val = 0;
      for (let b = 0; b < codeSize; b += 1) {
        const byteIdx = bitPos >> 3;
        const bitIdx = bitPos & 7;
        if (byteIdx < data.length && (data[byteIdx]! & (1 << bitIdx))) {
          val |= 1 << b;
        }
        bitPos += 1;
      }
      return val;
    };

    let dict: number[][] = [];
    const reset = () => {
      dict = [];
      for (let i = 0; i < clearCode; i += 1) dict.push([i]);
      dict.push([]); // clear
      dict.push([]); // eoi
      codeSize = minCodeSize + 1;
    };
    reset();

    const output = new Uint8Array(expectedLen);
    let outPos = 0;
    let prev: number[] | null = null;

    while (outPos < expectedLen) {
      const code = readCode();
      if (code === clearCode) {
        reset();
        prev = null;
        continue;
      }
      if (code === eoiCode) break;

      let entry: number[];
      if (code < dict.length) {
        entry = dict[code]!;
      } else if (code === dict.length && prev) {
        entry = [...prev, prev[0]!];
      } else {
        throw new Error(`Invalid GIF LZW code ${code.toString()} at dict size ${dict.length.toString()}`);
      }

      for (const byte of entry) {
        if (outPos < expectedLen) output[outPos++] = byte;
      }
      if (prev && dict.length < 4096) {
        dict.push([...prev, entry[0]!]);
        if (dict.length === (1 << codeSize) && codeSize < 12) {
          codeSize += 1;
        }
      }
      prev = entry;
    }
    expect(outPos).toBe(expectedLen);
    return output;
  };

  while (pos < bytes.length) {
    const sentinel = bytes[pos++]!;
    if (sentinel === 0x3b) break;
    if (sentinel === 0x21) {
      const label = bytes[pos++]!;
      if (label === 0xf9) {
        const blockSize = bytes[pos++]!;
        expect(blockSize).toBe(4);
        const gcePacked = bytes[pos++]!;
        hasTrans = (gcePacked & 1) === 1;
        delayCs = bytes[pos]! | (bytes[pos + 1]! << 8);
        pos += 2;
        transIndex = bytes[pos++]!;
        expect(bytes[pos++]!).toBe(0);
      } else if (label === 0xff) {
        const appLen = bytes[pos++]!;
        const appId = String.fromCharCode(...bytes.subarray(pos, pos + appLen));
        pos += appLen;
        const appData = readSubBlocks();
        if (appId === 'NETSCAPE2.0' && appData.length >= 3 && appData[0] === 1) {
          loopCount = appData[1]! | (appData[2]! << 8);
        }
      } else {
        readSubBlocks();
      }
    } else if (sentinel === 0x2c) {
      const left = bytes[pos]! | (bytes[pos + 1]! << 8);
      const top = bytes[pos + 2]! | (bytes[pos + 3]! << 8);
      const fw = bytes[pos + 4]! | (bytes[pos + 5]! << 8);
      const fh = bytes[pos + 6]! | (bytes[pos + 7]! << 8);
      pos += 9; // + packed
      const minCodeSize = bytes[pos++]!;
      const lzwData = readSubBlocks();
      const indices = lzwDecode(minCodeSize, lzwData, fw * fh);
      for (let y = 0; y < fh; y += 1) {
        for (let x = 0; x < fw; x += 1) {
          const idx = indices[y * fw + x]!;
          if (hasTrans && idx === transIndex) continue;
          const dst = ((top + y) * width + (left + x)) * 4;
          canvas[dst] = palette[idx * 3]!;
          canvas[dst + 1] = palette[idx * 3 + 1]!;
          canvas[dst + 2] = palette[idx * 3 + 2]!;
          canvas[dst + 3] = 255;
        }
      }
      frames.push({ delayCs, rgba: canvas.slice() });
      hasTrans = false;
    } else {
      throw new Error(`Unexpected GIF block 0x${sentinel.toString(16)}`);
    }
  }
  return { width, height, loopCount, palette, frames };
}

describe('mp4Writer', () => {
  const fakeAvcC = new Uint8Array([1, 0x64, 0x00, 0x1f, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x1f, 0x01, 0x00, 0x02, 0x68, 0xeb]);

  it('writes a valid fast-start MP4 with exact duration, color space, sample offsets, and AI XMP box', () => {
    const xmp = exportMetadataXmp({ aiMade: 'part' });
    const samples = Array.from({ length: 90 }, (_, i) => ({
      data: new Uint8Array([0, 0, 0, 4, i === 0 ? 0x65 : 0x41, i & 0xff, 0xaa, 0xbb]),
      durationTicks: 3000,
      isKey: i === 0 || i === 60,
    }));

    const mp4 = writeMp4File({
      width: 640,
      height: 480,
      timescale: 90_000,
      samples,
      avcC: fakeAvcC,
      colorSpace: { primaries: 1, transfer: 1, matrix: 1, fullRange: false },
      xmpPacket: xmp,
    });

    const top = parseBoxes(mp4);
    expect(top.map((b) => b.type)).toEqual(['ftyp', 'moov', 'uuid', 'mdat']);

    // Verify top-level Adobe XMP uuid box carries IPTC DigitalSourceType.
    const uuidBox = top[2]!;
    expect(mp4.subarray(uuidBox.payloadOffset, uuidBox.payloadOffset + 16)).toEqual(MP4_XMP_UUID);
    const decodedXmp = new TextDecoder().decode(mp4.subarray(uuidBox.payloadOffset + 16, uuidBox.payloadEnd));
    expect(decodedXmp).toContain(DIGITAL_SOURCE_TYPE.part);

    // Verify mvhd duration equals 90 * 3000 = 270000 ticks (3.0 s exact at 90 kHz).
    const moovChildren = parseBoxes(mp4, top[1]!.payloadOffset, top[1]!.payloadEnd);
    const mvhd = moovChildren.find((b) => b.type === 'mvhd')!;
    const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
    expect(view.getUint32(mvhd.payloadOffset + 12, false)).toBe(90_000);
    expect(view.getUint32(mvhd.payloadOffset + 16, false)).toBe(270_000);

    // Verify stco points directly to mdat's first payload byte.
    const trak = moovChildren.find((b) => b.type === 'trak')!;
    const mdia = parseBoxes(mp4, trak.payloadOffset, trak.payloadEnd).find((b) => b.type === 'mdia')!;
    const minf = parseBoxes(mp4, mdia.payloadOffset, mdia.payloadEnd).find((b) => b.type === 'minf')!;
    const stbl = parseBoxes(mp4, minf.payloadOffset, minf.payloadEnd).find((b) => b.type === 'stbl')!;
    const stblChildren = parseBoxes(mp4, stbl.payloadOffset, stbl.payloadEnd);
    const stco = stblChildren.find((b) => b.type === 'stco')!;
    expect(view.getUint32(stco.payloadOffset + 8, false)).toBe(top[3]!.payloadOffset);

    // Verify no spurious ctts or edts box is emitted for monotonic frames.
    expect(stblChildren.find((b) => b.type === 'ctts')).toBeUndefined();
    expect(parseBoxes(mp4, trak.payloadOffset, trak.payloadEnd).find((b) => b.type === 'edts')).toBeUndefined();

    // Omitting xmpPacket writes no uuid box at all.
    const unmarked = writeMp4File({
      width: 640,
      height: 480,
      timescale: 90_000,
      samples,
      avcC: fakeAvcC,
      colorSpace: { primaries: 1, transfer: 1, matrix: 1, fullRange: false },
    });
    expect(parseBoxes(unmarked).map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
  });

  it('normalizes negative B-frame CTS offsets into ctts v0 with an edts edit list', () => {
    const samples = [
      { data: new Uint8Array([0, 0, 0, 2, 0x65, 1]), durationTicks: 3000, ctsOffsetTicks: 0, isKey: true },
      { data: new Uint8Array([0, 0, 0, 2, 0x41, 2]), durationTicks: 3000, ctsOffsetTicks: 3000, isKey: false },
      { data: new Uint8Array([0, 0, 0, 2, 0x41, 3]), durationTicks: 3000, ctsOffsetTicks: -3000, isKey: false },
    ];
    const mp4 = writeMp4File({
      width: 320,
      height: 240,
      timescale: 90_000,
      samples,
      avcC: fakeAvcC,
      colorSpace: { primaries: 1, transfer: 1, matrix: 1, fullRange: false },
    });
    const top = parseBoxes(mp4);
    const moov = top.find((b) => b.type === 'moov')!;
    const trak = parseBoxes(mp4, moov.payloadOffset, moov.payloadEnd).find((b) => b.type === 'trak')!;
    const trakChildren = parseBoxes(mp4, trak.payloadOffset, trak.payloadEnd);
    const edts = trakChildren.find((b) => b.type === 'edts');
    expect(edts).toBeDefined();
    const elst = parseBoxes(mp4, edts!.payloadOffset, edts!.payloadEnd).find((b) => b.type === 'elst')!;
    const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
    // elst entry: segment_duration = 9000, media_time = 3000
    expect(view.getUint32(elst.payloadOffset + 8, false)).toBe(9000);
    expect(view.getInt32(elst.payloadOffset + 12, false)).toBe(3000);

    const mdia = trakChildren.find((b) => b.type === 'mdia')!;
    const minf = parseBoxes(mp4, mdia.payloadOffset, mdia.payloadEnd).find((b) => b.type === 'minf')!;
    const stbl = parseBoxes(mp4, minf.payloadOffset, minf.payloadEnd).find((b) => b.type === 'stbl')!;
    const ctts = parseBoxes(mp4, stbl.payloadOffset, stbl.payloadEnd).find((b) => b.type === 'ctts')!;
    expect(mp4[ctts.payloadOffset]).toBe(0); // version 0 (unsigned non-negative offsets)
    expect(view.getUint32(ctts.payloadOffset + 12, false)).toBe(3000);
    expect(view.getUint32(ctts.payloadOffset + 20, false)).toBe(6000);
    expect(view.getUint32(ctts.payloadOffset + 28, false)).toBe(0);
  });
});

describe('frameRenderer linear-light flattening', () => {
  it('composites semi-transparent pixels over white in linear light rather than sRGB gamma', () => {
    // Black at 50% alpha over white: linear result = 0.5 -> sRGB ~188 (sRGB gamma would give 128).
    const flat = flattenRgbaOverWhite({ width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 128]) });
    expect(flat.data[0]!).toBeGreaterThanOrEqual(185);
    expect(flat.data[0]!).toBeLessThanOrEqual(190);
    expect(flat.data[3]).toBe(255);
  });
});

describe('gifWriter', () => {
  it('round-trips multi-frame gradients with infinite loop, exact timing, and cross-frame global palette', () => {
    const width = 96;
    const height = 64;
    // Frame 0: smooth blue sky gradient; Frame 1: warm coral accent enters; Frame 2: returns smoothly.
    const makeFrame = (warmReveal: number): Uint8ClampedArray => {
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        const t = y / (height - 1);
        const skyR = Math.round(90 + t * 85);
        const skyG = Math.round(145 + t * 65);
        const skyB = Math.round(215 + t * 30);
        for (let x = 0; x < width; x += 1) {
          const p = (y * width + x) * 4;
          const isAccent = warmReveal > 0 && x >= 32 && x < 64 && y >= 20 && y < 44;
          rgba[p] = isAccent ? Math.round(skyR * (1 - warmReveal) + 235 * warmReveal) : skyR;
          rgba[p + 1] = isAccent ? Math.round(skyG * (1 - warmReveal) + 95 * warmReveal) : skyG;
          rgba[p + 2] = isAccent ? Math.round(skyB * (1 - warmReveal) + 80 * warmReveal) : skyB;
          rgba[p + 3] = 255;
        }
      }
      return rgba;
    };

    // One buffer for all frames, as the app does it.
    const reveals = [0, 0.5, 1, 0];
    const shared = new Uint8ClampedArray(width * height * 4);
    const decoded = decodeGif(writeGifStream({
      width,
      height,
      frameCount: reveals.length,
      renderFrame: (index) => {
        shared.set(makeFrame(reveals[index]!));
        return shared;
      },
      delayCs: 5,
    }));

    expect(decoded.width).toBe(width);
    expect(decoded.height).toBe(height);
    expect(decoded.loopCount).toBe(0);
    expect(decoded.frames).toHaveLength(4);
    expect(decoded.frames.reduce((sum, f) => sum + f.delayCs, 0)).toBe(20);

    // Verify frame 2 accurately reproduces the coral accent that was NOT present in frame 0
    // (proving global palette is chosen across ALL frames) and sky mean error stays tiny.
    const f2 = decoded.frames[2]!.rgba;
    const center = (32 * width + 48) * 4;
    expect(Math.abs(f2[center]! - 235)).toBeLessThanOrEqual(8);
    expect(Math.abs(f2[center + 1]! - 95)).toBeLessThanOrEqual(8);
    expect(Math.abs(f2[center + 2]! - 80)).toBeLessThanOrEqual(8);

    // Verify smooth sky region reproduces average gradient tone within 2.5/255 across rows.
    const f0 = decoded.frames[0]!.rgba;
    let totalAbsErr = 0;
    let count = 0;
    for (let y = 0; y < height; y += 1) {
      let rowR = 0;
      let rowG = 0;
      let rowB = 0;
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        rowR += f0[p]!;
        rowG += f0[p + 1]!;
        rowB += f0[p + 2]!;
      }
      const t = y / (height - 1);
      totalAbsErr += Math.abs(rowR / width - (90 + t * 85));
      totalAbsErr += Math.abs(rowG / width - (145 + t * 65));
      totalAbsErr += Math.abs(rowB / width - (215 + t * 30));
      count += 3;
    }
    expect(totalAbsErr / count).toBeLessThan(2.5);
  });

  it('keeps static regions bit-identical across frames, honors variable delays, and emits mid-stream byte estimates', () => {
    const width = 96;
    const height = 64;
    const base = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        base[p] = 110 + ((x * 90) >> 7);
        base[p + 1] = 140 + ((y * 70) >> 6);
        base[p + 2] = 185 + ((y * 45) >> 6);
        base[p + 3] = 255;
      }
    }

    const delays = [12, 8, 8, 8, 8, 8, 8, 16, 12, 12];
    const estimates: number[] = [];
    const buf = new Uint8ClampedArray(base.length);
    const bytes = writeGifStream({
      width,
      height,
      frameCount: delays.length,
      delayCs: 10,
      frameDelaysCs: delays,
      onEstimateBytes: (est) => estimates.push(est),
      renderFrame: (index) => {
        buf.set(base);
        // Change only a small moving box in the right half; the left half never changes.
        const boxX = 56 + (index % 4) * 4;
        for (let y = 16; y < 44; y += 1) {
          for (let x = boxX; x < boxX + 16; x += 1) {
            const p = (y * width + x) * 4;
            buf[p] = 225;
            buf[p + 1] = 90;
            buf[p + 2] = 75;
          }
        }
        return buf;
      },
    });

    const decoded = decodeGif(bytes);
    expect(decoded.frames).toHaveLength(delays.length);
    expect(decoded.frames.map((f) => f.delayCs)).toEqual(delays);
    expect(estimates.length).toBeGreaterThanOrEqual(1);
    expect(estimates[0]!).toBeGreaterThan(0);

    // Every pixel in the untouched left half must stay 100% identical across all frames (zero flicker).
    const first = decoded.frames[0]!.rgba;
    for (let f = 1; f < decoded.frames.length; f += 1) {
      const curr = decoded.frames[f]!.rgba;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < 48; x += 1) {
          const p = (y * width + x) * 4;
          expect(curr[p]).toBe(first[p]);
          expect(curr[p + 1]).toBe(first[p + 1]);
          expect(curr[p + 2]).toBe(first[p + 2]);
        }
      }
    }
  });

  it('preserves subtle Before-to-After tonal edits across textured regions without stale-pixel locking', () => {
    const width = 96;
    const height = 64;
    const before = new Uint8ClampedArray(width * height * 4);
    const mid = new Uint8ClampedArray(width * height * 4);
    const after = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        // Portrait-like tonal manifold with high-frequency texture so high-contrast LZW paths run.
        const texture = ((x * 17 + y * 31) % 29) - 14;
        const base = 75 + ((x + y) >> 1) + texture;
        const r = Math.max(20, Math.min(230, base + 22));
        const g = Math.max(20, Math.min(230, base + 6));
        const b = Math.max(20, Math.min(230, base - 8));
        before[p] = r;
        before[p + 1] = g;
        before[p + 2] = b;
        before[p + 3] = 255;
        mid[p] = r + 5;
        mid[p + 1] = g + 2;
        mid[p + 2] = b - 2;
        mid[p + 3] = 255;
        after[p] = r + 10;
        after[p + 1] = g + 5;
        after[p + 2] = b - 5;
        after[p + 3] = 255;
      }
    }

    const frames = [before, mid, after, after];
    const decoded = decodeGif(writeGifStream({
      width,
      height,
      frameCount: frames.length,
      delayCs: 10,
      renderFrame: (index) => frames[index]!,
    }));

    const f0 = decoded.frames[0]!.rgba;
    const fHold = decoded.frames[3]!.rgba;
    let unchanged = 0;
    let sumDR = 0;
    let sumDG = 0;
    let sumDB = 0;
    const n = width * height;
    for (let p = 0; p < n; p += 1) {
      const at = p * 4;
      if (fHold[at] === f0[at] && fHold[at + 1] === f0[at + 1] && fHold[at + 2] === f0[at + 2]) unchanged += 1;
      sumDR += fHold[at]! - f0[at]!;
      sumDG += fHold[at + 1]! - f0[at + 1]!;
      sumDB += fHold[at + 2]! - f0[at + 2]!;
    }
    expect(unchanged / n).toBeLessThan(0.12);
    expect(sumDR / n).toBeGreaterThan(8.5);
    expect(sumDG / n).toBeGreaterThan(4.0);
    expect(sumDB / n).toBeLessThan(-4.0);
  });

  it('prevents isolated wrong-hue specks on smooth skin and dark hair beside contrasting hues', () => {
    const width = 96;
    const height = 64;
    // Simulates a portrait frame with dark hair next to light pinkish skin, plus a warm golden
    // backdrop at matching luminance so RGB-only distance would plant yellow specks on skin and
    // red specks in dark hair.
    const renderPortrait = (shiftX: number): Uint8ClampedArray => {
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const p = (y * width + x) * 4;
          const sx = x + shiftX;
          if (sx < 28) {
            // Warm golden-yellow backdrop matching skin luminance
            rgba[p] = 228 + (y & 3);
            rgba[p + 1] = 192 + (y & 3);
            rgba[p + 2] = 128 + ((x + y) & 3);
          } else if (sx < 54) {
            // Dark brown-black hair with slight reddish strands
            const warmStrand = ((x * 7 + y * 5) % 19) === 0;
            rgba[p] = warmStrand ? 68 : 26 + ((x + y) & 3);
            rgba[p + 1] = warmStrand ? 30 : 21 + (y & 3);
            rgba[p + 2] = warmStrand ? 20 : 18 + (x & 3);
          } else {
            // Smooth light pinkish forehead skin
            rgba[p] = 226 + Math.round(((x - 54) / 42) * 8);
            rgba[p + 1] = 188 + Math.round(((x - 54) / 42) * 7);
            rgba[p + 2] = 178 + Math.round(((x - 54) / 42) * 7);
          }
          rgba[p + 3] = 255;
        }
      }
      return rgba;
    };

    const frames = [0, 1, 2, 3].map(renderPortrait);
    const decoded = decodeGif(writeGifStream({
      width,
      height,
      frameCount: frames.length,
      delayCs: 10,
      renderFrame: (index) => frames[index]!,
    }));

    const chroma = (r: number, g: number, b: number): [number, number] => [
      -0.168736 * r - 0.331264 * g + 0.5 * b,
      0.5 * r - 0.418688 * g - 0.081312 * b,
    ];

    let wrongHueSpecks = 0;
    for (let f = 0; f < frames.length; f += 1) {
      const src = frames[f]!;
      const dec = decoded.frames[f]!.rgba;
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          let minR = 255; let maxR = 0; let minG = 255; let maxG = 0; let minB = 255; let maxB = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              const q = ((y + dy) * width + (x + dx)) * 4;
              const r = src[q]!; const g = src[q + 1]!; const b = src[q + 2]!;
              if (r < minR) minR = r; if (r > maxR) maxR = r;
              if (g < minG) minG = g; if (g > maxG) maxG = g;
              if (b < minB) minB = b; if (b > maxB) maxB = b;
            }
          }
          if (maxR - minR > 16 || maxG - minG > 16 || maxB - minB > 16) continue;
          const p = (y * width + x) * 4;
          const [scb, scr] = chroma(src[p]!, src[p + 1]!, src[p + 2]!);
          const [dcb, dcr] = chroma(dec[p]!, dec[p + 1]!, dec[p + 2]!);
          if (Math.hypot(dcb - scb, dcr - scr) > 14) wrongHueSpecks += 1;
        }
      }
    }
    expect(wrongHueSpecks).toBe(0);
  });
});
