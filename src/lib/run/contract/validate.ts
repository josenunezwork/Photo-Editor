import { runReason } from './reasons';
import {
  RESERVED_PHOTO_FIELDS, RESERVED_RUN_FIELDS, RUN_CONTRACT, RUN_EXIT, RUN_VERDICTS,
  type RunBox, type RunExitCode, type RunPhoto, type RunRecord, type RunSize, type RunTotals, type RunVerdict,
} from './types';

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: string };
type Fields = Readonly<Record<string, unknown>>;

class Invalid extends Error {}
function need(condition: unknown, problem: string): asserts condition { if (!condition) throw new Invalid(problem); }
function checked<T>(value: unknown, check: (value: unknown) => void): Checked<T> {
  try { check(value); return { ok: true, value: value as T }; }
  catch (error) {
    if (error instanceof Invalid) return { ok: false, problem: error.message };
    throw error;
  }
}

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max = 2048): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= max;
/** The name of a question, such as `smallPhotos`. */
const isName = (value: unknown): value is string => typeof value === 'string' && /^[a-z][A-Za-z0-9-]{0,63}$/u.test(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isMs = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isSha256 = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const isWord = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value) && value.length <= 64;
const isTime = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/u.test(value) && !Number.isNaN(Date.parse(value));
const isVerdict = (value: unknown): value is RunVerdict => (RUN_VERDICTS as readonly unknown[]).includes(value);

/** A caller joins this to its output folder, so it may never lead out of it, on Windows either. */
const isOutputPath = (value: unknown): value is string => isText(value) && !/^[A-Za-z]:|[\\\u0000-\u001f]/u.test(value)
  && value.split('/').every(part => part !== '' && part !== '.' && part !== '..');
const isSourcePath = (value: unknown): value is string => isText(value) && !value.startsWith('/') && !value.split('/').includes('..');

function optional(value: unknown, test: (value: unknown) => boolean, name: string): void {
  need(value === undefined || test(value), `${name} is not valid`);
}
function list(value: unknown, name: string): readonly unknown[] {
  need(Array.isArray(value), `${name} is not a list`);
  return value;
}

function cost(value: unknown, name: string): void {
  if (value === undefined) return;
  need(isFields(value) && isCount(value.usdMicros) && isCount(value.requests), `${name} is not valid`);
  optional(value.unsureUsdMicros, isCount, `${name}.unsureUsdMicros`);
}

const isSize = (value: unknown): value is RunSize => isFields(value) && [value.width, value.height].every(side => isCount(side) && side > 0);
function box(value: unknown, size: RunSize | undefined, name: string): void {
  need(isFields(value) && [value.x, value.y].every(isMs) && [value.width, value.height].every(side => isMs(side) && side > 0), `${name} is not a box`);
  const { x, y, width, height } = value as unknown as RunBox;
  need(!size || (x + width <= size.width && y + height <= size.height), `${name} is outside the photo`);
}
/** Everything about places on the photo. All of it is optional, and lines from before it have none. */
function places(value: Fields): void {
  optional(value.size, isSize, 'size');
  const size = value.size as RunSize | undefined;
  if (value.at !== undefined) for (const place of list(value.at, 'at')) {
    need(isFields(place) && isWord(place.code), 'a place has no code');
    need(place.box !== undefined || place.value !== undefined, 'a place has neither a box nor a value');
    if (place.box !== undefined) box(place.box, size, 'the box of a place');
    optional(place.value, Number.isFinite, 'the value of a place'); optional(place.limit, Number.isFinite, 'the limit of a place');
  }
  if (value.cleared !== undefined) for (const area of list(value.cleared, 'cleared')) {
    need(isFields(area) && isWord(area.what) && isWord(area.how), 'a cleared area needs what and how');
    box(area.box, size, 'the box of a cleared area');
  }
}

function answer(value: Fields, name: string): void {
  need(isVerdict(value.verdict), `${name}verdict is not one of ${RUN_VERDICTS.join(', ')}`);
  if (value.verdict === 'pass') need(value.code === null && value.reason === null, `${name}a pass has a code or a reason; use notes`);
  else need(isWord(value.code) && isText(value.reason), `${name}${value.verdict} needs a code and a reason`);
}

function photo(value: unknown): void {
  need(isFields(value), 'it is not an object');
  need(isText(value.key), 'key is missing');
  need(isFields(value.source) && isSourcePath(value.source.path), 'source.path is not a relative path');
  need(value.source.sha256 === null || isSha256(value.source.sha256), 'source.sha256 is not a SHA-256 or null');
  need(isSha256(value.settings), 'settings is not a SHA-256');
  answer(value, '');
  for (const output of [...list(value.outputs, 'outputs'), ...value.replaced === undefined ? [] : list(value.replaced, 'replaced')]) {
    need(isFields(output) && isOutputPath(output.path), 'an output path is not a plain relative path');
    need(isSha256(output.sha256), 'an output has no SHA-256');
    optional(output.width, isCount, 'an output width'); optional(output.height, isCount, 'an output height');
    optional(output.role, isText, 'an output role');
    optional(output.placed, place => isFields(place) && [place.scale, place.x, place.y].every(Number.isFinite) && Number(place.scale) > 0, 'where an output is placed');
  }
  need(value.verdict !== 'failed' || (value.outputs as unknown[]).length === 0, 'a failed photo lists outputs');
  need(value.ms === null || isMs(value.ms), 'ms is not a time or null');
  if (value.notes !== undefined) for (const note of list(value.notes, 'notes')) {
    need(isFields(note) && isWord(note.code) && isText(note.reason), 'a note needs a code and a reason');
  }
  places(value);
  optional(value.from, entry => isFields(entry) && isText(entry.runId, 256) && isSha256(entry.sha256), 'from');
  optional(value.question, entry => isFields(entry) && isName(entry.about) && (entry.text === undefined || isText(entry.text)), 'question');
  optional(value.detail, entry => typeof entry === 'string', 'detail');
  if (value.steps !== undefined) for (const step of list(value.steps, 'steps')) {
    need(isFields(step) && isText(step.step), 'a step has no name');
    answer(step, `step ${step.step}: `);
    optional(step.ms, isMs, 'a step time'); optional(step.effect, isWord, 'a step effect');
    cost(step.cost, 'a step cost');
  }
  optional(value.timings, entry => isFields(entry) && Object.values(entry).every(isMs), 'timings');
  cost(value.cost, 'cost');
}

function record(value: unknown): void {
  need(isFields(value), 'it is not an object');
  need(value.contract === RUN_CONTRACT, `contract is not ${RUN_CONTRACT}`);
  for (const name of ['runId', 'tool', 'toolVersion']) need(isText(value[name], 256), `${name} is missing`);
  need(isWord(value.kind), 'kind is missing');
  need(isWord(value.state), 'state is missing');
  need(isTime(value.startedAt), 'startedAt is not a UTC time');
  need(isFields(value.settings) && isSha256(value.settings.sha256), 'settings.sha256 is not a SHA-256');
  const { inputs, totals, exit } = value;
  need(isFields(inputs) && isSha256(inputs.sha256) && isCount(inputs.photos), 'inputs are not valid');
  need(isFields(totals) && RUN_VERDICTS.every(verdict => isCount(totals[verdict])), 'totals are not valid');
  cost(value.cost, 'cost');
  optional(value.problem, entry => isText(entry), 'problem');
  if (value.details !== undefined) need(list(value.details, 'details').every(isOutputPath), 'details holds a path that is not a plain relative path');
  if (value.leftOut !== undefined) for (const item of list(value.leftOut, 'leftOut')) need(isFields(item) && isSourcePath(item.path) && isWord(item.why), 'an item of leftOut needs a relative path and why');
  optional(value.answers, entry => isFields(entry) && Object.entries(entry).every(([name, given]) => isName(name) && isText(given)), 'answers');
  need(exit === null || (isFields(exit) && isCount(exit.code) && isText(exit.meaning)), 'exit is not valid');
  if (value.state === 'finished') {
    const counts = totals as unknown as RunTotals;
    need(isTime(value.finishedAt), 'a finished run has no finishedAt');
    need(inputs.photos > 0 && inputs.photos === totalPhotos(counts), 'a finished run does not have one answer per photo');
    need(exit !== null && exit.code === finishedExitCode(counts), 'exit.code does not agree with the totals');
  } else {
    need(value.finishedAt === null || isTime(value.finishedAt), 'finishedAt is not a UTC time or null');
    // Exit 0 or 2 here would tell a caller that reads only the code that every photo has its answer.
    need(exit === null || (exit.code !== RUN_EXIT.allPass && exit.code !== RUN_EXIT.needsYou), 'an unfinished run says it finished');
  }
}

export const totalPhotos = (totals: RunTotals): number => RUN_VERDICTS.reduce((sum, verdict) => sum + totals[verdict], 0);

/** For a run that finished: 0 when every photo passed, otherwise 2. */
export function finishedExitCode(totals: RunTotals): RunExitCode {
  return totals.look || totals.held || totals.failed ? RUN_EXIT.needsYou : RUN_EXIT.allPass;
}

/** Checks one parsed line. Fields and reason codes it does not know are allowed; a verdict it does not know is not. */
export const checkRunPhoto = (value: unknown): Checked<RunPhoto> => checked<RunPhoto>(value, photo);
export const checkRunRecord = (value: unknown): Checked<RunRecord> => checked<RunRecord>(value, record);

/** What a tool must meet on top, before it writes: codes from the list, on a verdict they fit, and no reserved field. */
export const checkRunPhotoToWrite = (value: unknown): Checked<RunPhoto> => checked<RunPhoto>(value, line => {
  photo(line);
  const { verdict, code, source, notes, steps, at } = line as RunPhoto;
  for (const name of RESERVED_PHOTO_FIELDS) need(!(name in (line as Fields)), `${name} is reserved`);
  need(verdict === 'failed' || source.sha256 !== null, 'a judged photo needs source.sha256');
  for (const entry of [{ verdict, code }, ...steps ?? []]) if (entry.code !== null) {
    const known = runReason(entry.code);
    need(known, `${entry.code} is not in the list of reason codes`);
    need((known.verdicts as readonly RunVerdict[]).includes(entry.verdict), `${entry.code} cannot explain ${entry.verdict}`);
  }
  for (const note of notes ?? []) need(runReason(note.code), `${note.code} is not in the list of reason codes`);
  for (const place of at ?? []) need(place.code === code || notes?.some(note => note.code === place.code), `${place.code} has a place and is no reason of this photo`);
});
export const checkRunRecordToWrite = (value: unknown): Checked<RunRecord> => checked<RunRecord>(value, run => {
  record(run);
  for (const name of RESERVED_RUN_FIELDS) need(!(name in (run as Fields)), `${name} is reserved`);
});
