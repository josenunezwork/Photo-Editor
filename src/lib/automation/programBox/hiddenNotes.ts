/**
 * What a layered file holds beside what the kit works with: the place, the day, the names and the history that a camera or a program wrote into it or into
 * a photo inside it, paths of somebody's computer, addresses, remarks, and whatever a plug-in left there. A program holds the whole file, and a model reads
 * what it prints, so only the parts that are named in kit/container.ts go into the box as they are; all others are blanked, also those that nobody here
 * knows. Each keeps its length and gets a mark, by which the person's own copy has it again when it comes out.
 */
import { pngChunk } from '@/lib/export/fileTags';

import { isKeptResource, LAYER_PARTS, LINKED_PARTS, splitPsd, type Block, type Resource } from './kit/container';
import { isList } from './manyNames';
import { startsAsPhotoshopFile, type ProgramBoxResult } from './programBox';

/** `kind`: where it stands; it goes back to no other kind of place. `isChunk`: its last four bytes are the sum of a PNG chunk, whose kind stands before it. */
interface Note { readonly at: number; readonly length: number; readonly kind: string; readonly isChunk?: true }
/** `files`: where a file inside of it lies. */
interface Found { readonly notes: readonly Note[]; readonly files: readonly { readonly at: number; readonly length: number }[] }

const BLANK = 0x20, MARK = /^~[0-9a-z]{4}$/u, MARK_BYTES = 5;
/** By these a file of another kind is still told. */
const KIND_BYTES = 16;
/** Names in a descriptor that tell an effect, a pattern or a file inside from another. */
const NAMES: ReadonlySet<string> = new Set(['Nm  ', 'Idnt', 'placed']);
/** What a picture needs to look right. */
const PNG_KEPT: ReadonlySet<string> = new Set(['tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'pHYs', 'sBIT', 'bKGD']);

const latin = new TextDecoder('latin1'), viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const whole = (kind: string, { length }: Uint8Array): Note[] => [{ kind, at: 0, length }];
const isPause = (after: number | undefined): boolean => after === 0 || (after !== undefined && after >= 0xd0 && after <= 0xd7);

function inJpeg(bytes: Uint8Array): Note[] {
  const notes: Note[] = [], view = viewOf(bytes);
  for (let at = 2; at >= 0 && at + 2 <= bytes.length;) {
    const marker = bytes[at + 1]!;
    if (bytes[at] !== 0xff) throw new Error('no marker');
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd9) { notes.push({ kind: 'jpg', at: at + 2, length: bytes.length - at - 2 }); break; }
    const length = view.getUint16(at + 2), isOwn = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
    if (isOwn && latin.decode(bytes.subarray(at + 4, at + 15)) !== 'ICC_PROFILE') notes.push({ kind: `jpg ${marker.toString()}`, at: at + 4, length: length - 2 });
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
    if (/^[a-z]/u.test(kind) && !PNG_KEPT.has(kind)) notes.push({ kind: `png ${kind}`, at: at + 8, length: length + 4, isChunk: true });
    at += 12 + length;
    if (kind === 'IEND') { notes.push({ kind: 'png', at, length: bytes.length - at }); break; }
  }
  return notes;
}

/** The field of a descriptor whose type stands at `at`: its name has four letters, or as many as a number before it says. Null in a list. */
function fieldAt(words: string, view: DataView, at: number): string | null {
  if (at >= 8 && view.getUint32(at - 8) === 0) return words.slice(at - 4, at);
  for (let long = 1; long <= 64 && at - long - 4 >= 0; long += 1) if (view.getUint32(at - long - 4) === long) return words.slice(at - long, at);
  return null;
}
/** Words, paths and raw data of a descriptor, all but the names. */
function inTexts(kind: string, bytes: Uint8Array): Note[] {
  const view = viewOf(bytes), words = latin.decode(bytes);
  return [...words.matchAll(/TEXT|Pth |alis|tdta/gu)].flatMap(({ 0: type, index }): Note[] => {
    const at = index + 8;
    if (at > bytes.length || (type === 'TEXT' && NAMES.has(fieldAt(words, view, index) ?? ''))) return [];
    // Before the letters of a path stand its kind and two numbers.
    const head = type === 'Pth ' ? 12 : 0, length = view.getUint32(at - 4) * (type === 'TEXT' ? 2 : 1) - head;
    return length > 0 && at + head + length <= bytes.length ? [{ kind: `${kind} ${type}`, at: at + head, length }] : [];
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
function inLinked(data: Uint8Array): Found {
  const view = viewOf(data), notes: Note[] = [], files: { at: number; length: number }[] = [];
  for (let at = 0; at + 17 < data.length;) {
    const size = Number(view.getBigUint64(at)), entry = data.subarray(at, at + 8 + size), from = at;
    if (size < 9 || at + 8 + size > data.length) throw new Error('no entry');
    const file = fileIn(entry);
    notes.push(...inTexts('entry', file ? entry.subarray(0, file.at) : entry).map((note) => ({ ...note, at: note.at + from })));
    if (file) {
      files.push({ at: from + file.at, length: file.length });
      notes.push(...notesIn(entry.subarray(file.at, file.at + file.length)).map((note) => ({ ...note, kind: `in ${note.kind}`, at: note.at + from + file.at })));
    }
    at += 8 + Math.ceil(size / 4) * 4;
  }
  return { notes, files };
}

/** One of linked files that is not as it should be is blanked whole: the kit then says that it does not know it. */
function inBlock({ data, key }: Block, layersIn: string | null): Found {
  if (key === layersIn) return { notes: [], files: [] };
  if (LINKED_PARTS.has(key)) try { return inLinked(data); } catch { /* Blanked. */ }
  return { notes: whole(`block ${key}`, data), files: [] };
}
function inLayer({ data, key }: Block): Note[] {
  if (!LAYER_PARTS.has(key)) return whole(`layer ${key}`, data);
  return key === 'TySh' || key === 'tySh' || key === 'luni' ? [] : inTexts(`layer ${key}`, data);
}
function inResource({ data, id }: Resource): Note[] {
  const kind = `resource ${id.toString()}`;
  if (isKeptResource(id)) return [];
  if (id !== 1050) return whole(kind, data);
  // Of slices only who drew each of them is asked for.
  const notes: Note[] = [];
  let from = 0;
  for (const { 0: origin, index } of [...latin.decode(data).matchAll(/autoGenerated|userGenerated|layerGenerated/gu)]) { notes.push({ kind, at: from, length: index - from }); from = index + origin.length; }
  return [...notes, { kind, at: from, length: data.length - from }];
}

function inPhotoshop(bytes: Uint8Array): Found {
  const { blocks, layersIn, records, resources } = splitPsd(bytes), from = <T extends { readonly at: number }>(part: Uint8Array, all: readonly T[]): T[] => all.map((one) => ({ ...one, at: one.at + part.byteOffset - bytes.byteOffset }));
  const found = blocks.map((block) => ({ data: block.data, ...inBlock(block, layersIn) }));
  return {
    notes: [
      ...resources.flatMap((one) => [...from(one.name, [{ kind: 'name', at: 1, length: one.name[0] ?? 0 }]), ...from(one.data, inResource(one))]),
      ...found.flatMap(({ data, notes }) => from(data, notes)),
      ...records.flatMap((record) => record.blocks.flatMap((block) => from(block.data, inLayer(block)))),
    ].filter(({ length }) => length >= MARK_BYTES),
    files: found.flatMap(({ data, files }) => from(data, files)),
  };
}

/** Of a kind that is not known here only that stays by which it is told: nothing in the box could open it anyway. */
function notesIn(bytes: Uint8Array): Note[] {
  try {
    const notes = startsAsPhotoshopFile(bytes) ? inPhotoshop(bytes).notes : bytes[0] === 0xff && bytes[1] === 0xd8 ? inJpeg(bytes) : bytes[0] === 0x89 && bytes[1] === 0x50 ? inPng(bytes) : null;
    if (notes) return notes.filter(({ length }) => length >= MARK_BYTES);
  } catch { /* It cannot be opened in the box, either. */ }
  return bytes.length >= KIND_BYTES + MARK_BYTES ? [{ kind: 'file', at: KIND_BYTES, length: bytes.length - KIND_BYTES }] : [];
}

function printOf(bytes: Uint8Array): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const byte of bytes) { a = Math.imul(a ^ byte, 0x01000193); b = Math.imul(b ^ byte, 0x85ebca6b) + 0x9e3779b9 | 0; }
  return `${bytes.length.toString()} ${a.toString()} ${b.toString()}`;
}

export class HiddenNotes {
  private readonly marks = new Map<string, string>();
  private readonly kept = new Map<string, { readonly kind: string; readonly was: Uint8Array }>();
  /** Files that lay in a layered one, by a print of them as they went into the box. */
  private readonly files = new Map<string, readonly { readonly at: number; readonly was: Uint8Array }[]>();

  /** Blanks them in the Photoshop file `bytes` itself. The same file gets the same marks each time it is read. */
  hide(name: string, bytes: Uint8Array): void {
    let found: Found;
    // For a program it stays what it is: a Photoshop file that cannot be read.
    try { found = inPhotoshop(bytes); } catch { bytes.fill(0xff, 26); return; }
    const held = found.notes.map(({ at, isChunk, kind, length }, n) => {
      const key = `${n.toString()} ${name}`, mark = this.marks.get(key) ?? `~${this.marks.size.toString(36).padStart(4, '0')}`, was = bytes.slice(at, at + length);
      this.marks.set(key, mark);
      this.kept.set(mark, { kind, was });
      bytes.fill(BLANK, at, at + length).set(new TextEncoder().encode(mark), at);
      if (isChunk) bytes.set(pngChunk(latin.decode(bytes.subarray(at - 4, at)), bytes.subarray(at, at + length - 4)).subarray(-4), at + length - 4);
      return { at, was };
    });
    for (const { at, length } of found.files) this.files.set(printOf(bytes.subarray(at, at + length)), held.filter((one) => one.at >= at && one.at < at + length).map((one) => ({ at: one.at - at, was: one.was })));
  }

  /**
   * Puts them back into what a person gets, and there only where no program can read them again: into a layered file at the kind of place they come
   * from, which is blanked anew when the file goes into a box, and into a file that lay inside and came out as it went in. Never into words.
   */
  giveBack({ bytes, kind, name }: ProgramBoxResult & { readonly name?: string }): void {
    if (this.kept.size === 0) return;
    if (kind === 'file' && !isList(name)) for (const { at, was } of this.files.get(printOf(bytes)) ?? []) bytes.set(was, at);
    if (kind !== 'photoshop') return;
    let found: Found;
    try { found = inPhotoshop(bytes); } catch { return; }
    for (const { at, kind: place, length } of found.notes) {
      const mark = latin.decode(bytes.subarray(at, at + MARK_BYTES)), one = MARK.test(mark) ? this.kept.get(mark) : undefined;
      if (one?.kind === place && one.was.length === length) bytes.set(one.was, at);
    }
  }
}
