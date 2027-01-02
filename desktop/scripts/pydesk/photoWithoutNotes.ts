/**
 * The copy of a photo that a program gets: a JPEG, PNG, WebP or layered file without what its file tells about a person (place, dates, names, camera and numbers, words, the
 * small preview). Not one byte of the pixels is touched, and what says how they are to be seen stays: color profile, turn, dots, color space.
 * Only what is known to be of the picture is kept, so a kind of note that nobody thought of goes as well.
 */
import { constants } from 'node:fs';
import { copyFile, readFile, stat, writeFile } from 'node:fs/promises';
import { crc32, inflateSync } from 'node:zlib';

import { holdsFiles, layeredWithoutNotes } from './layeredFile';

const EXIF = Buffer.from('Exif\0\0'), XMP = Buffer.from('http://ns.adobe.com/xap/1.0/\0'), PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** More than that is not read into memory for it. */
const MOST_BYTES = 1024 ** 3, MOST_TEXT = 16 * 1024 * 1024;
const PSD = '8BPS';
const starts = (bytes: Buffer, with_: Buffer | string): boolean => bytes.subarray(0, with_.length).equals(Buffer.from(with_));

interface Turn { /** The Exif that stays, or null where none of it does. */ readonly exif: Buffer | null; /** Null where it names none: then that of the XMP counts. */ readonly turn: number | null; /** False: it is damaged, and readers do not agree on how far they can read it. */ readonly isSound: boolean }
/** Of an Exif block the turn, the dots and the color space, as a block of its own. With or without its heading, as it came. */
function exifLeft(block: Buffer): Turn {
  const head = starts(block, EXIF) ? EXIF : Buffer.alloc(0), tiff = block.subarray(head.length), little = tiff[0] === 0x49;
  if (!(starts(tiff, 'II*\0') || starts(tiff, 'MM\0*')) || tiff.length < 8) return { exif: null, turn: null, isSound: false };
  const u16 = (at: number): number => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)), u32 = (at: number): number => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const entriesAt = (at: number | null): ReadonlyMap<number, number> => {
    const found = new Map<number, number>();
    if (at === null || at < 8 || at + 2 > tiff.length) return found;
    for (let n = 0, one = at + 2; n < u16(at) && one + 12 <= tiff.length; n += 1, one += 12) found.set(u16(one), one);
    return found;
  };
  const count = (entry: number | undefined): number | null => { if (entry === undefined) return null; const type = u16(entry + 2); return type === 3 ? u16(entry + 8) : type === 4 || type === 13 ? u32(entry + 8) : type === 1 ? tiff[entry + 8]! : null; };
  const share = (entry: number | undefined): readonly [number, number] | null => { if (entry === undefined || u16(entry + 2) !== 5) return null; const at = u32(entry + 8); return at + 8 <= tiff.length ? [u32(at), u32(at + 4)] : null; };
  const WIDE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4], first = u32(4), isWhole = first >= 8 && first + 2 <= tiff.length && first + 2 + u16(first) * 12 <= tiff.length;
  const main = entriesAt(first), details = entriesAt(count(main.get(0x8769))), between = entriesAt(count(details.get(0xa005))), sign = between.get(1);
  const turn = count(main.get(0x0112)), dots = [0x011a, 0x011b].map((tag) => share(main.get(tag))), unit = count(main.get(0x0128)), space = count(details.get(0xa001)), isAdobe = sign !== undefined && starts(tiff.subarray(sign + 8), 'R03');

  type Field = readonly [tag: number, type: 2 | 3 | 4 | 5, value: number | readonly [number, number] | Buffer];
  const fields = (all: readonly (readonly [number, 2 | 3 | 4 | 5, Field[2] | null])[]): Field[] => all.filter((one): one is Field => one[2] !== null && (one[1] !== 3 || Number(one[2]) <= 0xffff));
  /** A directory that begins at `at`, and behind it what does not fit into it. */
  const directory = (all: readonly Field[], at: number): Buffer => {
    const made = Buffer.alloc(2 + all.length * 12 + 4), behind: Buffer[] = [];
    made.writeUInt16BE(all.length);
    for (const [n, [tag, type, value]] of all.entries()) {
      const entry = 2 + n * 12;
      made.writeUInt16BE(tag, entry); made.writeUInt16BE(type, entry + 2); made.writeUInt32BE(Buffer.isBuffer(value) ? value.length : 1, entry + 4);
      if (Buffer.isBuffer(value)) value.copy(made, entry + 8);
      else if (typeof value !== 'number') { made.writeUInt32BE(at + made.length + behind.length * 8, entry + 8); const pair = Buffer.alloc(8); pair.writeUInt32BE(value[0]); pair.writeUInt32BE(value[1], 4); behind.push(pair); }
      else if (type === 3) made.writeUInt16BE(value, entry + 8); else made.writeUInt32BE(value, entry + 8);
    }
    return Buffer.concat([made, ...behind]);
  };
  const plain = fields([[0x0112, 3, turn], [0x011a, 5, dots[0]!], [0x011b, 5, dots[1]!], [0x0128, 3, unit]]), colors = fields([[0xa001, 3, space]]);
  const isSound = isWhole && [...main.values()].every((at) => { const bytes = (WIDE[u16(at + 2)] ?? 0) * u32(at + 4); return bytes > 0 && (bytes <= 4 || u32(at + 8) + bytes <= tiff.length); });
  if (!plain.length && !colors.length) return { exif: null, turn, isSound };
  const size = (all: readonly Field[]): number => 2 + all.length * 12 + 4 + all.filter(([, type]) => type === 5).length * 8;
  const made: Buffer[] = [Buffer.from('MM\0*\0\0\0\b')];
  if (!colors.length) made.push(directory(plain, 8));
  else {
    const second = 8 + size(plain) + 12, third = second + size(colors) + 12;
    made.push(directory([...plain, [0x8769, 4, second]], 8), directory([...colors, ...(isAdobe ? [[0xa005, 4, third] as const] : [])], second));
    if (isAdobe) made.push(directory([[1, 2, Buffer.from('R03\0')]], third));
  }
  return { exif: Buffer.concat([head, ...made]), turn, isSound };
}
/** A turn that stands in the XMP alone: some readers go by it, so it stays there. */
function xmpLeft(packet: Buffer): Buffer | null {
  const turn = /tiff:Orientation(?:="|>)([2-8])/u.exec(packet.toString('latin1'))?.[1];
  return turn ? Buffer.from(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${turn}"/></rdf:RDF></x:xmpmeta>`) : null;
}

/** What is kept, in order. A note leaves its place behind, for what may be kept of it is known only at the end. */
function kept(): { readonly add: (part: Buffer) => void; readonly exif: (block: Buffer, wrap: (left: Buffer) => Buffer) => void; readonly xmp: (packet: Buffer, wrap: (left: Buffer) => Buffer) => void; readonly all: () => { readonly parts: readonly Buffer[]; readonly hasExif: boolean; readonly hasXmp: boolean } | null } {
  const parts: Buffer[] = [];
  let first: Turn | null = null, packet: { readonly at: number; readonly part: Buffer | null } | null = null, hasExif = false;
  return {
    add: (part) => { parts.push(part); },
    exif: (block, wrap) => { if (first) return; first = exifLeft(block); if (first.exif) { parts.push(wrap(first.exif)); hasExif = true; } },
    xmp: (text, wrap) => { const left = xmpLeft(text); if (packet) parts[packet.at] = Buffer.alloc(0); packet = { at: parts.length, part: left && wrap(left) }; parts.push(packet.part ?? Buffer.alloc(0)); },
    all: () => {
      if (first?.isSound === false && ((first.turn ?? 1) !== 1 || packet?.part)) return null;
      const hasXmp = packet?.part != null && (first?.turn ?? null) === null;
      if (packet && !hasXmp) parts[packet.at] = Buffer.alloc(0);
      return { parts, hasExif, hasXmp };
    },
  };
}

/** Where the next marker stands, as decoders look for it: what lies before it says nothing to them. -1: there is none. `inScan`: marks for a new start belong to the pixels. */
function markerFrom(file: Buffer, from: number, inScan: boolean): number {
  for (let at = file.indexOf(0xff, from); at >= 0; at = file.indexOf(0xff, at)) {
    while (file[at + 1] === 0xff) at += 1;
    const marker = file[at + 1];
    if (marker === undefined) return -1;
    if (marker !== 0 && !(inScan && marker >= 0xd0 && marker <= 0xd7)) return at;
    at += 2;
  }
  return -1;
}
function jpegLeft(file: Buffer): readonly Buffer[] | null {
  const { add, all, exif, xmp } = kept(), segment = (marker: number, body: Buffer): Buffer => { const head = Buffer.from([0xff, marker, 0, 0]); head.writeUInt16BE(body.length + 2, 2); return Buffer.concat([head, body]); };
  let isOpen = false;
  add(file.subarray(0, 2));
  for (let at = markerFrom(file, 2, false); at >= 0;) {
    const marker = file[at + 1]!;
    // Behind the end lie other pictures, films and notes of cameras.
    if (marker === 0xd9) { isOpen = false; add(file.subarray(at, at + 2)); break; }
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) { at = markerFrom(file, at + 2, false); continue; }
    if (marker < 0xc0 || marker === 0xc8 || marker === 0xd8 || (marker > 0xef && marker !== 0xfe)) return null;
    const end = at + 4 > file.length ? Infinity : at + 2 + file.readUInt16BE(at + 2), body = file.subarray(at + 4, end);
    if (end < at + 4) return null;
    if (marker === 0xda) {
      const next = end > file.length ? -1 : markerFrom(file, end, true);
      add(file.subarray(at, next < 0 ? file.length : next));
      isOpen = next >= 0;
      at = next;
      continue;
    }
    const isNote = marker >= 0xe0;
    if (!isNote) add(file.subarray(at, end));
    else if (end <= file.length) {
      // A preview of its own can stand behind the dots.
      if (marker === 0xe0 && starts(body, 'JFIF\0') && body.length >= 14) add(segment(marker, Buffer.concat([body.subarray(0, 12), Buffer.alloc(2)])));
      else if (marker === 0xe1 && starts(body, EXIF)) exif(body, (left) => segment(marker, left));
      else if (marker === 0xe1 && starts(body, XMP)) xmp(body.subarray(XMP.length), (left) => segment(marker, Buffer.concat([XMP, left])));
      else if (marker === 0xe2 && starts(body, 'ICC_PROFILE\0')) add(file.subarray(at, end));
      else if (marker === 0xee && starts(body, 'Adobe') && body.length >= 12) add(segment(marker, body.subarray(0, 12)));
    }
    at = end > file.length ? -1 : markerFrom(file, end, false);
  }
  // Where a decoder stopped at a note amid the pixels, it stops there still.
  if (isOpen) add(Buffer.from([0xff, 0xd9]));
  return all()?.parts ?? null;
}

const PNG_KEPT = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'CgBI', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi', 'sBIT', 'bKGD', 'hIST', 'pHYs', 'acTL', 'fcTL', 'fdAT']), RAW = 'Raw profile type exif';
function chunk(name: string, body: Buffer): Buffer {
  const made = Buffer.alloc(body.length + 12);
  made.writeUInt32BE(body.length); made.write(name, 4, 'latin1'); body.copy(made, 8);
  made.writeUInt32BE(crc32(made.subarray(4, 8 + body.length)), 8 + body.length);
  return made;
}
/** The words of one of the three kinds, by their name. */
function pngWords(name: string, body: Buffer): { readonly key: string; readonly text: Buffer } | null {
  const end = body.indexOf(0), key = body.toString('latin1', 0, Math.max(0, end)), open = (packed: Buffer): Buffer => { try { return inflateSync(packed, { maxOutputLength: MOST_TEXT }); } catch { return Buffer.alloc(0); } };
  if (end < 0) return null;
  if (name === 'tEXt') return { key, text: body.subarray(end + 1) };
  if (name === 'zTXt') return { key, text: open(body.subarray(end + 2)) };
  const language = body.indexOf(0, end + 3), other = language < 0 ? -1 : body.indexOf(0, language + 1);
  return other < 0 ? null : { key, text: body[end + 1] ? open(body.subarray(other + 1)) : body.subarray(other + 1) };
}
function pngLeft(file: Buffer): readonly Buffer[] | null {
  const { add, all, exif, xmp } = kept();
  add(file.subarray(0, 8));
  for (let at = 8; at + 8 <= file.length;) {
    const name = file.toString('latin1', at + 4, at + 8), end = at + 12 + file.readUInt32BE(at), body = file.subarray(at + 8, end - 4);
    if (!/^[A-Za-z]{4}$/u.test(name) || (/^[A-Z]/u.test(name) && !PNG_KEPT.has(name))) return null;
    if (PNG_KEPT.has(name)) add(file.subarray(at, end));
    else if (end <= file.length) {
      const words = /^(?:tEXt|zTXt|iTXt)$/u.test(name) ? pngWords(name, body) : null;
      // Some readers pass over a damaged one and others do not.
      if (name === 'eXIf' && crc32(file.subarray(at + 4, end - 4)) !== file.readUInt32BE(end - 4)) return null;
      if (name === 'eXIf') exif(body, (left) => chunk(name, left));
      else if (words?.key === 'XML:com.adobe.xmp') xmp(words.text, (left) => chunk('iTXt', Buffer.concat([Buffer.from('XML:com.adobe.xmp\0\0\0\0\0'), left])));
      // So some programs write it into a PNG.
      else if (words?.key === RAW) exif(Buffer.from(words.text.toString('latin1').split('\n').slice(3).join(''), 'hex'), (left) => chunk('tEXt', Buffer.from(`${RAW}\0\nexif\n${left.length.toString().padStart(8)}\n${left.toString('hex')}\n`, 'latin1')));
    }
    if (name === 'IEND') break;
    at = end;
  }
  return all()?.parts ?? null;
}

const WEBP_KEPT = new Set(['VP8X', 'ICCP', 'ANIM', 'ALPH', 'VP8 ', 'VP8L']);
function webpLeft(file: Buffer): readonly Buffer[] | null {
  const { add, all, exif, xmp } = kept(), long = 8 + file.readUInt32LE(4), whole = file.subarray(0, long), head = Buffer.from(file.subarray(0, 12));
  const piece = (name: string, body: Buffer): Buffer => { const made = Buffer.alloc(8 + body.length + body.length % 2); made.write(name, 'latin1'); made.writeUInt32LE(body.length, 4); body.copy(made, 8); return made; };
  let flags: Buffer | null = null;
  const walk = (bytes: Buffer, from: number, put: (part: Buffer) => void): boolean => {
    for (let at = from; at + 8 <= bytes.length;) {
      const name = bytes.toString('latin1', at, at + 4), size = bytes.readUInt32LE(at + 4), end = at + 8 + size + size % 2, body = bytes.subarray(at + 8, at + 8 + size);
      if (!/^[\x20-\x7e]{4}$/u.test(name)) return false;
      if (name === 'VP8X' && !flags && body.length) { flags = Buffer.from(bytes.subarray(at, end)); put(flags); }
      else if (WEBP_KEPT.has(name)) put(bytes.subarray(at, end));
      else if (name === 'ANMF') {
        const inner: Buffer[] = [body.subarray(0, 16)];
        if (body.length < size) put(bytes.subarray(at, end));
        else { if (!walk(body, 16, (part) => { inner.push(part); })) return false; put(piece(name, Buffer.concat(inner))); }
      } else if (put === add && body.length === size) { if (name === 'EXIF') exif(body, (left) => piece(name, left)); else if (name === 'XMP ') xmp(body, (left) => piece(name, left)); }
      at = end;
    }
    return true;
  };
  add(head);
  if (!walk(whole, 12, add)) return null;
  const left = all();
  if (!left) return null;
  const { hasExif, hasXmp, parts } = left;
  (flags as Buffer | null)?.writeUInt8(((flags as Buffer | null)![8]! & ~0x0c) | (hasExif ? 8 : 0) | (hasXmp ? 4 : 0), 8);
  // A file that was cut off says how long it had been.
  head.writeUInt32LE(long - 8 + parts.reduce((sum, { length }) => sum + length, 0) - whole.length, 4);
  return parts;
}

/** The same picture without the notes of its file, or null for a kind, or a broken file, of which that cannot be said for sure. */
export function withoutNotes(bytes: Uint8Array): Buffer | null {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = file[0] === 0xff && file[1] === 0xd8 ? jpegLeft(file) : starts(file, PNG) ? pngLeft(file) : starts(file, 'RIFF') && starts(file.subarray(8), 'WEBP') ? webpLeft(file) : starts(file, PSD) ? layeredWithoutNotes(file) : null;
  return parts && Buffer.concat(parts);
}

/** False: the copy has all that stood in the file, or of a layered one what stands in its smart objects, and whoever lets a model hear of it has to say so before. The date of the file and what the Mac notes beside it stay behind in any case but that of a file of more than a gigabyte. */
export async function copyWithoutNotes(from: string, to: string): Promise<boolean> {
  if ((await stat(from)).size > MOST_BYTES) { await copyFile(from, to, constants.COPYFILE_FICLONE); return false; }
  const bytes = await readFile(from), clean = withoutNotes(bytes);
  await writeFile(to, clean ?? bytes);
  return clean !== null && !(starts(clean, PSD) && holdsFiles(clean));
}
