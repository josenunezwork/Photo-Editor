/**
 * The contract of the program box: what goes into the closed box with a program, what may come out, and the check every
 * result passes before the app looks at it. The mask and measurement box beside this file runs a small closed language;
 * a program is ordinary JavaScript, so nothing it says about itself counts. Its walls are the process it runs in
 * (desktop/src/codeBox), and this check.
 *
 * Both sides speak in frames: four bytes of header length, a JSON header, then raw bytes.
 */

import { isRecord } from '@/lib/guards';
import { MOST_PROGRAM_BOXES, type ProgramBoxFailureCode } from '@/lib/programBoxFailures';

import { isLineName, isLineState, whyNotBoxOwn } from './boxOwnNames';
import { nameKey, resultName } from './fileNames';

export type { ProgramBoxFailureCode };

export const PROGRAM_BOX_LIMITS = Object.freeze({
  programBytes: 256 * 1024,
  headerBytes: 1024 * 1024,
  /** Bytes of one picture, layer or file going in, and of one result coming out. */
  itemBytes: 480 * 1024 * 1024,
  /** Bytes of the results that wait in the box. */
  resultBytes: 2 * 1024 * 1024 * 1024,
  /** Bytes of all results of one program as the app holds them: large ones as files, which a page keeps on the disk. */
  heldBytes: 8 * 1024 * 1024 * 1024,
  /** Each result leaves the box before the program gets its next file. So much of them stays there, too, for a program that reads its own again. */
  waitingBytes: 256 * 1024 * 1024,
  /** One reply; the bridge of the shared frame carries at most 64 MiB. */
  chunkBytes: 32 * 1024 * 1024,
  /** Bytes of a result in one reply, beside its header. Every piece but the last is as large as this. */
  pieceBytes: 31 * 1024 * 1024,
  /** Files handed to one program, and results it may give back. */
  files: 1000,
  results: 1000,
  /** How often a program may ask for a file or a layer: the clock stands still while the app reads one. */
  reads: (pieces: number): number => 100 + 4 * pieces,
  pixels: 120_000_000,
  edge: 30_000,
  nameLength: 120,
  sayLength: 2_000,
  printedLength: 8_000,
  /** The clock: this long, a little more for every file or layer handed over for the first time, and always this long again after a new one. */
  seconds: 60,
  secondsPerStep: 5,
  memoryBytes: 6 * 1024 * 1024 * 1024,
});

/**
 * Boxes side by side: each program has a process of its own and may take the whole limit, and all of them together no more than the quarter of
 * the Mac's memory that one box may take at most. So a small Mac has one.
 */
export const boxesAtOnce = (memoryBytes: number): number => Math.max(1, Math.min(MOST_PROGRAM_BOXES, Math.floor(memoryBytes / 4 / PROGRAM_BOX_LIMITS.memoryBytes)));

export interface ProgramBoxLayer {
  readonly id: number;
  readonly name: string;
  /** Names of the groups it lies in, outermost first. */
  readonly groups: readonly string[];
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  /** With that of the groups around it. */
  readonly opacity: number;
  /** False also when a group around it is hidden. */
  readonly visible: boolean;
  /** In Photoshop's words; 'normal' without it. */
  readonly blendMode?: string;
}

/** The picture that is open in the app, bottom layer first. Names in it are data. */
export interface ProgramBoxOpenPicture {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly layers: readonly ProgramBoxLayer[];
}

/** The front a program is written in: which names it finds, and by which words a line knows its steps. Whoever starts a program says it with the start (programBoxRun.ts); without a word it is 3. */
export const FRONTS = [3, 4] as const;
export type Front = (typeof FRONTS)[number];
/** What is said with the start of a program, beside its words and its files. */
export interface BoxStart {
  /** The front of the guide that the program was written from. Without a word it is 3. */
  readonly front?: Front;
  /** Where the kept list lies among the files, one program follows the other at the desk (askDesk/desk.ts). False: there is a shelf, and all else is as on the road. */
  readonly desk?: boolean;
  /** A kept recipe runs: every photo counts as if it were seen at the full width of its front, also a smaller one. */
  readonly isRecipe?: boolean;
  /** Of a recipe that runs over a folder, under front 4: the size of photo that a shape like '4:5' is counted on, for all of its photos come out in one size. Without a word it is 1000 by 1000. */
  readonly usual?: { readonly width: number; readonly height: number };
  /** One photo, and a wish that asks for a plain new ground and nothing more (askRoad/leftOpen.ts): the words that name its thing there, none where it has no name. Where the program names it so as well (`open: 'mug'`, kit/setAnew.ts), it is set large and in the middle. Without both it stays just where and as large as it was. */
  readonly leftOpen?: readonly string[];
}

/** All a program is told at its start: the names of the files it may ask for, `folder/name`, and the open picture. */
export interface ProgramBoxFolder {
  readonly files: readonly string[];
  readonly open: ProgramBoxOpenPicture | null;
}

/** What the app hands over when a program asks for a file: a photo as upright sRGB pixels, anything else as its bytes. Of these only words and Photoshop files go into the box (programBoxRun.ts). */
export type ProgramBoxGiven = { readonly width: number; readonly height: number; readonly data: Uint8Array } | { readonly bytes: Uint8Array };

/**
 * Size and kind of a given file. When and where it was taken, owner, camera and serial numbers are not in it, and must not be added:
 * whatever a program knows it can print, and a model reads what it prints.
 */
export interface ProgramBoxFacts {
  readonly bytes: number;
  /** As shown, so after the camera's turn; null when it is no picture, or cannot be read. */
  readonly width: number | null;
  readonly height: number | null;
  /** What it is by its first bytes: 'jpg', 'png', 'webp', 'tif', 'psd'; of other files the ending of the name. */
  readonly kind: string;
}

/** In pixels of a picture. */
export interface ProgramBoxPlace { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** A thing that was set anew on a plain ground, for the wish left that open: so many times as large, and so far from its old place, in shares of the picture. */
export interface ProgramBoxAnew { readonly larger: number; readonly moved: number }
/** Where something was laid on a finished picture. */
export interface ProgramBoxLaid extends ProgramBoxPlace { readonly anew?: ProgramBoxAnew }

/** One of many files made from one layered file by the kit's own command: what it was made from, and where it differs from it. `places` null: the sheet with all of them for the person. */
export interface ProgramBoxVariant { readonly of: string; readonly places: readonly ProgramBoxPlace[] | null }

export type ProgramBoxResultHead =
  /** A new layer for the open picture. */
  | { readonly kind: 'layer'; readonly name: string; readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly opacity: number; /** In Photoshop's words. The app takes one it does not know as 'normal'. */ readonly blendMode: string; /** The state of the open picture that it was handed back with. */ readonly ofOpen?: number }
  /** `laid`: where the program laid things and words on it. Only told to whoever looks at it close; a program may say anything there. `dpi`: of a finished Photoshop file, how large it is on paper. */
  | { readonly kind: 'picture'; readonly name: string; readonly width: number; readonly height: number; readonly quality: number | null; readonly laid?: readonly ProgramBoxLaid[]; readonly dpi?: number; /** The open picture drawn in this state, and no picture of its own. */ readonly ofOpen?: number; readonly variant?: ProgramBoxVariant }
  /** `notes`: what a person must know about this copy, said by the kit and not by the program. */
  | { readonly kind: 'photoshop'; readonly name: string; readonly notes: readonly string[]; readonly variant?: ProgramBoxVariant }
  | { readonly kind: 'file'; readonly name: string }
  /** A given file under another name. The app decides whether that is a rename or a copy. */
  | { readonly kind: 'move'; readonly from: string; readonly name: string };

/**
 * `packed`: a picture the app holds as the file it will be saved as, because a hundred photos do not fit into the memory as
 * pixels; then `bytes` is empty. `same`: the given photo whose pixels it has, one for one.
 * `read`: the given files the program asked for since the result before this one, as the app saw it.
 */
export type ProgramBoxResult = ProgramBoxResultHead & { readonly bytes: Uint8Array; readonly read?: readonly string[]; readonly packed?: { readonly file: Blob; readonly same: string | null } };

/** What a program says at its end. `value` is the bare answer to a question, whatever JSON it is. */
export interface ProgramBoxAnswer { readonly did: 'done' | 'ask' | 'refuse'; readonly say: string; readonly value: unknown; /** Layers that came out empty every time they were laid. */ readonly missing?: readonly string[] }
/** `answer` is null when the program only looked; `printed` is what it wrote with console.log. */
export interface ProgramBoxOutcome { readonly results: readonly ProgramBoxResult[]; readonly answer: ProgramBoxAnswer | null; readonly printed: string }

/** `detail` and `printed` may repeat words out of the files. Who may read them: docs/adr/2202-what-a-model-may-read-when-it-writes-a-program-for-the.md. */
export class ProgramBoxError extends Error {
  /** For whoever writes the next program: what to look at beside the words. */
  pictures?: readonly { readonly jpeg: Uint8Array<ArrayBuffer>; readonly width: number; readonly height: number; readonly shows?: string }[];
  constructor(readonly code: ProgramBoxFailureCode, readonly detail = '', readonly line: number | null = null, readonly printed = '') {
    super(`program-box:${code}`);
    this.name = 'ProgramBoxError';
  }
}

type Rec = Record<string, unknown>;

export function packBoxFrame(header: unknown, payload?: Uint8Array): Uint8Array<ArrayBuffer> {
  const said = new TextEncoder().encode(JSON.stringify(header)), head = new Uint8Array(said.byteLength + 7 - (said.byteLength + 3) % 8).fill(0x20);
  // Spaces fill the header up, so that the raw bytes begin where numbers of four and eight bytes can be read in place.
  head.set(said);
  if (head.byteLength > PROGRAM_BOX_LIMITS.headerBytes) throw new ProgramBoxError('input', 'header');
  const frame = new Uint8Array(4 + head.byteLength + (payload?.byteLength ?? 0));
  new DataView(frame.buffer).setUint32(0, head.byteLength);
  frame.set(head, 4);
  if (payload) frame.set(payload, 4 + head.byteLength);
  return frame;
}

export function readBoxFrame(frame: Uint8Array): { readonly header: Rec; readonly payload: Uint8Array } {
  const length = frame.byteLength >= 4 ? new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0) : 0;
  if (length < 2 || length > PROGRAM_BOX_LIMITS.headerBytes || 4 + length > frame.byteLength) throw new ProgramBoxError('reply', 'frame');
  let header: unknown;
  try { header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(frame.subarray(4, 4 + length))); } catch { throw new ProgramBoxError('reply', 'header'); }
  if (!isRecord(header)) throw new ProgramBoxError('reply', 'header');
  return { header, payload: frame.subarray(4 + length) };
}

/** One line a person can read: no control or direction characters, no path, no markup sign, a fixed length. */
export function plainBoxText(value: unknown, length: number = PROGRAM_BOX_LIMITS.nameLength): string {
  return (typeof value === 'string' ? value : '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ').replace(/ {2,}/gu, ' ').trim().slice(0, length).replace(/\p{Cs}$/u, '').trim();
}

/** The same for words of several lines. */
export const plainBoxWords = (value: unknown, length: number): string => (typeof value === 'string' ? value : '')
  .slice(0, length * 2).split('\n').map(line => line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ').trimEnd()).join('\n').slice(0, length).trimEnd();

/** The app has no room for one more result. No lie of the program: what came before it is as good as ever. */
const NO_ROOM = 'no room for more results';
export const isFull = ({ code, detail }: ProgramBoxError): boolean => code === 'result' && detail.startsWith(NO_ROOM);

const isWhole = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const refuse = (detail: string): never => { throw new ProgramBoxError('result', detail); };

/** Endings a result may have; none of them starts anything when it is opened. */
const FILE_ENDINGS = /\.(?:csv|txt|json|md|png|jpe?g|webp|tiff?|ps[db]|pdf)$/iu;
const PICTURE_ENDINGS = /\.(?:png|jpe?g|webp|tiff?)$/iu;

/** The kit has given the name by the same rule, so only a program that went behind its back is refused here. */
function resultPath(value: unknown, endings: RegExp): string {
  const name = resultName(value);
  return name !== null && endings.test(name) ? name : refuse(`the name ${plainBoxText(value) || 'of a file'}`);
}

const endingOf = (path: string): string => /\.[^./]+$/u.exec(path)?.[0].toLowerCase() ?? '';
/** A new name never makes another kind of file of one: a list called .command would start something when it is opened. */
export const keepsEnding = (from: string, to: string): boolean => endingOf(from) === endingOf(to);

const MOST_PLACES = 24;
/** Checks what a program says about one result, and gives back a fresh copy with nothing in it that was not asked for. */
const placesIn = (given: unknown, width: number, height: number): ProgramBoxPlace[] => (Array.isArray(given) ? given as unknown[] : []).slice(0, MOST_PLACES).flatMap(one => (isRecord(one) && isWhole(one.left, 0, width) && isWhole(one.top, 0, height) && isWhole(one.right, one.left + 1, width) && isWhole(one.bottom, one.top + 1, height) ? [{ left: one.left, top: one.top, right: one.right, bottom: one.bottom }] : []));
const isShare = (value: unknown, most: number): value is number => typeof value === 'number' && value >= 0 && value <= most;
const laidIn = (given: unknown, width: number, height: number): ProgramBoxLaid[] => (Array.isArray(given) ? given as unknown[] : []).slice(0, MOST_PLACES).flatMap((one) => placesIn([one], width, height).map((place): ProgramBoxLaid => {
  const anew = isRecord(one) && isRecord(one.anew) ? one.anew : null;
  return anew && isShare(anew.larger, 100) && isShare(anew.moved, 2) ? { ...place, anew: { larger: anew.larger, moved: anew.moved } } : place;
}));
const variantIn = ({ variant }: Record<string, unknown>, width: number, height: number): { readonly variant?: ProgramBoxVariant } => (isRecord(variant) && typeof variant.of === 'string' && /\.ps[db]$/iu.test(variant.of) && resultName(variant.of) !== null ? { variant: { of: variant.of, places: variant.places === null ? null : placesIn(variant.places, width, height) } } : {});
const openIn = (state: unknown): { ofOpen?: number } => (isWhole(state, 0, 1e6) ? { ofOpen: state } : {});
export function checkResultHead(input: unknown, bytes: number): ProgramBoxResultHead {
  const { edge, pixels, itemBytes } = PROGRAM_BOX_LIMITS;
  if (!isRecord(input)) return refuse('no result');
  if (!isWhole(bytes, 0, itemBytes)) return refuse('too large');
  if (input.kind === 'layer' || input.kind === 'picture') {
    const { width, height } = input;
    if (!isWhole(width, 1, edge) || !isWhole(height, 1, edge) || width * height > pixels) return refuse('size');
    if (bytes !== width * height * 4) return refuse('bytes do not match the size');
    if (input.kind === 'picture') {
      const laid = laidIn(input.laid, width, height);
      return { kind: 'picture', name: resultPath(input.name, PICTURE_ENDINGS), width, height, quality: isWhole(input.quality, 1, 100) ? input.quality : null, ...(laid.length ? { laid } : {}), ...(typeof input.dpi === 'number' && input.dpi >= 1 && input.dpi <= 9600 ? { dpi: input.dpi } : {}), ...openIn(input.ofOpen), ...variantIn(input, width, height) };
    }
    const { left, top } = input;
    if (!isWhole(left, -edge, edge) || !isWhole(top, -edge, edge)) return refuse('place');
    const { blendMode = 'normal', opacity = 1 } = input;
    if (typeof opacity !== 'number' || !(opacity >= 0 && opacity <= 1) || typeof blendMode !== 'string' || !/^[a-z ]{1,20}$/u.test(blendMode)) return refuse('look');
    return { kind: 'layer', name: plainBoxText(input.name) || 'Layer', left, top, width, height, opacity, blendMode, ...openIn(input.ofOpen) };
  }
  if (input.kind === 'photoshop') return { kind: 'photoshop', name: resultPath(input.name, /\.ps[db]$/iu), notes: (Array.isArray(input.notes) ? input.notes.slice(0, 50) : []).map(note => plainBoxText(note, 600)).filter(Boolean), ...variantIn(input, edge, edge) };
  if (input.kind === 'file') return { kind: 'file', name: resultPath(input.name, FILE_ENDINGS) };
  if (input.kind === 'move') return bytes === 0 && typeof input.from === 'string' && keepsEnding(input.from, resultName(input.name) ?? '') ? { kind: 'move', from: input.from, name: resultPath(input.name, /./u) } : refuse('a new name');
  return refuse('kind');
}

export function checkAnswer(input: unknown): ProgramBoxAnswer | null {
  if (!isRecord(input)) return null;
  const { did, missing, say, value } = input;
  if (did !== 'done' && did !== 'ask' && did !== 'refuse') return refuse('answer');
  return { did, say: plainBoxWords(say, PROGRAM_BOX_LIMITS.sayLength), value: value ?? null, ...(Array.isArray(missing) && missing.length ? { missing: missing.slice(0, 20).map(name => plainBoxText(name) || 'Layer') } : {}) };
}

/** The first bytes of a Photoshop file, at version 1 (PSD) or 2 (PSB). The app's own reader checks the rest. */
export const startsAsPhotoshopFile = (bytes: Uint8Array): boolean => (
  bytes.byteLength > 26 && bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53 && bytes[4] === 0 && (bytes[5] === 1 || bytes[5] === 2)
);

/** The files as they would lie after a program must all have a place of their own: nothing is written over anything. What is wrong, or null. */
export function nameClash(given: readonly string[], results: readonly ProgramBoxResult[]): string | null {
  const moved = new Set(results.flatMap(one => (one.kind === 'move' ? [one.from] : []))), seen = new Set<string>(), folders = new Set<string>();
  const names = [...given.filter(name => !moved.has(name)), ...results.flatMap(one => (one.kind === 'layer' ? [] : [one.name]))].map(nameKey);
  for (const name of names) {
    if (seen.has(name)) return `two files called ${plainBoxText(name)}`;
    seen.add(name);
    name.split('/').slice(0, -1).forEach((_, depth, parts) => folders.add(parts.slice(0, depth + 1).join('/')));
  }
  const both = names.find(name => folders.has(name));
  return both === undefined ? null : `a file and a folder called ${plainBoxText(both)}`;
}

/** Puts a program's results together from the box's replies. Everything it is given was said by the program, except `given`: the names of the files handed in. */
export class ProgramBoxResults {
  readonly done: ProgramBoxResult[] = [];
  private open: { readonly head: ProgramBoxResultHead; readonly bytes: Uint8Array; at: number } | null = null;
  private total = 0;
  /** Of the last result, as it came: whoever packs it may have taken its bytes away. */
  private last = 0;

  /** `takesLayers`: a picture is open. A program over files has no business on it. */
  constructor(private readonly given: readonly string[], private readonly takesLayers = true) {}

  /** The result, when this was its last piece. */
  add(header: Rec, payload: Uint8Array): ProgramBoxResult | null {
    if (!this.open) {
      if (this.done.length >= PROGRAM_BOX_LIMITS.results) refuse(`${NO_ROOM}: ${PROGRAM_BOX_LIMITS.results.toString()} at most`);
      const length = header.length;
      if (!isWhole(length, 0, PROGRAM_BOX_LIMITS.itemBytes)) return refuse('too large');
      const head = checkResultHead(header.result, length);
      const forged = head.kind === 'layer' ? null : whyNotBoxOwn(head, length);
      if (forged !== null) refuse(forged);
      if (head.kind === 'layer' && !this.takesLayers) refuse('a layer, but no picture is open');
      if (head.kind === 'move' && (!this.given.includes(head.from) || this.done.some(one => one.kind === 'move' && one.from === head.from))) refuse('a new name for a file that was not handed in');
      this.total += length;
      if (this.total > PROGRAM_BOX_LIMITS.heldBytes) refuse(`${NO_ROOM}: they are too large together`);
      this.open = { head, bytes: new Uint8Array(length), at: 0 };
    }
    const { open } = this;
    if (header.at !== open.at || payload.byteLength !== Math.min(PROGRAM_BOX_LIMITS.pieceBytes, open.bytes.byteLength - open.at)) refuse('pieces');
    open.bytes.set(payload, open.at);
    open.at += payload.byteLength;
    if (open.at < open.bytes.byteLength) return null;
    if (open.head.kind === 'photoshop' && !startsAsPhotoshopFile(open.bytes)) refuse('no Photoshop file');
    if (open.head.kind === 'file' && isLineName(open.head.name) && !isLineState(open.bytes)) refuse('no state of a line');
    const whole = { ...open.head, bytes: open.bytes };
    this.done.push(whole);
    this.last = whole.bytes.byteLength;
    this.open = null;
    return whole;
  }

  /** The app holds the last result in another way. */
  pack(packed: ProgramBoxResult): void {
    this.total += packed.bytes.byteLength + (packed.packed?.file.size ?? 0) - this.last;
    this.done[this.done.length - 1] = packed;
  }

  finish(): readonly ProgramBoxResult[] {
    if (this.open) refuse('a result without its end');
    const clash = nameClash(this.given, this.done);
    if (clash !== null) refuse(clash);
    return this.done;
  }
}
