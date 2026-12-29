/// <reference lib="webworker" />
// What runs in the program box beside the program: it takes away what the worker could reach, hands the program its
// one file as `box`, and speaks with the app in frames. Nothing here is trusted by the app: a program can change every
// object it finds. The walls that hold are the process around this worker (electron.ts) and `checkResultHead`.

import { getLayerImageData, initializeCanvas, readPsd, writePsd, type Layer, type Psd } from 'ag-psd';

import { packBoxFrame, PROGRAM_BOX_LIMITS, readBoxFrame, type ProgramBoxFile } from '../../../src/lib/automation/generalImage/capability/programBox';

/** False only in the build of the attacks (codeBoxAttacks/run.mjs), which tests the walls behind this one alone. */
declare const PROGRAM_BOX_INNER_WALL: boolean;

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
interface Outgoing { readonly result: Record<string, unknown>; readonly bytes: Uint8Array }

/** All a program finds in the worker, besides `box`. A name that is not here is gone before the program starts. */
const KEPT = new Set([
  'Object', 'Function', 'Array', 'Number', 'parseFloat', 'parseInt', 'Infinity', 'NaN', 'undefined', 'Boolean', 'String', 'Symbol', 'Date',
  'Promise', 'RegExp', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'globalThis', 'JSON', 'Math', 'Intl', 'ArrayBuffer', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
  'Float16Array', 'Float32Array', 'Float64Array', 'Uint8ClampedArray', 'BigUint64Array', 'BigInt64Array', 'DataView', 'Map', 'BigInt', 'Set',
  'Iterator', 'WeakMap', 'WeakSet', 'WeakRef', 'Proxy', 'Reflect', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
  'escape', 'unescape', 'isFinite', 'isNaN', 'TextEncoder', 'TextDecoder', 'console',
]);

const post = self.postMessage.bind(self);
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (box: unknown) => Promise<unknown>;
const copyOf = (bytes: Uint8Array | Uint8ClampedArray): Uint8Array => new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);

let turn = 0;
let answered: ((payload: Uint8Array) => void) | null = null;
let outgoing: Outgoing[] = [];
let sending: { item: Outgoing; at: number } | null = null;

function reply(header: unknown, payload?: Uint8Array): void {
  const frame = packBoxFrame(header, payload);
  // The shape the shared frame's bridge lets through (capabilityBrowserSandbox.ts).
  post({ id: turn, ok: true, kind: 'program', usedBytes: 0, fuelRemaining: 0, buffer: frame.buffer }, [frame.buffer]);
}

let asking: Promise<unknown> = Promise.resolve();
let answers = true;
/** One question at a time: a second one before the first answer would get the first one's pixels. */
const ask = (what: Record<string, unknown>): Promise<Uint8Array> => {
  const answer = asking.then(() => new Promise<Uint8Array>((resolve, refuse) => {
    if (!answers) { refuse(new Error('The program has ended')); return; }
    answered = resolve;
    reply({ say: 'want', ...what });
  }));
  asking = answer.catch(() => undefined);
  return answer;
};

/** The next piece of the results, or the end. The app asks for each piece, so the box never holds a queue of copies. */
function sendNext(): void {
  sending ??= outgoing.length > 0 ? { item: outgoing.shift()!, at: 0 } : null;
  if (!sending) { reply({ say: 'done' }); return; }
  const { item, at } = sending;
  const piece = item.bytes.subarray(at, at + PROGRAM_BOX_LIMITS.chunkBytes - PROGRAM_BOX_LIMITS.headerBytes);
  sending = at + piece.byteLength >= item.bytes.byteLength ? null : { item, at: at + piece.byteLength };
  reply({ say: 'result', at, length: item.bytes.byteLength, ...(at === 0 ? { result: item.result } : {}) }, piece);
}

/** The line in the program's own text: the maker of functions puts two lines above it. */
function lineOf(error: unknown): number | null {
  const stack = error instanceof Error ? String(error.stack) : '';
  const found = /<anonymous>:(\d+):\d+/u.exec(stack);
  return found ? Math.max(1, Number(found[1]) - 2) : null;
}

const rgba = (picture: Pixels): Uint8Array => {
  if (!(picture?.data instanceof Uint8Array || picture?.data instanceof Uint8ClampedArray)) throw new TypeError('data must be a Uint8Array or Uint8ClampedArray with 4 bytes for each pixel');
  return copyOf(picture.data);
};

const makeImageData = (width: number, height: number) => ({ width, height, colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4) }) as unknown as ImageData;
initializeCanvas(() => { throw new Error('There is no canvas here. Use pixels.'); }, makeImageData);

function makeBox(file: ProgramBoxFile, psd: Psd | null) {
  const add = (result: Record<string, unknown>, bytes: Uint8Array): void => {
    if (outgoing.length >= PROGRAM_BOX_LIMITS.results) throw new RangeError(`At most ${String(PROGRAM_BOX_LIMITS.results)} results`);
    // A copy: a program may use one buffer, or one list of rows, for the next result.
    outgoing.push({ result, bytes: bytes.slice() });
  };
  const addTable = (columns: readonly string[], rows: readonly (readonly (string | number)[])[]): void => {
    const text = JSON.stringify({ kind: 'table', columns, rows });
    if (new TextEncoder().encode(text).byteLength > PROGRAM_BOX_LIMITS.headerBytes - 1024) throw new RangeError('A table holds at most 1 MB of text');
    add(JSON.parse(text) as Record<string, unknown>, new Uint8Array(0));
  };
  const psdPixels = (layer: Layer) => {
    const data = layer.imageData ?? getLayerImageData(layer);
    if (!data) throw new Error('This layer has no pixels');
    return { left: layer.left ?? 0, top: layer.top ?? 0, width: data.width, height: data.height, data: data.data as Uint8ClampedArray };
  };
  return Object.freeze({
    file: { name: file.name, kind: file.kind, width: file.width, height: file.height },
    layers: file.layers,
    /** The Photoshop file as ag-psd reads it; null for an open picture. Untouched layers keep their stored bytes. */
    psd,
    /** RGBA, 8 bits, not premultiplied. */
    pixels: async (layer: { readonly id?: number } & Layer) => {
      if (psd) return psdPixels(layer);
      const own = file.layers.find(one => one.id === layer?.id);
      if (!own) throw new Error('No such layer');
      const bytes = await ask({ layer: own.id });
      return { left: own.left, top: own.top, width: own.width, height: own.height, data: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength) };
    },
    setPixels: (layer: Layer, picture: Pixels & { readonly left?: number; readonly top?: number }) => {
      const data = rgba(picture);
      if (data.byteLength !== picture.width * picture.height * 4) throw new RangeError('data does not match width and height');
      const left = picture.left ?? layer.left ?? 0, top = picture.top ?? layer.top ?? 0;
      delete layer.rawData;
      Object.assign(layer, { left, top, right: left + picture.width, bottom: top + picture.height, imageData: { width: picture.width, height: picture.height, data: new Uint8ClampedArray(data) } });
    },
    addLayer: (layer: Pixels & { readonly name: string; readonly left: number; readonly top: number }) => {
      add({ kind: 'layer', name: layer.name, left: layer.left, top: layer.top, width: layer.width, height: layer.height }, rgba(layer));
    },
    addPicture: (picture: Pixels & { readonly name: string }) => add({ kind: 'picture', name: picture.name, width: picture.width, height: picture.height }, rgba(picture)),
    addTable,
    addFile: (name: string, copy: Psd) => add({ kind: 'photoshop', name }, new Uint8Array(writePsd(copy, { generateThumbnail: false, noBackground: true, psb: copy.width > 30_000 || copy.height > 30_000 }))),
  });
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
  const quiet = Object.freeze({ log: () => undefined, warn: () => undefined, error: () => undefined, info: () => undefined, debug: () => undefined });
  Object.defineProperty(globalThis, 'console', { value: quiet });
}

async function start(header: Record<string, unknown>, payload: Uint8Array): Promise<void> {
  try {
    const file = header.file as ProgramBoxFile;
    let psd: Psd | null = null;
    if (file.kind === 'photoshop') {
      try { psd = readPsd(payload.slice().buffer, { useRawData: true, useImageData: true, skipThumbnail: true, throwForMissingFeatures: false, logMissingFeatures: false }); }
      catch { reply({ say: 'unreadable' }); return; }
    }
    const known: ProgramBoxFile = psd ? { ...file, width: psd.width, height: psd.height } : file;
    const box = makeBox(known, psd);
    if (PROGRAM_BOX_INNER_WALL) closeInnerWall();
    else Object.assign(globalThis, { post: (word: string) => box.addTable(['got'], [[word]]), sendResult: (result: Record<string, unknown>, bytes: Uint8Array) => outgoing.push({ result, bytes }) });
    // The engine reads the text as the body of one function, so a program cannot close the function around it.
    await new makeFunction('box', `"use strict";${String(header.program)}\n`)(box);
    // Questions nobody waited for still get their answer before the results go; later ones are refused.
    answers = false;
    await asking;
    sendNext();
  } catch (error) {
    answers = false;
    outgoing = [];
    // An answer out of turn is lost: with a question still open, the person would read "too long" instead of the mistake.
    await asking;
    reply({ say: 'failed', line: lineOf(error), detail: (error instanceof Error ? `${error.name}: ${error.message}` : 'The program stopped').slice(0, 400) });
  }
}

self.onmessage = (event: MessageEvent<{ readonly id: number; readonly rgbaBuffer: ArrayBuffer }>) => {
  turn = event.data.id;
  const { header, payload } = readBoxFrame(new Uint8Array(event.data.rgbaBuffer));
  if (header.op === 'start') void start(header, payload);
  else if (header.op === 'give' && answered) { const take = answered; answered = null; take(payload); }
  else if (header.op === 'next') sendNext();
};
