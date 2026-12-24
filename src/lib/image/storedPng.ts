/**
 * An RGBA PNG with nothing compressed (stored deflate blocks), for handing decoded pixels to the browser's
 * own decoder when only its colour conversion is wanted. Writing and reading a compressed 24 MP PNG takes seconds;
 * the pixels the browser gets back are the same either way, because PNG is lossless.
 */
import { embedPngIccProfile } from '@/lib/export/metadata';

const MAX_STORED_BLOCK = 65_535;
const ADLER_MODULUS = 65_521;
/** Bytes Adler-32 can add up before its sums must be reduced to stay exact here. */
const ADLER_RUN = 4_096;

let tables = null as Uint32Array[] | null;

/** Eight CRC-32 tables: eight bytes a step instead of one. */
function crcTables(): Uint32Array[] {
  if (tables) return tables;
  const first = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    first[index] = value;
  }
  const made = [first];
  for (let table = 1; table < 8; table += 1) made.push(made[table - 1]!.map(value => (value >>> 8) ^ first[value & 255]!));
  tables = made;
  return made;
}

function crcOf(crc: number, bytes: Uint8Array): number {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = crcTables() as [Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array];
  let at = 0;
  if (bytes.byteOffset % 4 === 0) {
    // Little-endian words, as on every platform a browser runs on.
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset, (bytes.length >>> 3) * 2);
    for (let index = 0; index < words.length; index += 2) {
      const low = words[index]! ^ crc;
      const high = words[index + 1]!;
      crc = t7[low & 255]! ^ t6[(low >>> 8) & 255]! ^ t5[(low >>> 16) & 255]! ^ t4[low >>> 24]!
        ^ t3[high & 255]! ^ t2[(high >>> 8) & 255]! ^ t1[(high >>> 16) & 255]! ^ t0[high >>> 24]!;
    }
    at = words.length * 4;
  }
  for (; at < bytes.length; at += 1) crc = t0[(crc ^ bytes[at]!) & 255]! ^ (crc >>> 8);
  return crc;
}

/** The file as Blob parts: small headers between views of `data`, so the raster is copied once, by the Blob. */
export async function storedPngParts(image: { width: number; height: number; data: Uint8Array }, iccProfile: Uint8Array): Promise<Uint8Array[]> {
  const { width, height, data } = image;
  const stride = width * 4;
  const blocksPerRow = Math.ceil((stride + 1) / MAX_STORED_BLOCK);
  const head = new Uint8Array(33);
  const headView = new DataView(head.buffer);
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  headView.setUint32(8, 13);
  head.set([0x49, 0x48, 0x44, 0x52], 12);
  headView.setUint32(16, width);
  headView.setUint32(20, height);
  head.set([8, 6], 24);
  headView.setUint32(29, ~crcOf(-1, head.subarray(12, 29)));

  const open = new Uint8Array(10);
  new DataView(open.buffer).setUint32(0, 2 + height * (blocksPerRow * 5 + 1 + stride) + 4);
  open.set([0x49, 0x44, 0x41, 0x54, 0x78, 0x01], 4);
  let crc = crcOf(-1, open.subarray(4));
  let a = 1;
  let b = 0;
  const parts: Uint8Array[] = [await embedPngIccProfile(head, iccProfile, 'Source ICC'), open];
  const add = (part: Uint8Array) => { parts.push(part); crc = crcOf(crc, part); };
  for (let y = 0; y < height; y += 1) {
    for (let block = 0; block < blocksPerRow; block += 1) {
      // The first block of a row also carries its filter byte (0, none).
      const from = block === 0 ? 0 : block * MAX_STORED_BLOCK - 1;
      const to = Math.min(stride, (block + 1) * MAX_STORED_BLOCK - 1);
      const size = to - from + (block === 0 ? 1 : 0);
      const last = y === height - 1 && block === blocksPerRow - 1;
      const header = [last ? 1 : 0, size & 255, size >>> 8, ~size & 255, (~size >>> 8) & 255];
      add(Uint8Array.from(block === 0 ? [...header, 0] : header));
      add(data.subarray(y * stride + from, y * stride + to));
    }
    b = (b + a) % ADLER_MODULUS;
    for (let from = y * stride, end = from + stride; from < end;) {
      const stop = Math.min(end, from + ADLER_RUN);
      for (; from < stop; from += 4) {
        const r = data[from]!, g = data[from + 1]!, blue = data[from + 2]!, alpha = data[from + 3]!;
        b += 4 * a + 4 * r + 3 * g + 2 * blue + alpha;
        a += r + g + blue + alpha;
      }
      a %= ADLER_MODULUS;
      b %= ADLER_MODULUS;
    }
  }
  const adler = new Uint8Array(4);
  new DataView(adler.buffer).setUint32(0, b * 65_536 + a);
  add(adler);
  const tail = new Uint8Array(16);
  new DataView(tail.buffer).setUint32(0, ~crc);
  // An empty IEND chunk, whose CRC is a constant.
  tail.set([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], 4);
  parts.push(tail);
  return parts;
}
