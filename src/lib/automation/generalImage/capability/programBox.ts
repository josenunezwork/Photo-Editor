/**
 * The contract of the program box: what goes into the closed box with a program, what may come out, and the check every
 * result passes before the app looks at it. The mask and measurement box beside this file runs a small closed language;
 * a program is ordinary JavaScript, so nothing it says about itself counts. Its walls are the process it runs in
 * (desktop/src/codeBox), and this check.
 *
 * Both sides speak in frames: four bytes of header length, a JSON header, then raw bytes.
 */

export const PROGRAM_BOX_LIMITS = Object.freeze({
  programBytes: 256 * 1024,
  headerBytes: 1024 * 1024,
  /** Bytes of one picture, layer or file going in, and of one result coming out. */
  itemBytes: 480 * 1024 * 1024,
  /** Bytes of all results of one file together. */
  resultBytes: 2 * 1024 * 1024 * 1024,
  /** One reply; the bridge of the shared frame carries at most 64 MiB. */
  chunkBytes: 32 * 1024 * 1024,
  results: 200,
  pixels: 120_000_000,
  edge: 30_000,
  nameLength: 120,
  tableColumns: 40,
  tableRows: 5_000,
  cellLength: 500,
  seconds: 60,
  memoryBytes: 6 * 1024 * 1024 * 1024,
});

export interface ProgramBoxLayer {
  readonly id: number;
  readonly name: string;
  readonly kind: string;
  /** Names of the groups it lies in, outermost first. */
  readonly groups: readonly string[];
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly opacity: number;
  readonly visible: boolean;
}

/** What a program is told about the one file it works on. Names in it are data from the file. */
export interface ProgramBoxFile {
  readonly name: string;
  readonly kind: 'layers' | 'photoshop';
  readonly width: number;
  readonly height: number;
  readonly layers: readonly ProgramBoxLayer[];
}

export type ProgramBoxResultHead =
  | { readonly kind: 'layer'; readonly name: string; readonly left: number; readonly top: number; readonly width: number; readonly height: number }
  | { readonly kind: 'picture'; readonly name: string; readonly width: number; readonly height: number }
  | { readonly kind: 'table'; readonly columns: readonly string[]; readonly rows: readonly (readonly (string | number)[])[] }
  | { readonly kind: 'photoshop'; readonly name: string };

export type ProgramBoxResult = ProgramBoxResultHead & { readonly bytes: Uint8Array };

export const PROGRAM_BOX_FAILURES = [
  /** The program has a mistake: it does not parse, or it threw. */
  'program',
  /** It ran past its time, or past its memory. */
  'time', 'memory',
  /** The box's process ended by itself, or answered with something that is no answer. */
  'crashed', 'reply',
  /** A result is not what it says it is, or there are too many. */
  'result',
  /** What was handed in is over a limit. */
  'input',
  'cancelled', 'busy', 'unavailable',
] as const;
export type ProgramBoxFailureCode = (typeof PROGRAM_BOX_FAILURES)[number];

/** `detail` may repeat words out of the file: it is for the person's eyes, and never goes back to a model (`failureForModel`). */
export class ProgramBoxError extends Error {
  constructor(readonly code: ProgramBoxFailureCode, readonly detail = '', readonly line: number | null = null) {
    super(`program-box:${code}`);
    this.name = 'ProgramBoxError';
  }
}

/** What a model may be told of a failure so that it can mend its program: a code and a line, no text from the file. */
export const failureForModel = (error: ProgramBoxError): { readonly code: ProgramBoxFailureCode; readonly line: number | null } => ({ code: error.code, line: error.line });

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

export function packBoxFrame(header: unknown, payload?: Uint8Array): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(JSON.stringify(header));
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
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ').replace(/ {2,}/gu, ' ').trim().slice(0, length).trim();
}

const plainFileName = (value: unknown, fallback: string): string => plainBoxText(value).replace(/[/\\:<>|?*"]+/gu, '-').replace(/^[.\s-]+/u, '') || fallback;
const isWhole = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const refuse = (detail: string): never => { throw new ProgramBoxError('result', detail); };

/** Checks what a program says about one result, and gives back a fresh copy with nothing in it that was not asked for. */
export function checkResultHead(input: unknown, bytes: number): ProgramBoxResultHead {
  const { edge, pixels, itemBytes, tableColumns, tableRows, cellLength } = PROGRAM_BOX_LIMITS;
  if (!isRecord(input)) return refuse('no result');
  if (!isWhole(bytes, 0, itemBytes)) return refuse('too large');
  if (input.kind === 'layer' || input.kind === 'picture') {
    const { width, height } = input;
    if (!isWhole(width, 1, edge) || !isWhole(height, 1, edge) || width * height > pixels) return refuse('size');
    if (bytes !== width * height * 4) return refuse('bytes do not match the size');
    if (input.kind === 'picture') return { kind: 'picture', name: plainFileName(input.name, 'Picture'), width, height };
    const { left, top } = input;
    if (!isWhole(left, -edge, edge) || !isWhole(top, -edge, edge)) return refuse('place');
    return { kind: 'layer', name: plainBoxText(input.name) || 'Layer', left, top, width, height };
  }
  if (bytes !== 0 && input.kind === 'table') return refuse('a table with bytes');
  if (input.kind === 'table') {
    const { columns, rows } = input;
    if (!Array.isArray(columns) || columns.length < 1 || columns.length > tableColumns) return refuse('columns');
    if (!Array.isArray(rows) || rows.length > tableRows) return refuse('rows');
    return {
      kind: 'table',
      columns: columns.map(column => plainBoxText(column)),
      rows: rows.map((row: unknown) => {
        if (!Array.isArray(row) || row.length !== columns.length) return refuse('row');
        return row.map((cell: unknown) => (typeof cell === 'number' && Number.isFinite(cell) ? cell : plainBoxText(cell, cellLength)));
      }),
    };
  }
  if (input.kind === 'photoshop') return { kind: 'photoshop', name: plainFileName(input.name, 'Copy.psd') };
  return refuse('kind');
}

/** The first bytes of a Photoshop file, at version 1 (PSD) or 2 (PSB). The app's own reader checks the rest. */
export const startsAsPhotoshopFile = (bytes: Uint8Array): boolean => (
  bytes.byteLength > 26 && bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53 && bytes[4] === 0 && (bytes[5] === 1 || bytes[5] === 2)
);

/** Puts one file's results together from the box's replies. Everything it is given was said by the program. */
export class ProgramBoxResults {
  readonly done: ProgramBoxResult[] = [];
  private open: { readonly head: ProgramBoxResultHead; readonly bytes: Uint8Array; at: number } | null = null;
  private total = 0;

  add(header: Rec, payload: Uint8Array): void {
    if (!this.open) {
      if (this.done.length >= PROGRAM_BOX_LIMITS.results) refuse('too many results');
      const length = header.length;
      if (!isWhole(length, 0, PROGRAM_BOX_LIMITS.itemBytes)) return refuse('too large');
      const head = checkResultHead(header.result, length);
      this.total += length;
      if (this.total > PROGRAM_BOX_LIMITS.resultBytes) refuse('too large together');
      this.open = { head, bytes: new Uint8Array(length), at: 0 };
    }
    const { open } = this;
    if (header.at !== open.at || open.at + payload.byteLength > open.bytes.byteLength) refuse('pieces');
    if (payload.byteLength === 0 && open.bytes.byteLength > 0) refuse('an empty piece');
    open.bytes.set(payload, open.at);
    open.at += payload.byteLength;
    if (open.at < open.bytes.byteLength) return;
    if (open.head.kind === 'photoshop' && !startsAsPhotoshopFile(open.bytes)) refuse('no Photoshop file');
    this.done.push({ ...open.head, bytes: open.bytes });
    this.open = null;
  }

  finish(): readonly ProgramBoxResult[] {
    if (this.open) refuse('a result without its end');
    return this.done;
  }
}
