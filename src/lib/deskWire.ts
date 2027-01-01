/**
 * What the Mac app's window, its main side and the process that runs the Python desk say to each other about a job. A row is one thing that a running
 * job tells: plain values only, one line of JSON each. Files are named as they lie in the job's own folder, never by a path of the Mac.
 * `desktop/` reaches this through the bridge contract (`desktop/scripts/pydesk/deskRows.ts`).
 */
import { isAskWay, type AskWay } from '@/lib/automation/askWay/askWay';

/** Goes up when a kind that is there changes its meaning. A new kind, or one more field, does not raise it. */
export const DESK_ROWS_VERSION = 1;

interface DeskJobBase { /** 32 hex characters, made by whoever asks: pictures are handed in under it before the job starts. */ readonly id: string }
interface DeskJobFiles { /** By the names they were handed in under. */ readonly photos: readonly string[]; /** Files of words, such as a price list. */ readonly texts?: readonly string[] }
/** A model writes the program. `way` and `mostUsd` are what the person agreed to: another way, or more, is not taken. */
export interface DeskWishJob extends DeskJobBase, DeskJobFiles { readonly is: 'wish'; readonly wish: string; readonly way: AskWay; readonly mostUsd: number }
/** A program that is there already; no model is asked. */
export interface DeskProgramJob extends DeskJobBase, DeskJobFiles { readonly is: 'program'; readonly program: string }
/** One program for each photo by itself. With `grantId` the photos lie in that linked folder, and without `photos` all of its photos are meant. */
export type DeskFolderJob = DeskJobBase & { readonly is: 'folder'; readonly program: string } & (
  | { readonly grantId: string; readonly photos?: readonly string[] }
  | { readonly grantId?: undefined; readonly photos: readonly string[] });
export type DeskJob = DeskWishJob | DeskProgramJob | DeskFolderJob;
export const DESK_JOBS = ['wish', 'program', 'folder'] as const satisfies readonly DeskJob['is'][];

/** x0, y0, x1, y1 in the picture's own pixels. */
export type DeskPlace = readonly [number, number, number, number];
/** `file` is what `desk.take` takes; `name` is what the person calls it. No size where it is no picture. */
export interface DeskFile { readonly file: string; readonly name: string; readonly width: number | null; readonly height: number | null; /** Nobody looked at it. */ readonly isUnseen?: true }

/** `run`: a stage of the program runs. `mend`: it stopped and is written again. `goOn`: it stopped to see something and is written on. `redo`: a stage of a finished try is done again. `wait`: the Mac is short of memory. */
export const DESK_STEPS = ['write', 'run', 'mend', 'goOn', 'measure', 'look', 'redo', 'wait'] as const;
/** `aside`: the share of a folder's photos that may be set aside. */
export const DESK_LIMITS = ['run-ms', 'cell-ms', 'cell-mb', 'looks', 'crashes', 'redos', 'usd', 'aside'] as const;
export type DeskStep = (typeof DESK_STEPS)[number];
export type DeskLimit = (typeof DESK_LIMITS)[number];

interface RowBase { /** Milliseconds since 1970. */ readonly at: number; /** In a folder's job: the photo that it is about. */ readonly photo?: string }
/** The first row. It comes once more, with `isAgain`, where a job goes on after the app or the Mac went down. */
export interface DeskStartedRow extends RowBase { readonly is: 'started'; readonly version: number; readonly job: string; readonly does: DeskJob['is']; readonly wish: string | null; readonly photos: number; readonly isAgain?: true }
/** `says` is ours. `title` and `why` may hold words of the program or its writer. Stages count from 0. */
export interface DeskStepRow extends RowBase { readonly is: 'step'; readonly does: DeskStep; readonly says: string; readonly stage: number | null; readonly of: number | null; readonly title: string | null; readonly why: string | null }
/** Told when a call begins and, under the same `call`, when it is over. `kept`: an earlier answer served. `by`: what answered, where the tool has several. */
export interface DeskToolRow extends RowBase { readonly is: 'tool'; readonly call: number; readonly tool: string; readonly says: string; readonly went: 'begun' | 'done' | 'kept' | 'failed'; readonly ms: number | null; readonly by: string | null }
/** `view`: the program put it up. `stage`: the last picture that a stage left. */
export interface DeskViewRow extends RowBase { readonly is: 'view'; readonly of: 'view' | 'stage'; readonly file: string; readonly width: number; readonly height: number; readonly stage: number | null; readonly name: string | null; readonly place: DeskPlace | null; readonly scale: number | null }
/** Told when it is `made`, and a redone one again when it is known whether it is better. `note` is the program's. Tries count from 1. */
export interface DeskTryRow extends RowBase { readonly is: 'try'; readonly try: number; readonly went: 'made' | 'kept' | 'dropped'; readonly files: readonly DeskFile[]; readonly note: string; readonly why: string | null }
/** `code` measured it, a `look` may be wrong, `nobody`: it was not looked at. */
export interface DeskDoubtRow extends RowBase {
  readonly is: 'doubt'; readonly by: 'code' | 'look' | 'nobody'; readonly why: string; readonly try: number | null; /** Of that try's files, from 0. */ readonly picture: number | null; readonly place: DeskPlace | null; readonly stage: number | null;
  /** 2: the person would send it back. 1: small. */
  readonly weight: 1 | 2 | null; /** A tool says it of its own work, and whether it is seen in the result is not known. */ readonly isUnsure?: true; /** Something changed that nobody asked for. */ readonly isUnasked?: true;
}
/** Told when it is asked, and under the same `question` when it is answered. `first`: nobody was there, so the first choice was taken. */
export interface DeskQuestionRow extends RowBase { readonly is: 'question'; readonly question: number; readonly by: 'program' | 'writer'; readonly asks: string; readonly choices: readonly string[]; readonly answer: string | null; readonly answeredBy: 'person' | 'first' | null }
/** All so far, not what was added. */
export interface DeskSpentRow extends RowBase { readonly is: 'spent'; readonly way: AskWay; readonly usd: number; readonly answers: number }
export interface DeskLimitRow extends RowBase { readonly is: 'limit'; readonly limit: DeskLimit; readonly value: number; readonly says: string }
export interface DeskPhotoRow extends RowBase { readonly is: 'photo'; readonly photo: string; readonly went: 'done' | 'aside'; /** Why it was set aside. */ readonly why: string | null; readonly files: readonly DeskFile[] }
/** One of the two last rows: it ended early, and what was made stays. */
export interface DeskStoppedRow extends RowBase { readonly is: 'stopped'; readonly by: 'person' | 'limit' | 'trouble'; readonly why: string | null }
/** The other: it came to its end. `tools`: every one that answered. `note` is the program's, or says why nothing was made. */
export interface DeskEndedRow extends RowBase {
  readonly is: 'ended'; readonly end: 'done' | 'in doubt' | 'refused'; readonly engine: 'python' | 'kit'; readonly model: string | null; readonly tools: readonly string[];
  readonly files: readonly DeskFile[]; readonly note: string; readonly stages: number; readonly redos: number; readonly answers: number; readonly usd: number; readonly seconds: number;
}
export type DeskRow = DeskStartedRow | DeskStepRow | DeskToolRow | DeskViewRow | DeskTryRow | DeskDoubtRow | DeskQuestionRow | DeskSpentRow | DeskLimitRow | DeskPhotoRow | DeskStoppedRow | DeskEndedRow;
/** A kind that this version does not know. It is kept and passed on as it is. */
export interface OtherDeskRow { readonly is: string; readonly [field: string]: unknown }
export type AnyDeskRow = DeskRow | OtherDeskRow;

type Check = (value: unknown) => boolean;
const text: Check = value => typeof value === 'string';
const amount: Check = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const count: Check = value => Number.isSafeInteger(value) && (value as number) >= 0;
const yes: Check = value => value === true;
const oneOf = (...all: readonly unknown[]): Check => value => all.includes(value);
const orNull = (check: Check): Check => value => value === null || check(value);
const orNone = (check: Check): Check => value => value === undefined || check(value);
const listOf = (check: Check): Check => value => Array.isArray(value) && value.every(check);
const place: Check = value => Array.isArray(value) && value.length === 4 && value.every(Number.isSafeInteger);
const fits = (checks: Readonly<Record<string, Check>>, value: object): boolean => Object.entries(checks).every(([field, check]) => check((value as Readonly<Record<string, unknown>>)[field]));
const FILE = { file: text, name: text, width: orNull(count), height: orNull(count), isUnseen: orNone(yes) } satisfies { readonly [F in keyof Required<DeskFile>]: Check };
const files = listOf(value => typeof value === 'object' && value !== null && fits(FILE, value));

const FIELDS: { readonly [K in DeskRow['is']]: { readonly [F in Exclude<keyof Extract<DeskRow, { is: K }>, 'is' | 'at' | (K extends 'photo' ? never : 'photo')>]-?: Check } } = {
  started: { version: count, job: text, does: oneOf(...DESK_JOBS), wish: orNull(text), photos: count, isAgain: orNone(yes) },
  step: { does: oneOf(...DESK_STEPS), says: text, stage: orNull(count), of: orNull(count), title: orNull(text), why: orNull(text) },
  tool: { call: count, tool: text, says: text, went: oneOf('begun', 'done', 'kept', 'failed'), ms: orNull(amount), by: orNull(text) },
  view: { of: oneOf('view', 'stage'), file: text, width: count, height: count, stage: orNull(count), name: orNull(text), place: orNull(place), scale: orNull(amount) },
  try: { try: count, went: oneOf('made', 'kept', 'dropped'), files, note: text, why: orNull(text) },
  doubt: { by: oneOf('code', 'look', 'nobody'), why: text, try: orNull(count), picture: orNull(count), place: orNull(place), stage: orNull(count), weight: oneOf(1, 2, null), isUnsure: orNone(yes), isUnasked: orNone(yes) },
  question: { question: count, by: oneOf('program', 'writer'), asks: text, choices: listOf(text), answer: orNull(text), answeredBy: oneOf('person', 'first', null) },
  spent: { way: isAskWay, usd: amount, answers: count },
  limit: { limit: oneOf(...DESK_LIMITS), value: amount, says: text },
  photo: { photo: text, went: oneOf('done', 'aside'), why: orNull(text), files },
  stopped: { by: oneOf('person', 'limit', 'trouble'), why: orNull(text) },
  ended: { end: oneOf('done', 'in doubt', 'refused'), engine: oneOf('python', 'kit'), model: orNull(text), tools: listOf(text), files, note: text, stages: count, redos: count, answers: count, usd: amount, seconds: amount },
};
export const DESK_ROW_KINDS = Object.freeze(Object.keys(FIELDS) as DeskRow['is'][]);

/** Letters and values together, and how deep they lie. */
const MOST_IN_ROW = 200_000, MOST_DEEP = 8;
/** Comes back the same from JSON, and is not too large. */
function isPlain(value: unknown): boolean {
  let left = MOST_IN_ROW;
  const walk = (one: unknown, deep: number): boolean => {
    left -= typeof one === 'string' ? one.length + 1 : 1;
    if (left < 0 || deep > MOST_DEEP) return false;
    if (one === null || typeof one === 'string' || typeof one === 'boolean') return true;
    if (typeof one === 'number') return Number.isFinite(one);
    if (Array.isArray(one)) return one.length <= left && Array.from(one as unknown[]).every(entry => walk(entry, deep + 1));
    if (typeof one !== 'object') return false;
    const kind = Object.getPrototypeOf(one) as unknown;
    return (kind === Object.prototype || kind === null) && Object.entries(one).every(([name, entry]) => { left -= name.length; return walk(entry, deep + 1); });
  };
  return walk(value, 0);
}

const isKnownKind = (is: string): is is DeskRow['is'] => Object.hasOwn(FIELDS, is);
/** Whether a value read from a file or from the bridge is a row: of a kind known here with all its fields, or of any other kind. Fields it does not know stay on it. */
export function isDeskRow(value: unknown): value is AnyDeskRow {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !isPlain(value)) return false;
  const { at, is, photo } = value as Readonly<Record<string, unknown>>;
  if (typeof is !== 'string' || is === '') return false;
  return !isKnownKind(is) || (amount(at) && orNone(text)(photo) && fits(FIELDS[is], value));
}
/** A checked row as one of the kinds known here, or null. */
export const knownDeskRow = (row: AnyDeskRow): DeskRow | null => (isKnownKind(row.is) ? row as DeskRow : null);
/** Whether the job has come to an end, by the last of its rows: one that was cut off has no such row. */
export const isDeskJobOver = (rows: readonly AnyDeskRow[]): boolean => ['ended', 'stopped'].includes(rows.at(-1)?.is ?? '');
