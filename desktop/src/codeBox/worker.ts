/// <reference lib="webworker" />
// What runs in the program box beside the program: it takes away what the worker could reach, hands the program the
// commands of the kit (kit/PAGE.md), and speaks with the app in frames. Nothing here is trusted by the app: a program can change every
// object it finds. The walls that hold are the process around this worker (electron.ts) and `checkResultHead`.

import { packBoxFrame, PROGRAM_BOX_LIMITS, readBoxFrame, type ProgramBoxFacts, type ProgramBoxFolder } from '../../../src/lib/automation/programBox/programBox';

import { makeCommands } from '../../../src/lib/automation/programBox/kit/commands';
import type { KitFolder, KitResult, Lettering } from '../../../src/lib/automation/programBox/kit/folder';
import type { AskTool } from '../../../src/lib/automation/programBox/kit/photoTools';
import type { Picture } from '../../../src/lib/automation/programBox/kit/pictures';
import { pixelKit } from '../../../src/lib/automation/programBox/pixelKit/pixelKit';

/** False only in the build of the attacks (codeBoxAttacks/run.mjs), which tests the walls behind this one alone. */
declare const PROGRAM_BOX_INNER_WALL: boolean;

interface Given { readonly header: Record<string, unknown>; readonly payload: Uint8Array<ArrayBuffer> }

/** All a program finds in the worker, besides the kit's commands. A name that is not here is gone before the program starts. */
const KEPT = new Set([
  'Object', 'Function', 'Array', 'Number', 'parseFloat', 'parseInt', 'Infinity', 'NaN', 'undefined', 'Boolean', 'String', 'Symbol', 'Date',
  'Promise', 'RegExp', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'globalThis', 'JSON', 'Math', 'Intl', 'ArrayBuffer', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
  'Float16Array', 'Float32Array', 'Float64Array', 'Uint8ClampedArray', 'BigUint64Array', 'BigInt64Array', 'DataView', 'Map', 'BigInt', 'Set',
  'Iterator', 'WeakMap', 'WeakSet', 'WeakRef', 'Proxy', 'Reflect', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
  'escape', 'unescape', 'isFinite', 'isNaN', 'TextEncoder', 'TextDecoder',
]);

const post = self.postMessage.bind(self);
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
const Sheet = self.OffscreenCanvas;

let turn = 0;
let answered: ((given: Given) => void) | null = null;
let outgoing: KitResult[] = [];
let sending: { item: KitResult; at: number } | null = null;
/** Results that have left the box. Of the last ones the bytes stay here, too, for a program that reads its own result again; of the others only the names. */
const gone = new Set<KitResult>();
function makeRoom(): void {
  let held = 0;
  for (let index = outgoing.length - 1; index >= 0; index -= 1) {
    const item = outgoing[index]!;
    if (!gone.has(item) || (held += item.bytes.byteLength) <= PROGRAM_BOX_LIMITS.waitingBytes || item.bytes.byteLength === 0) continue;
    const left = { ...item, bytes: new Uint8Array() };
    gone.delete(item); gone.add(left); outgoing[index] = left;
  }
}
/** Said when nothing waits to leave any more: the program's next question, or that it is done. */
let whenSent: () => void = () => undefined;
let isOver = false;
let ending: { readonly printed: string; readonly answer: unknown } = { printed: '', answer: null };

function reply(header: unknown, payload?: Uint8Array): void {
  const frame = packBoxFrame(header, payload);
  // The shape the shared frame's bridge lets through (capabilityBrowserSandbox.ts).
  post({ id: turn, ok: true, kind: 'program', usedBytes: 0, fuelRemaining: 0, buffer: frame.buffer }, [frame.buffer]);
}

let asking: Promise<unknown> = Promise.resolve();
let answers = true;
/** A question that carries pixels leaves in pieces, like a result. */
let question: { readonly what: Record<string, unknown>; readonly bytes: Uint8Array; at: number } | null = null;
function sendQuestion({ at, bytes, what }: NonNullable<typeof question>): void {
  const piece = bytes.subarray(at, at + PROGRAM_BOX_LIMITS.pieceBytes);
  question = at + piece.byteLength >= bytes.byteLength ? null : { what, bytes, at: at + piece.byteLength };
  reply({ say: 'want', ...what, at, length: bytes.byteLength }, piece);
}

/** One question at a time: a second one before the first answer would get the first one's pixels. */
const ask = (what: Record<string, unknown>, own?: Uint8Array): Promise<Given> => {
  const answer = asking.then(() => new Promise<Given>((resolve, refuse) => {
    if (!answers) { refuse(new Error('The program has ended')); return; }
    whenSent = () => { answered = resolve; if (own) sendQuestion({ what, bytes: own, at: 0 }); else reply({ say: 'want', ...what }); };
    // What is finished leaves first: whatever ends the program from here on, the person has it.
    sendNext();
  }));
  asking = answer.catch(() => undefined);
  return answer;
};

/** Without a question: a program that makes many files out of one reads none on its way. */
const leave = (): Promise<void> => {
  const left = asking.then(() => new Promise<void>((resolve) => { if (!answers) { resolve(); return; } whenSent = resolve; sendNext(); }));
  asking = left.catch(() => undefined);
  return left;
};

/** The next piece of the results, or what follows them. The app asks for each piece, so the box never holds a queue of copies. New names go last: until the end a program may change them. */
function sendNext(): void {
  const next = sending ? undefined : outgoing.find(one => !gone.has(one) && (isOver || one.kind !== 'move'));
  if (next) sending = { item: next, at: 0 };
  if (!sending) { whenSent(); return; }
  const { item, at } = sending, { bytes, ...result } = item;
  const piece = bytes.subarray(at, at + PROGRAM_BOX_LIMITS.pieceBytes);
  sending = at + piece.byteLength >= bytes.byteLength ? null : { item, at: at + piece.byteLength };
  if (!sending) { gone.add(item); makeRoom(); }
  reply({ say: 'result', at, length: bytes.byteLength, ...(at === 0 ? { result } : {}) }, piece);
}

/** The line in the program's own text: the maker of functions puts two lines above it. */
function lineOf(error: unknown): number | null {
  const stack = error instanceof Error ? String(error.stack) : '';
  const found = /<anonymous>:(\d+):\d+/u.exec(stack);
  return found ? Math.max(1, Number(found[1]) - 2) : null;
}

const fontText = (family: string, { bold, italic, size, weight }: Lettering): string => `${italic ? 'italic ' : ''}${weight === undefined ? bold ? 'bold ' : '' : `${String(weight)} `}${String(size)}px ${family}`;
const plainName = (font: string): string => font.replace(/["\\\p{Cc}]/gu, '');
const onThisMac = new Map<string, boolean>();
/** A font that is not there is drawn in the one named after it: in two of them words get two widths. */
function isOnThisMac(font: string): boolean {
  const known = onThisMac.get(font), probe = new Sheet(1, 1).getContext('2d')!, wide = (family: string): number => { probe.font = `40px ${family}`; return probe.measureText('mmmiiiWW@').width; };
  if (known !== undefined) return known;
  const isThere = !['monospace', 'serif'].every(other => wide(`"${font}", ${other}`) === wide(other));
  onThisMac.set(font, isThere);
  return isThere;
}
function advance(text: string, how: Lettering): number | null {
  const plain = plainName(how.font);
  if (!isOnThisMac(plain)) return null;
  const at = new Sheet(1, 1).getContext('2d')!;
  at.font = fontText(`"${plain}"`, how);
  at.letterSpacing = `${String(how.spacing ?? 0)}px`;
  if (how.unkerned) at.fontKerning = 'none';
  return at.measureText(text).width;
}

const isLacking = new Map<string, boolean>();
/** Letters the font does not have: they change with the font that is named after it. */
function lacking(text: string, font: string): string {
  const plain = plainName(font), at = new Sheet(1, 1).getContext('2d')!;
  if (!isOnThisMac(plain)) return '';
  const shape = (family: string, letter: string): string => { at.font = `100px ${family}`; const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, width } = at.measureText(letter); return [width, up, down, left, right].join(); };
  let out = '', isLast = false;
  for (const letter of text) {
    // Spaces, marks over a letter and joiners go with the letter before them.
    if (!/^[\s\p{M}\p{C}]$/u.test(letter)) {
      const key = `${plain}\n${letter}`;
      isLast = isLacking.get(key) ?? new Set(['serif', 'monospace', '"Arial Unicode MS"'].map(other => shape(`"${plain}", ${other}`, letter))).size > 1;
      isLacking.set(key, isLast);
    }
    if (isLast) out += letter;
  }
  return out.trim();
}

/** Words set by the browser, black on nothing and then colored, so that soft edges keep their color. Null when the font is not on this Mac. */
function letters(text: string, how: Lettering): Picture | null {
  const { color, font, size, spacing = 0 } = how;
  const plain = plainName(font), lines = text.split('\n'), set = (family: string): string => fontText(family, how);
  const probe = new Sheet(1, 1).getContext('2d')!, widths = (family: string): number => { probe.font = set(family); return Math.max(...lines.map(line => probe.measureText(line).width), probe.measureText('mmmiiiWW@').width); };
  if (['monospace', 'serif'].every(other => widths(`"${plain}", ${other}`) === widths(other))) return null;
  const width = Math.ceil(widths(`"${plain}"`) + Math.max(0, spacing) * Math.max(...lines.map(line => line.length)) + size * 2), height = Math.ceil(size * (1.25 * lines.length + 1));
  if (width * height > PROGRAM_BOX_LIMITS.pixels) throw new RangeError('These words are too large for one picture.');
  const at = new Sheet(width, height).getContext('2d', { willReadFrequently: true })!;
  at.font = set(`"${plain}"`);
  at.letterSpacing = `${String(spacing)}px`;
  if (how.unkerned) at.fontKerning = 'none';
  lines.forEach((line, index) => { at.fillText(line, size, size * (1.25 * index + 1.25)); });
  const data = new Uint8ClampedArray(at.getImageData(0, 0, width, height).data), value = Number.parseInt(color.slice(1), 16);
  for (let pixel = 0; pixel < data.length; pixel += 4) { data[pixel] = value >>> 16; data[pixel + 1] = value >>> 8 & 255; data[pixel + 2] = value & 255; }
  return { width, height, left: 0, top: 0, data };
}

/** Pixels from a frame begin at any byte; programs read them four at a time, too, which works from every fourth one only. */
const evenly = ({ buffer, byteLength, byteOffset }: Uint8Array<ArrayBuffer>): Uint8ClampedArray<ArrayBuffer> => (byteOffset % 4 ? new Uint8ClampedArray(buffer.slice(byteOffset, byteOffset + byteLength)) : new Uint8ClampedArray(buffer, byteOffset, byteLength));

/** Whoever reads what a program printed, or its mistake, is told when that is not all. */
const CUT_SHORT = `(cut off here: ${PROGRAM_BOX_LIMITS.printedLength.toString()} letters at most are shown. Print less for each file, or only some of them)`;
const MOST_DETAIL = 1000;
const shortened = (text: string): string => (text.length > MOST_DETAIL ? `${text.slice(0, MOST_DETAIL - 20)} … (cut off here)` : text);

const askTool: AskTool = async (what, own) => { const { header, payload } = await ask({ ...what }, own ? new Uint8Array(own.buffer, own.byteOffset, own.byteLength) : undefined); return { header, payload: evenly(payload) }; };

/**
 * Every step of a program with photo tools is remembered under what it was asked, so a program that runs again must ask the same:
 * chance and clock stand still for one job.
 */
function holdStill({ now, seed }: { readonly now: number; readonly seed: number }): void {
  let state = seed >>> 0;
  Math.random = () => { state = (state + 0x6d2b79f5) >>> 0; let one = Math.imul(state ^ (state >>> 15), 1 | state); one = (one + Math.imul(one ^ (one >>> 7), 61 | one)) ^ one; return ((one ^ (one >>> 14)) >>> 0) / 4294967296; };
  const Clock = Date;
  globalThis.Date = class extends Clock {
    constructor(...values: unknown[]) { if (values.length) super(...values as [number]); else super(now); }
    static override now(): number { return now; }
  } as DateConstructor;
}

function openFolder({ files, open }: ProgramBoxFolder, printed: string[], hasTools: boolean): KitFolder {
  let left = PROGRAM_BOX_LIMITS.printedLength - CUT_SHORT.length - 1, isCut = false;
  return {
    names: files, open, results: outgoing, letters, advance, lacking, ...(hasTools ? { ask: askTool } : {}),
    read: async (name) => {
      const { header, payload } = await ask({ file: name });
      if (header.unread === true) return null;
      return typeof header.width === 'number' ? { width: header.width, height: header.height as number, left: 0, top: 0, data: evenly(payload) } : payload;
    },
    makeRoom: () => leave(),
    facts: async (name) => { const { header } = await ask({ facts: name }); return header.unread === true ? null : header.facts as ProgramBoxFacts; },
    readLayer: async id => (await ask({ layer: id })).payload.slice(),
    print: (line) => {
      if (isCut) return;
      if (line.length > left) { isCut = true; printed.push(line.slice(0, Math.max(0, left)), CUT_SHORT); } else { printed.push(line); left -= line.length + 1; }
    },
  };
}

/** Takes every name away that is not in `KEPT`, from the worker and from the prototypes it inherits from. */
function closeInnerWall(): void {
  for (let at: object | null = globalThis; at && at !== Object.prototype; at = Object.getPrototypeOf(at) as object | null) {
    for (const key of Reflect.ownKeys(at)) {
      if (typeof key === 'string' && KEPT.has(key)) continue;
      if (!Reflect.deleteProperty(at, key)) { try { Object.defineProperty(at, key, { value: undefined, writable: false, configurable: false }); } catch { /* It cannot be changed, and `KEPT` names all that may matter. */ } }
    }
  }
  Object.defineProperty(globalThis, 'constructor', { value: undefined });
  // ag-psd speaks to a console; the program's own one is a command of the kit.
  const quiet = Object.freeze({ log: () => undefined, warn: () => undefined, error: () => undefined, info: () => undefined, debug: () => undefined });
  Object.defineProperty(globalThis, 'console', { value: quiet });
}

/** Mistakes in what a program did not wait for. */
const unheard = new Map<Promise<unknown>, unknown>();
self.addEventListener('unhandledrejection', (event) => { event.preventDefault(); if (event.reason instanceof LastOne) event.reason.told(); else unheard.set(event.promise, event.reason); });
self.addEventListener('rejectionhandled', (event) => { unheard.delete(event.promise); });
/** The browser tells of such mistakes a while later, in the order they were made: when it tells of this one, it has told of all before it. */
class LastOne { constructor(readonly told: () => void) {} }
const allTold = (): Promise<void> => new Promise((resolve) => { void Promise.reject(new LastOne(resolve)); });

async function start(header: Record<string, unknown>): Promise<void> {
  const printed: string[] = [];
  try {
    outgoing = [];
    const still = header.still as { readonly now: number; readonly seed: number } | undefined;
    if (still) holdStill(still);
    const { names, namesFor, runLines, said, unfinished } = makeCommands(openFolder(header.folder as ProgramBoxFolder, printed, still !== undefined), { front: header.front === 4 ? 4 : 3, desk: header.desk !== false, isRecipe: header.isRecipe === true, ...(header.usual ? { usual: header.usual as { width: number; height: number } } : {}), ...(Array.isArray(header.leftOpen) ? { leftOpen: header.leftOpen as readonly string[] } : {}), pixelKit });
    if (PROGRAM_BOX_INNER_WALL) closeInnerWall();
    else Object.assign(globalThis, { post: (word: string) => (names.answer as (what: unknown) => void)({ say: word }), sendResult: (result: KitResult) => outgoing.push(result) });
    // As globals, the commands give way to a program's own names: as parameters, `const row = …` would not even start.
    const { console: printer, ...commands } = { ...names, ...await namesFor(String(header.program)) };
    for (const [name, value] of Object.entries(commands)) Object.defineProperty(globalThis, name, { value, writable: false, configurable: false });
    // The engine reads the text as the body of one function, so a program cannot close the function around it.
    await runLines(await new makeFunction('console', `"use strict";${String(header.program)}\n`)(printer) ?? null);
    // Commands nobody waited for go on to their end, with all a program does after them, and what fails there is the program's mistake.
    for (let last: unknown = null; last !== asking || unfinished.atWork.size > 0;) { last = asking; await Promise.allSettled([last, ...unfinished.atWork]); await allTold(); }
    for (const error of [...unheard.values(), ...[unfinished.mistake() ?? []].flat().map((one) => one.error)]) throw error;
    // Questions nobody waited for still get their answer before the results go; later ones are refused.
    answers = false;
    await asking;
    ending = { printed: printed.join('\n'), answer: said() };
    isOver = true;
    whenSent = () => reply({ say: 'done', ...ending });
    sendNext();
  } catch (error) {
    answers = false;
    // An answer out of turn is lost: with a question still open, the person would read "too long" instead of the mistake.
    await asking;
    const say = (): void => reply({ say: 'failed', line: lineOf(error), detail: shortened(error instanceof Error ? `${error.name}: ${error.message}` : 'The program stopped'), printed: printed.join('\n') });
    // The files it finished before its mistake are the person's all the same. New names are not: they count together, or not at all.
    whenSent = say;
    try { sendNext(); } catch { sending = null; outgoing = []; say(); }
  }
}

self.onmessage = (event: MessageEvent<{ readonly id: number; readonly rgbaBuffer: ArrayBuffer }>) => {
  turn = event.data.id;
  const { header, payload } = readBoxFrame(new Uint8Array(event.data.rgbaBuffer));
  if (header.op === 'start') void start(header);
  else if (header.op === 'give' && answered) { const take = answered; answered = null; take({ header, payload: payload as Uint8Array<ArrayBuffer> }); }
  else if (header.op === 'next') { if (question) sendQuestion(question); else sendNext(); }
};
