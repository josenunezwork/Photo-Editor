/**
 * What the Mac app's window, its main side and the process that runs the Python desk say to each other about a job. A row is one thing that a running
 * job tells: plain values only, one line of JSON each. Files are named as they lie in the job's own folder, never by a path of the Mac.
 * `desktop/` reaches this through the bridge contract (`desktop/scripts/pydesk/deskRows.ts`).
 */
import type { AskWay } from '@/lib/automation/askWay/askWay';

/** Goes up when a kind that is there changes its meaning. A new kind, or one more field, does not raise it. */
export const DESK_ROWS_VERSION = 1;

interface DeskJobBase { /** 32 hex characters, made by whoever asks: pictures are handed in under it before the job starts. */ readonly id: string }
interface DeskJobFiles { /** By the names they were handed in under. */ readonly photos: readonly string[]; /** Files of words, such as a price list. */ readonly texts?: readonly string[] }
/** A model writes the program. `way` and `mostUsd` are what the person agreed to: another way, or more, is not taken. On a plan `mostUsd` may be 0. */
export interface DeskWishJob extends DeskJobBase, DeskJobFiles { readonly is: 'wish'; readonly wish: string; readonly way: AskWay; /** What the card named as paying, before Send. Where something else would pay, nothing is asked. */ readonly pays: DeskPays; readonly mostUsd: number }
/** `billed`: an account that is billed by use. `unknown`: the app could not tell. */
export const DESK_PAYS = ['plan', 'billed', 'unknown', 'key'] as const;
export type DeskPays = (typeof DESK_PAYS)[number];
/** A program that is there already; no model is asked. */
export interface DeskProgramJob extends DeskJobBase, DeskJobFiles { readonly is: 'program'; readonly program: string }
/** One program for each photo by itself. With `grantId` the photos lie in that linked folder, and without `photos` all of its photos are meant. */
export type DeskFolderJob = DeskJobBase & { readonly is: 'folder'; readonly program: string } & (
  | { readonly grantId: string; readonly photos?: readonly string[] }
  | { readonly grantId?: undefined; readonly photos: readonly string[] });
export type DeskJob = DeskWishJob | DeskProgramJob | DeskFolderJob;
export const DESK_JOBS = ['wish', 'program', 'folder'] as const satisfies readonly DeskJob['is'][];

/** One of these, or what a later version says there: that is kept, and whoever shows a row says what it knows of it. */
export type OrLater<T extends string> = T | (string & Record<never, never>);

/**
 * The name of a file in a job's folder, such as `tries/try-1/cup.png`: it begins at that folder and does not climb out of it. All else that a Mac takes in a name
 * is taken here, for a program saves under names of its own: `Sale: red.png`, and a backslash, too.
 */
export const isDeskFileName = (value: unknown): value is string => typeof value === 'string' && value.length <= 1024 && !value.includes('\0') && value.split('/').every(part => part.length > 0 && part.length <= 255 && part !== '.' && part !== '..');

/** A Mac's disk tells neither capital letters nor the spellings of an accent apart. All three steps are needed: `ẞ`, `ß` and `SS` are one to it. */
const onDisk = (name: string): string => name.normalize('NFD').toLowerCase().toUpperCase().toLowerCase().normalize('NFD');
/** The first two names of which one file would take the place of the other, or null. */
export function sameDeskNames(names: readonly string[]): readonly [string, string] | null {
  const seen = new Map<string, string>();
  for (const name of names) { const key = onDisk(name), other = seen.get(key); if (other !== undefined) return [other, name]; seen.set(key, name); }
  return null;
}
/** For the person, where `sameDeskNames` finds two: such a job does not start. */
/** In bytes: the room on the disk that work on so many pixels needs. The photo lies there once, all its other copies share that, and a result three times: as the program saved it, as it handed it over, and written anew for the person. Two models may make one each. Measured at the worst, 24 megapixels of noise painted anew by both and once more: 994 MB, where this asks for 1,172. */
export const deskRoom = (pixels: number): number => 500_000_000 + 28 * pixels;
export const DESK_SAME_NAMES = 'Two of these files have the same name for this Mac, which does not tell capital letters apart. Rename one of them.';

/** x0, y0, x1, y1 in the picture's own pixels. */
export type DeskPlace = readonly [number, number, number, number];
/** `file` is what `desk.take` takes; `name` is what it is called in the person's folder, held to the same rule. No size where it is no picture. */
export interface DeskFile { readonly file: string; readonly name: string; readonly width: number | null; readonly height: number | null; /** Nobody looked at it. */ readonly isUnseen?: true }

/** `run`: a stage of the program runs. `mend`: it stopped and is written again. `goOn`: it stopped to see something and is written on. `redo`: a stage of a finished try is done again. `wait`: the Mac is short of memory. `long`: nothing new, but it takes long, and the person may want to stop it. */
export const DESK_STEPS = ['write', 'run', 'mend', 'goOn', 'measure', 'look', 'redo', 'wait', 'long'] as const;
/** `aside`: the share of a folder's photos that may be set aside. `questions`: to Claude, for one wish. */
export const DESK_LIMITS = ['run-ms', 'cell-ms', 'cell-mb', 'looks', 'crashes', 'redos', 'usd', 'aside', 'questions'] as const;
export type DeskStep = OrLater<(typeof DESK_STEPS)[number]>;
export type DeskLimit = OrLater<(typeof DESK_LIMITS)[number]>;
/** What made a result. `model`: the one that wrote the program, null where none did. `tools`: every one that answered. */
export interface DeskMadeBy { readonly engine: OrLater<'python' | 'kit'>; readonly model: string | null; readonly tools: readonly string[] }

/** Whose words a field holds stands in `FIELDS`, and `othersWordsIn` tells it: only `says`, and what the desk itself asks, is the app's own. */
interface RowBase { /** Milliseconds since 1970. */ readonly at: number; /** In a folder's job: the photo that it is about. */ readonly photo?: string }
/** The first row. It comes once more, with `isAgain`, where a job goes on after the app or the Mac went down. */
export interface DeskStartedRow extends RowBase { readonly is: 'started'; readonly version: number; readonly job: string; readonly does: OrLater<DeskJob['is']>; readonly wish: string | null; readonly photos: number; readonly isAgain?: true }
/** Stages count from 0. */
export interface DeskStepRow extends RowBase { readonly is: 'step'; readonly does: DeskStep; readonly says: string; readonly stage: number | null; readonly of: number | null; readonly title: string | null; readonly why: string | null }
/** Told when a call begins and, under the same `call`, when it is over. `kept`: an earlier answer served. `by`: what answered, where the tool has several. */
export interface DeskToolRow extends RowBase { readonly is: 'tool'; readonly call: number; readonly tool: string; readonly says: string; readonly went: OrLater<'begun' | 'done' | 'kept' | 'failed'>; readonly ms: number | null; readonly by: string | null }
/** `view`: the program put it up. `stage`: the last picture that a stage left. */
export interface DeskViewRow extends RowBase { readonly is: 'view'; readonly of: OrLater<'view' | 'stage'>; readonly file: string; readonly width: number; readonly height: number; readonly stage: number | null; readonly name: string | null; readonly place: DeskPlace | null; readonly scale: number | null; /** What the stage left is as large as the photo of the job: the whole picture, and no piece of it. */ readonly isWhole?: true; /** Beside `isWhole`: the same picture for a screen, up to 1600 long. `width` and `height` are those of `file`. */ readonly large?: string }
/** Told when it is `made`, and a redone one again when it is known whether it is better. What made it stands on it, so that it is known also where no row comes after it. Tries count from 1. */
/** Behind `checked` and `kept` come the doubts of that try, all of them anew. `checked`: it was held against the wish, and the work goes on. `kept`: it is the one that is handed over. */
export interface DeskTryRow extends RowBase, Partial<DeskMadeBy> { readonly is: 'try'; readonly try: number; readonly went: OrLater<'made' | 'checked' | 'kept' | 'dropped'>; readonly files: readonly DeskFile[]; readonly note: string; readonly why: string | null }
/** `code` measured it, a `look` may be wrong, `nobody`: it was not looked at, `writer`: whoever wrote the program wants the person to look at it, `way`: why Claude could not go on, which is nothing against the result. */
export interface DeskDoubtRow extends RowBase {
  readonly is: 'doubt'; readonly by: OrLater<'code' | 'look' | 'nobody' | 'writer' | 'way'>; readonly why: string; readonly try: number | null; /** Of that try's files, from 0. */ readonly picture: number | null; readonly place: DeskPlace | null; readonly stage: number | null;
  /** 2: the person would send it back. 1: small. */
  readonly weight: number | null; /** A tool says it of its own work, and whether it is seen in the result is not known. */ readonly isUnsure?: true; /** Something changed that nobody asked for. */ readonly isUnasked?: true;
}
/** Told when it is asked, and under the same `question` when it is answered. `first`: nobody was there, so the first choice was taken. `desk`: our own code asks, such as whether a folder goes on. */
export interface DeskQuestionRow extends RowBase { readonly is: 'question'; readonly question: number; readonly by: OrLater<'program' | 'writer' | 'desk'>; readonly asks: string; readonly choices: readonly string[]; readonly answer: string | null; readonly answeredBy: OrLater<'person' | 'first'> | null }
/** All so far, not what was added. */
export interface DeskSpentRow extends RowBase { readonly is: 'spent'; readonly way: OrLater<AskWay>; readonly usd: number; readonly answers: number }
export interface DeskLimitRow extends RowBase { readonly is: 'limit'; readonly limit: DeskLimit; readonly value: number; readonly says: string }
export interface DeskPhotoRow extends RowBase { readonly is: 'photo'; readonly photo: string; readonly went: OrLater<'done' | 'aside'>; /** Why it was set aside. */ readonly why: string | null; readonly files: readonly DeskFile[] }
/** One of the two rows that end a job, or with `photo` the work on that one: it ended early, and what was made stays. */
export interface DeskStoppedRow extends RowBase, Partial<DeskMadeBy> { readonly is: 'stopped'; readonly by: OrLater<'person' | 'limit' | 'trouble'>; readonly why: string | null }
/** The other: it came to its end. `note` is the program's, or says why nothing was made. `files` is empty for a folder's job: each photo's own row names them. */
export interface DeskEndedRow extends RowBase, DeskMadeBy {
  readonly is: 'ended'; readonly end: OrLater<'done' | 'in doubt' | 'refused'>;
  readonly files: readonly DeskFile[]; readonly note: string; readonly stages: number; readonly redos: number; readonly answers: number; readonly usd: number; readonly seconds: number;
}
export type DeskRow = DeskStartedRow | DeskStepRow | DeskToolRow | DeskViewRow | DeskTryRow | DeskDoubtRow | DeskQuestionRow | DeskSpentRow | DeskLimitRow | DeskPhotoRow | DeskStoppedRow | DeskEndedRow;
/** A kind that this version does not know, or one it knows with other fields. It is kept and passed on as it is. */
export interface OtherDeskRow { readonly is: string; readonly [field: string]: unknown }
export type AnyDeskRow = DeskRow | OtherDeskRow;

type Check = (value: unknown) => boolean;
/** `app`: our own sentence, shown as it is. `code`: a name to look up, and not to show. `others`: words of a program, a model or a person, shown as theirs or not at all. */
type WordCheck = Check & { readonly words: 'app' | 'code' | 'others' };
const wordsOf = (words: WordCheck['words'], check: Check = value => typeof value === 'string'): WordCheck => Object.assign((value: unknown) => check(value), { words });
const says = wordsOf('app'), theirs = wordsOf('others'), code = wordsOf('code', value => typeof value === 'string' && value !== ''), fileName = wordsOf('code', isDeskFileName);
const amount: Check = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const count: Check = value => Number.isSafeInteger(value) && (value as number) >= 0;
const yes: Check = value => value === true;
/** The same words, asked otherwise. */
const asked = <C extends Check>(check: C, otherwise: Check): C => Object.assign((value: unknown) => otherwise(value), 'words' in check ? { words: check.words } : {}) as Check as C;
const orNull = <C extends Check>(check: C): C => asked(check, value => value === null || check(value));
const orNone = <C extends Check>(check: C): C => asked(check, value => value === undefined || check(value));
const listOf = <C extends Check>(check: C): C => asked(check, value => Array.isArray(value) && value.every(check));
const place: Check = value => Array.isArray(value) && value.length === 4 && value.every(Number.isSafeInteger);
const fits = (checks: Readonly<Record<string, Check>>, value: object): boolean => Object.entries(checks).every(([field, check]) => check((value as Readonly<Record<string, unknown>>)[field]));
const FILE = { file: isDeskFileName, name: isDeskFileName, width: orNull(count), height: orNull(count), isUnseen: orNone(yes) } satisfies { readonly [F in keyof Required<DeskFile>]: Check };
const files = listOf(wordsOf('others', value => typeof value === 'object' && value !== null && fits(FILE, value)));
const MADE_BY = { engine: code, model: orNull(code), tools: listOf(code) }, MAYBE_MADE_BY = { engine: orNone(MADE_BY.engine), model: orNone(MADE_BY.model), tools: orNone(MADE_BY.tools) };

/** A field that holds words has to say whose they are, or this does not compile. */
type CheckOf<V> = [NonNullable<V>] extends [string | readonly string[]] ? WordCheck : Check;
type FieldsOf<Row> = { readonly [F in Exclude<keyof Row, 'is' | 'at' | (Row extends DeskPhotoRow ? never : 'photo')>]-?: CheckOf<Row[F]> };
const FIELDS: { readonly [K in DeskRow['is']]: FieldsOf<Extract<DeskRow, { is: K }>> } = {
  started: { version: count, job: code, does: code, wish: orNull(theirs), photos: count, isAgain: orNone(yes) },
  step: { does: code, says, stage: orNull(count), of: orNull(count), title: orNull(theirs), why: orNull(theirs) },
  tool: { call: count, tool: code, says, went: code, ms: orNull(amount), by: orNull(code) },
  view: { of: code, file: fileName, width: count, height: count, stage: orNull(count), name: orNull(theirs), place: orNull(place), scale: orNull(amount), isWhole: orNone(yes), large: orNone(fileName) },
  try: { try: count, went: code, files, note: theirs, why: orNull(theirs), ...MAYBE_MADE_BY },
  doubt: { by: code, why: theirs, try: orNull(count), picture: orNull(count), place: orNull(place), stage: orNull(count), weight: orNull(count), isUnsure: orNone(yes), isUnasked: orNone(yes) },
  question: { question: count, by: code, asks: theirs, choices: listOf(theirs), answer: orNull(theirs), answeredBy: orNull(code) },
  spent: { way: code, usd: amount, answers: count },
  limit: { limit: code, value: amount, says },
  photo: { photo: wordsOf('others', isDeskFileName), went: code, why: orNull(theirs), files },
  stopped: { by: code, why: orNull(theirs), ...MAYBE_MADE_BY },
  ended: { end: code, ...MADE_BY, files, note: theirs, stages: count, redos: count, answers: count, usd: amount, seconds: amount },
};
export const DESK_ROW_KINDS = Object.freeze(Object.keys(FIELDS) as DeskRow['is'][]);

/** Letters and values together: a row that names 5,000 files (the most a linked folder lists), each under the longest name a Mac takes, twice. Nothing that we write comes near; it keeps one row from filling the window's memory. */
const MOST_IN_ROW = 4_000_000, MOST_DEEP = 8;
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
const fieldsFit = (value: AnyDeskRow): boolean => isKnownKind(value.is) && amount(value.at) && (value.photo === undefined || isDeskFileName(value.photo)) && fits(FIELDS[value.is], value);
/** For whoever reads, from a file or over the bridge: every row, also one of another version. Only what JSON does not give back, or what does not say its kind, is none. */
export const isAnyDeskRow = (value: unknown): value is AnyDeskRow => typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as OtherDeskRow).is === 'string' && (value as OtherDeskRow).is !== '' && isPlain(value);
/** For whoever writes: a row of a kind known here has all its fields, each of its sort, and names no file outside the job's folder. */
export const isDeskRow = (value: unknown): value is AnyDeskRow => isAnyDeskRow(value) && (!isKnownKind(value.is) || fieldsFit(value));
/** A row with all the fields of its kind, or null. Its values may be of a later version: whoever shows it needs words for one it does not know. */
export const knownDeskRow = (row: AnyDeskRow): DeskRow | null => (fieldsFit(row) ? row as DeskRow : null);
/** The fields of a row whose words are not the app's: of a program, a model or a person. They are shown as theirs, or not at all. `files`: the names in it. */
export function othersWordsIn(row: DeskRow): readonly string[] {
  const fields = row.is === 'question' && row.by === 'desk' ? ['answer'] : Object.entries<Check>(FIELDS[row.is]).flatMap(([field, check]) => ('words' in check && check.words === 'others' ? [field] : []));
  return row.photo === undefined || fields.includes('photo') ? fields : [...fields, 'photo'];
}
/**
 * Whether the job has come to an end: an `ended` or `stopped` of the whole job stands after its last start, whatever else is in that row and whatever came late
 * behind it. One with a `photo` ends the work on that photo alone. A job that was cut off has none.
 */
export function isDeskJobOver(rows: readonly AnyDeskRow[]): boolean {
  for (let at = rows.length - 1; at >= 0; at -= 1) {
    const { is, photo } = rows[at]!;
    if (is === 'started') return false;
    if ((is === 'ended' || is === 'stopped') && (photo === undefined || photo === null)) return true;
  }
  return false;
}
