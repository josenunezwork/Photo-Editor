/**
 * On-device QR Code encoder implementing ISO/IEC 18004 for Versions 1 to 20
 * across all four error correction levels (L, M, Q, H). Pure TypeScript, no
 * external library.
 */
/** How many spare dots a code carries, from few (L) to many (H). */
export type QrEcLevel = 'L' | 'M' | 'Q' | 'H';

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 20;

export const QR_EC_LEVELS: readonly QrEcLevel[] = ['L', 'M', 'Q', 'H'];

/** Format info 2-bit EC indicators (ISO/IEC 18004 Table 12). */
export const QR_EC_FORMAT_BITS: Readonly<Record<QrEcLevel, number>> = {
  L: 1,
  M: 0,
  Q: 3,
  H: 2,
};

/**
 * ISO/IEC 18004 Table 9 for versions 1..20, indexed by version (1..20).
 * Each level stores [eccCodewordsPerBlock, totalBlocks].
 */
const EC_SPEC: Readonly<Record<QrEcLevel, readonly (readonly [number, number])[]>> = {
  L: [
    [0, 0],
    [7, 1], [10, 1], [15, 1], [20, 1], [26, 1],
    [18, 2], [20, 2], [24, 2], [30, 2], [18, 4],
    [20, 4], [24, 4], [26, 4], [30, 4], [22, 6],
    [24, 6], [28, 6], [30, 6], [28, 7], [28, 8],
  ],
  M: [
    [0, 0],
    [10, 1], [16, 1], [26, 1], [18, 2], [24, 2],
    [16, 4], [18, 4], [22, 4], [22, 5], [26, 5],
    [30, 5], [22, 8], [22, 9], [24, 9], [24, 10],
    [28, 10], [28, 11], [26, 13], [26, 14], [26, 16],
  ],
  Q: [
    [0, 0],
    [13, 1], [22, 1], [18, 2], [26, 2], [18, 4],
    [24, 4], [18, 6], [22, 6], [20, 8], [24, 8],
    [28, 8], [26, 10], [24, 12], [20, 16], [30, 12],
    [24, 17], [28, 16], [28, 18], [26, 21], [30, 20],
  ],
  H: [
    [0, 0],
    [17, 1], [28, 1], [22, 2], [16, 4], [22, 4],
    [28, 4], [26, 5], [26, 6], [24, 8], [28, 8],
    [24, 11], [28, 11], [22, 16], [24, 16], [24, 18],
    [30, 16], [28, 19], [28, 21], [26, 25], [28, 25],
  ],
};

export const QR_ALNUM_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
export const GF_EXP = new Uint8Array(512);
export const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  GF_EXP[510] = GF_EXP[0]!;
  GF_EXP[511] = GF_EXP[1]!;
}

export function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

export function gfInv(a: number): number {
  return GF_EXP[255 - GF_LOG[a]!]!;
}

/** Alignment pattern center coordinates for versions 1..20 (ISO/IEC 18004 Annex E). */
export function qrAlignmentCenters(version: number): number[] {
  if (version <= 1) return [];
  const size = 17 + 4 * version;
  const count = Math.floor(version / 7) + 2;
  const step = ((Math.ceil((size - 13) / (count - 1)) + 1) & ~1);
  const coords = [6];
  for (let pos = size - 7; coords.length < count; pos -= step) {
    coords.splice(1, 0, pos);
  }
  return coords;
}

/** Total raw codewords (data + EC) that fit in a QR symbol of `version`. */
export function qrTotalCodewords(version: number): number {
  const size = 17 + 4 * version;
  const alignCount = version <= 1 ? 0 : Math.floor(version / 7) + 2;
  let bits = size * size - 192 - 2 * (size - 16) - 31;
  if (alignCount > 0) {
    bits -= (alignCount * alignCount - 3) * 25;
    if (alignCount > 2) bits += (alignCount - 2) * 10;
  }
  if (version >= 7) bits -= 36;
  return bits >> 3;
}

export interface QrVersionBlockInfo {
  readonly version: number;
  readonly size: number;
  readonly ecLevel: QrEcLevel;
  readonly totalCodewords: number;
  readonly eccPerBlock: number;
  readonly numBlocks: number;
  readonly dataCodewords: number;
  readonly shortBlocks: number;
  readonly shortDataLen: number;
}

export function qrBlockInfo(version: number, ecLevel: QrEcLevel): QrVersionBlockInfo {
  const totalCodewords = qrTotalCodewords(version);
  const [eccPerBlock, numBlocks] = EC_SPEC[ecLevel][version]!;
  const shortBlocks = numBlocks - (totalCodewords % numBlocks);
  const shortTotal = Math.floor(totalCodewords / numBlocks);
  return {
    version,
    size: 17 + 4 * version,
    ecLevel,
    totalCodewords,
    eccPerBlock,
    numBlocks,
    dataCodewords: totalCodewords - eccPerBlock * numBlocks,
    shortBlocks,
    shortDataLen: shortTotal - eccPerBlock,
  };
}

/** 15-bit BCH(15,5) format information word, XORed with 0x5412. */
export function qrFormatBits(ecLevel: QrEcLevel, mask: number): number {
  const data = (QR_EC_FORMAT_BITS[ecLevel] << 3) | (mask & 7);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) rem ^= 0x537 << (bit - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

/** 18-bit Golay BCH(18,6) version information word for versions >= 7. */
export function qrVersionBits(version: number): number {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if ((rem >>> bit) & 1) rem ^= 0x1f25 << (bit - 12);
  }
  return (version << 12) | rem;
}

/** Evaluate ISO/IEC 18004 mask predicate `mask` (0..7) at row `r`, col `c`. */
export function qrMaskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (((r >> 1) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) & 1) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) & 1) + ((r * c) % 3)) & 1) === 0;
    default: return ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0;
  }
}

type QrDataMode = 'numeric' | 'alnum' | 'byte';

function chooseMode(text: string): QrDataMode {
  if (/^[0-9]+$/.test(text)) return 'numeric';
  for (let i = 0; i < text.length; i += 1) {
    if (!QR_ALNUM_CHARS.includes(text[i]!)) return 'byte';
  }
  return 'alnum';
}

function countBitsWidth(mode: QrDataMode, version: number): number {
  const high = version >= 10;
  if (mode === 'numeric') return high ? 12 : 10;
  if (mode === 'alnum') return high ? 11 : 9;
  return high ? 16 : 8;
}

function payloadBitLength(mode: QrDataMode, text: string, bytes: Uint8Array, version: number): number {
  const head = 4 + countBitsWidth(mode, version);
  if (mode === 'numeric') {
    const n = text.length;
    return head + Math.floor(n / 3) * 10 + (n % 3 === 2 ? 7 : n % 3 === 1 ? 4 : 0);
  }
  if (mode === 'alnum') {
    const n = text.length;
    return head + Math.floor(n / 2) * 11 + (n % 2 === 1 ? 6 : 0);
  }
  return head + bytes.length * 8;
}

function pushBits(out: number[], value: number, width: number): void {
  for (let i = width - 1; i >= 0; i -= 1) {
    out.push((value >>> i) & 1);
  }
}

function encodeDataCodewords(text: string, mode: QrDataMode, bytes: Uint8Array, info: QrVersionBlockInfo): Uint8Array {
  const bits: number[] = [];
  const countWidth = countBitsWidth(mode, info.version);
  if (mode === 'numeric') {
    pushBits(bits, 1, 4);
    pushBits(bits, text.length, countWidth);
    for (let i = 0; i < text.length; i += 3) {
      const chunk = text.slice(i, i + 3);
      pushBits(bits, Number(chunk), chunk.length === 3 ? 10 : chunk.length === 2 ? 7 : 4);
    }
  } else if (mode === 'alnum') {
    pushBits(bits, 2, 4);
    pushBits(bits, text.length, countWidth);
    for (let i = 0; i < text.length; i += 2) {
      const a = QR_ALNUM_CHARS.indexOf(text[i]!);
      if (i + 1 < text.length) {
        const b = QR_ALNUM_CHARS.indexOf(text[i + 1]!);
        pushBits(bits, a * 45 + b, 11);
      } else {
        pushBits(bits, a, 6);
      }
    }
  } else {
    pushBits(bits, 4, 4);
    pushBits(bits, bytes.length, countWidth);
    for (const byte of bytes) pushBits(bits, byte, 8);
  }

  const capBits = info.dataCodewords * 8;
  const term = Math.min(4, capBits - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(info.dataCodewords);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b]!;
    codewords[idx++] = byte;
  }
  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (idx < info.dataCodewords) {
    codewords[idx++] = pads[padIdx & 1]!;
    padIdx += 1;
  }
  return codewords;
}

function rsGenerator(degree: number): Uint8Array {
  // Coefficients of Π_{i=0}^{degree-1} (x - α^i) excluding leading 1 (stored highest-to-lowest).
  const poly = new Uint8Array(degree);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      poly[j] = gfMul(poly[j]!, root) ^ (j + 1 < degree ? poly[j + 1]! : 0);
    }
    root = gfMul(root, 2);
  }
  return poly;
}

function rsRemainder(data: Uint8Array, gen: Uint8Array): Uint8Array {
  const eccLen = gen.length;
  const rem = new Uint8Array(eccLen);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j += 1) rem[j] ^= gfMul(gen[j]!, factor);
    }
  }
  return rem;
}

function interleaveCodewords(data: Uint8Array, info: QrVersionBlockInfo): Uint8Array {
  const gen = rsGenerator(info.eccPerBlock);
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < info.numBlocks; b += 1) {
    const len = info.shortDataLen + (b >= info.shortBlocks ? 1 : 0);
    const slice = data.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    eccBlocks.push(rsRemainder(slice, gen));
  }
  const out = new Uint8Array(info.totalCodewords);
  let pos = 0;
  const maxDataLen = info.shortDataLen + (info.shortBlocks < info.numBlocks ? 1 : 0);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out[pos++] = block[i]!;
    }
  }
  for (let i = 0; i < info.eccPerBlock; i += 1) {
    for (const block of eccBlocks) out[pos++] = block[i]!;
  }
  return out;
}

/** Build the function-pattern map and fixed module bits for `version`. */
export function qrFunctionLayout(version: number): {
  readonly size: number;
  readonly isFunction: Uint8Array;
  readonly fixed: Uint8Array;
} {
  const size = 17 + 4 * version;
  const isFunction = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    const idx = r * size + c;
    isFunction[idx] = 1;
    fixed[idx] = dark ? 1 : 0;
  };

  // Three 7x7 finder patterns + 1-module white separators.
  for (const [fr, fc] of [[0, 0], [0, size - 7], [size - 7, 0]] as const) {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const ring = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFn(fr + dr, fc + dc, ring !== 2 && ring !== 4);
      }
    }
  }

  // Alignment patterns (5x5), skipping the three finder corners.
  const centers = qrAlignmentCenters(version);
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr <= 8 && cc <= 8) || (cr <= 8 && cc >= size - 9) || (cr >= size - 9 && cc <= 8)) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          setFn(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Timing patterns on row 6 and col 6.
  for (let i = 8; i < size - 8; i += 1) {
    if (!isFunction[6 * size + i]) setFn(6, i, (i & 1) === 0);
    if (!isFunction[i * size + 6]) setFn(i, 6, (i & 1) === 0);
  }

  // Reserve format info zones + fixed dark module at (size - 8, 8).
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFn(8, size - 1 - i, false);
    setFn(size - 1 - i, 8, false);
  }
  setFn(size - 8, 8, true);

  // Version information blocks for v >= 7.
  if (version >= 7) {
    const vBits = qrVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(b, a, dark);
      setFn(a, b, dark);
    }
  }

  return { size, isFunction, fixed };
}

function writeFormatInfo(modules: Uint8Array, size: number, ecLevel: QrEcLevel, mask: number): void {
  const bits = qrFormatBits(ecLevel, mask);
  // Top-left copy: row 8 cols 0..5,7,8 hold bits 14..7; col 8 rows 7,5..0 hold bits 6..0.
  const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i += 1) {
    modules[8 * size + tlCols[i]!] = (bits >>> (14 - i)) & 1;
  }
  const tlRows = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i += 1) {
    modules[tlRows[i]! * size + 8] = (bits >>> (6 - i)) & 1;
  }
  // Split copy: col 8 rows N-1..N-7 hold bits 14..8; row 8 cols N-8..N-1 hold bits 7..0.
  for (let i = 0; i < 7; i += 1) {
    modules[(size - 1 - i) * size + 8] = (bits >>> (14 - i)) & 1;
  }
  for (let i = 0; i < 8; i += 1) {
    modules[8 * size + (size - 8 + i)] = (bits >>> (7 - i)) & 1;
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let penalty = 0;
  // N1 (runs >= 5) + N3 (finder-like pattern 10111010000 or 00001011101) along rows & cols.
  for (let dir = 0; dir < 2; dir += 1) {
    for (let a = 0; a < size; a += 1) {
      let runColor = -1;
      let runLen = 0;
      let windowBits = 0;
      for (let b = 0; b < size; b += 1) {
        const bit = dir === 0 ? modules[a * size + b]! : modules[b * size + a]!;
        if (bit === runColor) {
          runLen += 1;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = bit;
          runLen = 1;
        }
        windowBits = ((windowBits << 1) | bit) & 0x7ff;
        if (b >= 10 && (windowBits === 0x5d0 || windowBits === 0x05d)) penalty += 40;
      }
    }
  }
  // N2 (2x2 blocks of same color) + dark count for N4.
  let dark = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const m = modules[r * size + c]!;
      dark += m;
      if (r + 1 < size && c + 1 < size
        && m === modules[r * size + c + 1]!
        && m === modules[(r + 1) * size + c]!
        && m === modules[(r + 1) * size + c + 1]!) {
        penalty += 3;
      }
    }
  }
  const total = size * size;
  const deviation = Math.floor(Math.abs(dark * 20 - total * 10) / total);
  return penalty + deviation * 10;
}

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  readonly ecLevel: QrEcLevel;
  readonly mask: number;
  /** Row-major 0 (light) or 1 (dark) module bits of length `size * size`. */
  readonly modules: Uint8Array;
  /** Row-major 1 for function/format/version modules, 0 for data/EC modules. */
  readonly isFunction: Uint8Array;
}

export interface QrEncodeOptions {
  readonly ecLevel?: QrEcLevel;
  /** Pin a specific version (1..20); defaults to the smallest version that holds the payload. */
  readonly version?: number;
  /** Pin a specific mask (0..7); defaults to the lowest-penalty mask per ISO/IEC 18004. */
  readonly mask?: number;
}

/**
 * Encode `text` into an ISO/IEC 18004 QR Code matrix (Versions 1–20).
 * Returns null if the payload exceeds Version 20 capacity for the requested EC level.
 */
export function encodeQr(text: string, options: QrEncodeOptions = {}): QrMatrix | null {
  const ecLevel = options.ecLevel ?? 'M';
  const mode = chooseMode(text);
  const bytes = new TextEncoder().encode(text);

  let chosenVersion = options.version ?? 0;
  if (chosenVersion > 0) {
    if (chosenVersion < QR_MIN_VERSION || chosenVersion > QR_MAX_VERSION) return null;
    const cap = qrBlockInfo(chosenVersion, ecLevel).dataCodewords * 8;
    if (payloadBitLength(mode, text, bytes, chosenVersion) > cap) return null;
  } else {
    for (let v = QR_MIN_VERSION; v <= QR_MAX_VERSION; v += 1) {
      const cap = qrBlockInfo(v, ecLevel).dataCodewords * 8;
      if (payloadBitLength(mode, text, bytes, v) <= cap) {
        chosenVersion = v;
        break;
      }
    }
    if (chosenVersion === 0) return null;
  }

  const info = qrBlockInfo(chosenVersion, ecLevel);
  const dataCW = encodeDataCodewords(text, mode, bytes, info);
  const stream = interleaveCodewords(dataCW, info);
  const { size, isFunction, fixed } = qrFunctionLayout(chosenVersion);

  // Place raw unmasked codeword bits into non-function modules in zigzag order.
  const base = fixed.slice();
  let bitIndex = 0;
  const totalBits = stream.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = rightCol - dx;
        const idx = r * size + c;
        if (isFunction[idx]) continue;
        if (bitIndex < totalBits) {
          base[idx] = (stream[bitIndex >> 3]! >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
      }
    }
    upward = !upward;
  }

  const masksToTry = options.mask !== undefined ? [options.mask & 7] : [0, 1, 2, 3, 4, 5, 6, 7];
  let bestMask = masksToTry[0]!;
  let bestPenalty = Infinity;
  let bestModules = base;

  for (const mask of masksToTry) {
    const candidate = base.slice();
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const idx = r * size + c;
        if (!isFunction[idx] && qrMaskBit(mask, r, c)) candidate[idx] ^= 1;
      }
    }
    writeFormatInfo(candidate, size, ecLevel, mask);
    const score = masksToTry.length === 1 ? 0 : penaltyScore(candidate, size);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    version: chosenVersion,
    size,
    ecLevel,
    mask: bestMask,
    modules: bestModules,
    isFunction,
  };
}
