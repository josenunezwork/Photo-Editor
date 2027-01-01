/**
 * What a layered file holds beside what one sees in it: the place, the day, the names and the history that a camera or Photoshop wrote into it or into
 * a photo inside it, paths of somebody's computer, and remarks. A program holds the whole file, and a model reads what it prints, so these are blanked
 * before the file goes into the box. Each keeps its length and gets a mark, by which the person's own copy has it again when it comes out.
 */
import { pngChunk } from '@/lib/export/fileTags';

import { splitPsd, type Block } from './kit/container';
import { startsAsPhotoshopFile } from './programBox';

/** `isChunk`: its last four bytes are the sum of a PNG chunk, whose kind stands before it. `zeros`: so many bytes at its beginning become 0. */
interface Note { readonly at: number; readonly length: number; readonly isChunk?: true; readonly zeros?: number }

const BLANK = 0x20, MARK = /^~[0-9a-z]{4}$/u, MARK_BYTES = 5;
/** By these a file of another kind is still told. */
const KIND_BYTES = 16;
/** Printers, captions, addresses, camera data and XMP, by their numbers among the resources of a Photoshop file. */
const RESOURCES: ReadonlySet<number> = new Set([1001, 1008, 1028, 1035, 1058, 1059, 1060, 1084, 1085]), PRINT = 1082;
const LINKED: ReadonlySet<string> = new Set(['lnk2', 'lnkD', 'lnk3', 'lnkE']), WITH_TEXTS: ReadonlySet<string> = new Set(['SoLE', 'SoLd', 'shmd']);
const TEXTS = /(?:fullPath|originalPath|relPath|printerName|layerXMP)TEXT/gu;
/** What a picture needs to look right. */
const PNG_KEPT: ReadonlySet<string> = new Set(['tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'pHYs', 'sBIT', 'bKGD']);

const latin = new TextDecoder('latin1'), viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const moved = (notes: readonly Note[], by: number): Note[] => notes.map((note) => ({ ...note, at: note.at + by }));
const isPause = (after: number | undefined): boolean => after === 0 || (after !== undefined && after >= 0xd0 && after <= 0xd7);

function inJpeg(bytes: Uint8Array): Note[] {
  const notes: Note[] = [], view = viewOf(bytes);
  for (let at = 2; at >= 0 && at + 2 <= bytes.length;) {
    const marker = bytes[at + 1]!;
    if (bytes[at] !== 0xff) throw new Error('no marker');
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd9) { notes.push({ at: at + 2, length: bytes.length - at - 2 }); break; }
    const length = view.getUint16(at + 2), isOwn = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
    if (isOwn && latin.decode(bytes.subarray(at + 4, at + 15)) !== 'ICC_PROFILE') notes.push({ at: at + 4, length: length - 2 });
    at += 2 + length;
    // Behind the head of a scan come its pixels, up to the next marker.
    if (marker === 0xda) { at = bytes.indexOf(0xff, at); while (at >= 0 && isPause(bytes[at + 1])) at = bytes.indexOf(0xff, at + 2); }
  }
  return notes;
}

function inPng(bytes: Uint8Array): Note[] {
  const notes: Note[] = [], view = viewOf(bytes);
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at), kind = latin.decode(bytes.subarray(at + 4, at + 8));
    if (at + 12 + length > bytes.length) throw new Error('cut off');
    if (/^[a-z]/u.test(kind) && !PNG_KEPT.has(kind)) notes.push({ at: at + 8, length: length + 4, isChunk: true });
    at += 12 + length;
    if (kind === 'IEND') { notes.push({ at, length: bytes.length - at }); break; }
  }
  return notes;
}

/** Texts of a descriptor, by the names of their fields. */
function inTexts(bytes: Uint8Array): Note[] {
  const view = viewOf(bytes);
  return [...latin.decode(bytes).matchAll(TEXTS)].flatMap((found) => {
    const at = found.index + found[0].length + 4, length = at <= bytes.length ? view.getUint32(at - 4) * 2 : 0;
    return length > 0 && at + length <= bytes.length ? [{ at, length }] : [];
  });
}

/** Where the file lies in an entry; null for one that is not in there. Before it may stand a description as long as it likes, so then it is counted from the end. */
function fileIn(entry: Uint8Array): { readonly at: number; readonly length: number } | null {
  const view = viewOf(entry), version = view.getUint32(12), nameAt = 17 + entry[16]!, afterName = nameAt + 4 + view.getUint32(nameAt) * 2, length = Number(view.getBigUint64(afterName + 8)), first = afterName + 17;
  if (latin.decode(entry.subarray(8, 12)) !== 'liFD') return null;
  let at = first;
  if (entry[afterName + 16] !== 0) {
    let end = entry.length - (version >= 7 ? 1 : 0) - (version >= 6 ? 8 : 0), count = 0;
    if (version >= 5) { while (view.getUint32(end - 4 - count * 2) !== count) count += 1; end -= 4 + count * 2; }
    at = end - length;
  }
  if (at < first || at + length > entry.length) throw new Error('no file');
  return { at, length };
}
function inLinked(data: Uint8Array): Note[] {
  const view = viewOf(data), notes: Note[] = [];
  for (let at = 0; at + 17 < data.length;) {
    const size = Number(view.getBigUint64(at)), entry = data.subarray(at, at + 8 + size);
    if (size < 9 || at + 8 + size > data.length) throw new Error('no entry');
    const file = fileIn(entry);
    notes.push(...moved(inTexts(file ? entry.subarray(0, file.at) : entry), at), ...(file ? moved(notesIn(entry.subarray(file.at, file.at + file.length)), at + file.at) : []));
    at += 8 + Math.ceil(size / 4) * 4;
  }
  return notes;
}
/** One that is not as it should be is blanked whole: the kit then says that it does not know it. */
function inBlock({ data, key }: Block): Note[] {
  // Two bytes each of a version, then how many remarks there are.
  if (key === 'Anno') return [{ at: 4, length: data.length - 4, zeros: 4 }];
  if (!LINKED.has(key)) return [];
  try { return inLinked(data); } catch { return [{ at: 0, length: data.length }]; }
}

function inPhotoshop(bytes: Uint8Array): Note[] {
  const { blocks, records, resources } = splitPsd(bytes), from = (part: Uint8Array, notes: readonly Note[]): Note[] => moved(notes, part.byteOffset - bytes.byteOffset);
  return [
    ...resources.flatMap(({ data, id }) => from(data, RESOURCES.has(id) ? [{ at: 0, length: data.length }] : id === PRINT ? inTexts(data) : [])),
    ...blocks.flatMap((block) => from(block.data, inBlock(block))),
    ...records.flatMap((record) => record.blocks.flatMap(({ data, key }) => from(data, WITH_TEXTS.has(key) ? inTexts(data) : []))),
  ];
}

/** Of a kind that is not known here only that stays by which it is told: nothing in the box could open it anyway. */
function notesIn(bytes: Uint8Array): Note[] {
  try {
    if (startsAsPhotoshopFile(bytes)) return inPhotoshop(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return inJpeg(bytes);
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return inPng(bytes);
  } catch { /* It cannot be opened in the box, either. */ }
  return [{ at: KIND_BYTES, length: bytes.length - KIND_BYTES }];
}
const hasRoom = ({ length, zeros = 0 }: Note): boolean => length >= zeros + MARK_BYTES;

export class HiddenNotes {
  private readonly marks = new Map<string, string>();
  private readonly kept = new Map<string, Uint8Array>();

  /** Blanks them in the Photoshop file `bytes` itself. The same file gets the same marks each time it is read. */
  hide(name: string, bytes: Uint8Array): void {
    let notes: Note[];
    // For a program it stays what it is: a Photoshop file that cannot be read.
    try { notes = inPhotoshop(bytes).filter(hasRoom); } catch { bytes.fill(0xff, 26); return; }
    notes.forEach(({ at, isChunk, length, zeros = 0 }, n) => {
      const key = `${n.toString()} ${name}`, mark = this.marks.get(key) ?? `~${this.marks.size.toString(36).padStart(4, '0')}`;
      this.marks.set(key, mark);
      this.kept.set(mark, bytes.slice(at, at + length));
      bytes.fill(BLANK, at, at + length).fill(0, at, at + zeros).set(new TextEncoder().encode(mark), at + zeros);
      if (isChunk) bytes.set(pngChunk(latin.decode(bytes.subarray(at - 4, at)), bytes.subarray(at, at + length - 4)).subarray(-4), at + length - 4);
    });
  }

  /** Puts them back into a file that came out. Only where such a note stands: a mark that a program wrote elsewhere, into the name of a layer, stays one. */
  giveBack(bytes: Uint8Array): void {
    if (this.kept.size === 0) return;
    for (const { at, length, zeros = 0 } of notesIn(bytes).filter(hasRoom)) {
      const mark = latin.decode(bytes.subarray(at + zeros, at + zeros + MARK_BYTES)), was = MARK.test(mark) ? this.kept.get(mark) : undefined;
      if (was?.length === length) bytes.set(was, at);
    }
  }
}
