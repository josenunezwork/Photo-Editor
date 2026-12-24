import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { PixelBuffer } from './exportFormats';
import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';
import { MAX_WEBP_DIMENSION } from './resolution';

const MAX_COPY_LENGTH = 4_096;
const LITERAL_COUNT = 256;
const GREEN_ALPHABET_SIZE = LITERAL_COUNT + 24;
const CODE_LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;

class WebpBits {
  private readonly bytes: Uint8Array<ArrayBuffer>;
  private offset = 20;
  private buffered = 0;
  private pending = 0;

  constructor(payloadBits: number) {
    // The four prefix tables are under 600 bytes, even without repeat codes.
    this.bytes = new Uint8Array(this.offset + 1_024 + Math.ceil(payloadBits / 8));
  }

  write(value: number, width: number): void {
    this.buffered |= value << this.pending;
    this.pending += width;
    while (this.pending >= 8) {
      this.bytes[this.offset++] = this.buffered & 255;
      this.buffered >>>= 8;
      this.pending -= 8;
    }
  }

  finish(): Uint8Array<ArrayBuffer> {
    if (this.pending > 0) this.bytes[this.offset++] = this.buffered;
    const payloadLength = this.offset - 20;
    const totalLength = this.offset + payloadLength % 2;
    const text = new TextEncoder();
    this.bytes.set(text.encode('RIFF'), 0);
    this.bytes.set(text.encode('WEBPVP8L'), 8);
    const view = new DataView(this.bytes.buffer);
    view.setUint32(4, totalLength - 8, true);
    view.setUint32(16, payloadLength, true);
    return this.bytes.subarray(0, totalLength);
  }
}

interface HuffmanNode {
  readonly weight: number;
  readonly symbol: number;
  readonly children?: readonly [HuffmanNode, HuffmanNode];
}

function codeLengths(counts: Uint32Array, symbols: readonly number[]): Uint8Array {
  const lengths = new Uint8Array(counts.length);
  function assign(node: HuffmanNode, depth: number): number {
    if (node.children) return Math.max(assign(node.children[0], depth + 1), assign(node.children[1], depth + 1));
    lengths[node.symbol] = depth;
    return depth;
  }
  // Reducing the weight skew bounds the tree to VP8L's 15-bit limit.
  for (let divisor = 1; ; divisor *= 2) {
    const queue: HuffmanNode[] = symbols.map(symbol => ({ symbol, weight: Math.ceil(counts[symbol]! / divisor) }));
    queue.sort((left, right) => left.weight - right.weight);
    while (queue.length > 1) {
      const left = queue.shift()!, right = queue.shift()!;
      const weight = left.weight + right.weight;
      let at = 0;
      while (at < queue.length && queue[at]!.weight <= weight) at++;
      queue.splice(at, 0, { weight, symbol: -1, children: [left, right] });
    }
    if (assign(queue[0]!, 0) <= 15) return lengths;
  }
}

function reverseBits(value: number, width: number): number {
  let result = 0;
  for (let bit = 0; bit < width; bit++) {
    result = (result << 1) | (value & 1);
    value >>>= 1;
  }
  return result;
}

function canonicalCodes(lengths: Uint8Array): Uint16Array {
  const histogram = new Uint16Array(16);
  for (const length of lengths) if (length > 0) histogram[length]!++;
  const next = new Uint16Array(16);
  for (let length = 1; length <= 15; length++) next[length] = (next[length - 1]! + histogram[length - 1]!) << 1;
  return Uint16Array.from(lengths, length => length === 0 ? 0 : reverseBits(next[length]!++, length));
}

function writeSimplePrefix(bits: WebpBits, first: number, second?: number): void {
  bits.write(1, 1);
  bits.write(second === undefined ? 0 : 1, 1);
  bits.write(first > 1 ? 1 : 0, 1);
  bits.write(first, first > 1 ? 8 : 1);
  if (second !== undefined) bits.write(second, 8);
}

function pixelPrefix(counts: Uint32Array) {
  const symbols = Array.from(counts.keys()).filter(symbol => counts[symbol]! > 0);
  const lengths = codeLengths(counts, symbols);
  const codes = canonicalCodes(lengths);
  return {
    payloadBits: symbols.reduce((sum, symbol) => sum + counts[symbol]! * lengths[symbol]!, 0),
    describe(bits: WebpBits) {
      if (symbols.length <= 2 && symbols[symbols.length - 1]! < LITERAL_COUNT) {
        writeSimplePrefix(bits, symbols[0]!, symbols[1]);
        return;
      }
      // A fixed, complete 4-bit alphabet describes the 16 possible lengths.
      bits.write(0, 1);
      bits.write(CODE_LENGTH_ORDER.length - 4, 4);
      for (const code of CODE_LENGTH_ORDER) bits.write(code < 16 ? 4 : 0, 3);
      bits.write(0, 1);
      for (const length of lengths) bits.write(reverseBits(length, 4), 4);
    },
    write(bits: WebpBits, symbol: number) { bits.write(codes[symbol]!, lengths[symbol]!); },
  };
}

function gradient(data: Uint8Array, at: number, stride: number): number {
  const value = data[at - 4]! + data[at - stride]! - data[at - stride - 4]!;
  return Math.max(0, Math.min(255, value));
}

function visitResiduals(
  { data, width, height }: PixelBuffer,
  literal: (grba: number) => void,
  copy: (length: number) => void,
): boolean {
  const stride = width * 4;
  let previous = 0;
  let repeated = 0;
  let alphaUsed = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * stride + x * 4;
      const alpha = data[at + 3]!;
      alphaUsed ||= alpha !== 255;
      const neighbor = x === 0 ? at - stride : at - 4;
      const interior = x > 0 && y > 0;
      const green = data[at + 1]! - (interior ? gradient(data, at + 1, stride) : data[neighbor + 1] ?? 0);
      const red = data[at]! - (interior ? gradient(data, at, stride) : data[neighbor] ?? 0) - green;
      const blue = data[at + 2]! - (interior ? gradient(data, at + 2, stride) : data[neighbor + 2] ?? 0) - green;
      const coverage = alpha - (interior ? gradient(data, at + 3, stride) : data[neighbor + 3] ?? 255);
      const word = (green & 255) | ((red & 255) << 8) | ((blue & 255) << 16) | ((coverage & 255) << 24);
      if (at > 0 && word === previous) {
        if (++repeated === MAX_COPY_LENGTH) {
          copy(repeated);
          repeated = 0;
        }
      } else {
        if (repeated > 0) copy(repeated);
        literal(word);
        previous = word;
        repeated = 0;
      }
    }
  }
  if (repeated > 0) copy(repeated);
  return alphaUsed;
}

function lengthPrefix(length: number): number {
  if (length <= 4) return length - 1;
  const high = 31 - Math.clz32(length - 1);
  return 2 * high + (((length - 1) >>> (high - 1)) & 1);
}

function extraLengthBits(prefix: number): number {
  return Math.max(0, (prefix >>> 1) - 1);
}

/** Write VP8L from straight RGBA. Browser canvases can quantize low-alpha colors before encoding. */
export function encodeWebpLossless(pixels: PixelBuffer): Uint8Array<ArrayBuffer> {
  const { width, height, data } = pixels;
  if (Math.max(width, height) > MAX_WEBP_DIMENSION) throw new Error(EXPORT_DELIVERY_COPY.webpTooLarge);
  if (data.length !== checkedRgba8BufferByteLength(width, height, 'WebP export')) throw new Error('Invalid WebP export pixels.');

  const green = new Uint32Array(GREEN_ALPHABET_SIZE);
  const red = new Uint32Array(LITERAL_COUNT);
  const blue = new Uint32Array(LITERAL_COUNT);
  const alpha = new Uint32Array(LITERAL_COUNT);
  let copyBits = 0;
  const alphaUsed = visitResiduals(pixels, word => {
    green[word & 255]!++;
    red[(word >>> 8) & 255]!++;
    blue[(word >>> 16) & 255]!++;
    alpha[word >>> 24]!++;
  }, length => {
    const prefix = lengthPrefix(length);
    green[LITERAL_COUNT + prefix]!++;
    copyBits += extraLengthBits(prefix);
  });
  const [g, r, b, a] = [pixelPrefix(green), pixelPrefix(red), pixelPrefix(blue), pixelPrefix(alpha)] as const;
  const bits = new WebpBits(g.payloadBits + r.payloadBits + b.payloadBits + a.payloadBits + copyBits);

  bits.write(0x2f, 8);
  bits.write(width - 1, 14);
  bits.write(height - 1, 14);
  bits.write(alphaUsed ? 1 : 0, 1);
  bits.write(0, 3);

  // One predictor mode across the image: the clamped left + top − top-left gradient.
  bits.write(1, 1);
  bits.write(0, 2);
  bits.write(7, 3);
  bits.write(0, 1);
  writeSimplePrefix(bits, 12);
  writeSimplePrefix(bits, 0);
  writeSimplePrefix(bits, 0);
  writeSimplePrefix(bits, 255);
  writeSimplePrefix(bits, 0);

  // Subtract green from the predicted red and blue residuals, with no color cache or per-region tables.
  bits.write(1, 1);
  bits.write(2, 2);
  bits.write(0, 1);
  bits.write(0, 1);
  bits.write(0, 1);
  for (const prefix of [g, r, b, a]) prefix.describe(bits);
  // Every copy uses the same distance: prefix symbol 1 means the previous pixel.
  writeSimplePrefix(bits, 1);
  visitResiduals(pixels, word => {
    g.write(bits, word & 255);
    r.write(bits, (word >>> 8) & 255);
    b.write(bits, (word >>> 16) & 255);
    a.write(bits, word >>> 24);
  }, length => {
    const prefix = lengthPrefix(length);
    const extra = extraLengthBits(prefix);
    g.write(bits, LITERAL_COUNT + prefix);
    bits.write((length - 1) & ((1 << extra) - 1), extra);
  });
  return bits.finish();
}
