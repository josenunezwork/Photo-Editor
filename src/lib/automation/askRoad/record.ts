/**
 * The one record of a request while it is worked on: what must be true at the end, every state that was saved on the way, what was
 * found and need not be found again, the form the picture is in now, what it has cost and what may still be used. It is written
 * anew after each step, so a stop, a crash or the next sentence goes on from it. One record is of one photo, or of the few files
 * that make one picture; a set has one for each photo.
 *
 * It holds words and numbers only. Pixels lie beside it by their print (`RecordDesk`), each picture once, however many states show it.
 */
import type { Box, Size } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

/** What a script can read off a finished file; empty where only a look can tell. One finished file must have all of it. */
export interface GoalCheck {
  readonly size?: readonly [number, number];
  /** Width to height, where no size was named. */
  readonly shape?: readonly [number, number];
  readonly name?: string;
  /** '#rrggbb', or 'clear'. */
  readonly ground?: string;
  /** A flat thing lies or stands level. */
  readonly isLevel?: true;
}
/** `away`: something in a photo goes; `thing`: the goods themselves; `picture`: all that is laid out around them; `file`: only its name and kind. */
export const WORKS = ['away', 'thing', 'picture', 'file'] as const;
/** One thing that must be true at the end. Whether it is stands with each state, for a later step may spoil it. */
export interface Goal { readonly what: string; readonly work: (typeof WORKS)[number]; readonly check: GoalCheck; /** Goals of one turn are made in one step, low numbers first. The plan may change: then these do. */ readonly turn: number }
/** `no`: tried or looked at, and not true; `why` is for the person. `yes` without `by`: it was made, and nobody could check it. */
export interface Holds { readonly is: 'open' | 'yes' | 'no'; readonly by?: 'script' | 'look' | 'person'; readonly why?: string }

/** `print`: of its pixels, or of its bytes when it is no picture; `width` and `height` are 0 then. */
export interface SavedFile extends Size { readonly name: string; readonly print: string; /** Where it lay in a given photo, in words for whoever goes on from it. */ readonly lay?: string }
/** A result good enough to go on from, or to give. The first one is the photo as it was given. */
export interface State {
  readonly id: number;
  /** The state it was made from; null for the first. */
  readonly from: number | null;
  readonly files: readonly SavedFile[];
  /** One for each goal, in their order: all of them are checked again in every state. */
  readonly holds: readonly Holds[];
}

/** `thing`: a cut-out; `drawing`: what the image model or the fill made; `outline`: one that was paid for; `place`: where something is; `fact`: anything else that was read or measured. */
export const KEPT = ['thing', 'drawing', 'outline', 'place', 'fact'] as const;
/** Something found once. `key` is made of what it was asked and of the prints of what it was asked about, so another photo of the same name never gets it. */
export interface Kept { readonly key: string; readonly kind: (typeof KEPT)[number]; /** Print of the picture it is about. */ readonly of: string; readonly says: string; readonly at?: Box; readonly file?: SavedFile; readonly usd: number; /** For the part that keeps it, and nobody else reads it. */ readonly data?: unknown }

/** The working picture, when the work is easier in another form than the photo's own. */
export interface Form {
  /** Its name for programs: 'flat', 'near', … */
  readonly name: string;
  /** The state and the file of it that were brought into this form. */
  readonly state: number;
  readonly file: string;
  readonly picture: SavedFile;
  /** What the part that made it needs for the way back; null when there is none, and then it is for finding and measuring only. */
  readonly back: unknown;
}

export const STEPS = ['look', 'work', 'into', 'back', 'return', 'ask', 'finish'] as const;
/** One step of the loop. `return` goes back to an earlier state. */
export interface StepDone {
  readonly kind: (typeof STEPS)[number];
  /** The program, the view, the form or the question. */
  readonly text: string;
  readonly went: 'good' | 'doubtful' | 'failed';
  /** What came of it, in words for whoever takes the next one. */
  readonly said: string;
  /** Numbers of the goals it was to make true. */
  readonly goals: readonly number[];
  /** The state it made. */
  readonly made: number | null;
  readonly spent: Spent;
}
/** `guessUsd`: what may have been paid besides, where no answer said it. */
export interface Spent { /** For pictures: what the person agreed to is counted in this. */ readonly usd: number; readonly guessUsd: number; readonly pictures: number; /** Of models asked in words; 0 where nobody counts them. */ readonly tokens: number; readonly ms: number }
/** What may still be used: the money that was agreed to, steps, and time. */
export interface Left { readonly usd: number; readonly steps: number; readonly ms: number }

export interface AskRecord {
  readonly version: 1;
  readonly wish: string;
  /** What the person said after it about the same files, in order. */
  readonly more: readonly string[];
  readonly goals: readonly Goal[];
  readonly states: readonly State[];
  /** The next step starts from this one, */
  readonly now: number;
  /** and this one is given when no better one comes. */
  readonly best: number;
  readonly kept: readonly Kept[];
  /** Outermost first; empty while it is in the photo's own form. */
  readonly form: readonly Form[];
  readonly steps: readonly StepDone[];
  readonly spent: Spent;
  readonly left: Left;
  /** `part`: not all goals hold, and that was said. */
  readonly end: { readonly is: 'whole' | 'part' | 'none'; readonly say: string } | null;
}

/** Where a record and its pictures are kept. `save` comes after the pictures it names, and replaces the older record in one go. */
export interface RecordDesk<Picture> {
  readonly put: (picture: Picture) => Promise<string>;
  readonly get: (print: string) => Promise<Picture | null>;
  readonly save: (record: AskRecord) => Promise<void>;
}

export const NOTHING_SPENT: Spent = { usd: 0, guessUsd: 0, pictures: 0, tokens: 0, ms: 0 };
const plus = (a: Spent, b: Spent): Spent => ({ usd: a.usd + b.usd, guessUsd: a.guessUsd + b.guessUsd, pictures: a.pictures + b.pictures, tokens: a.tokens + b.tokens, ms: a.ms + b.ms });

export const newRecord = (wish: string, files: readonly SavedFile[], goals: readonly Goal[], left: Left): AskRecord => ({ version: 1, wish, more: [], goals, states: [{ id: 0, from: null, files, holds: goals.map(() => ({ is: 'open' })) }], now: 0, best: 0, kept: [], form: [], steps: [], spent: NOTHING_SPENT, left, end: null });

export function stateOf({ now, states }: AskRecord, id = now): State {
  const state = states.find((one) => one.id === id);
  if (!state) throw new Error(`No state ${id.toString()}`);
  return state;
}
/** Numbers of the goals that do not hold in a state, turn by turn: what is still to be made. */
export function openGoals(record: AskRecord, id = record.now): number[][] {
  const { holds } = stateOf(record, id), open = record.goals.flatMap(({ turn }, n) => (holds[n]!.is === 'yes' ? [] : [{ n, turn }]));
  return [...new Set(open.map(({ turn }) => turn))].sort((a, b) => a - b).map((turn) => open.filter((one) => one.turn === turn).map(({ n }) => n));
}
/** Goals that held in the state it was made from, and do not hold any more. */
export function spoiledBy(record: AskRecord, id = record.now): number[] {
  const { from, holds } = stateOf(record, id);
  return from === null ? [] : stateOf(record, from).holds.flatMap((was, n) => (was.is === 'yes' && holds[n]!.is === 'no' ? [n] : []));
}
export const lastOf = <T>(all: readonly T[], is: (one: T) => boolean): T | undefined => all.filter(is).at(-1);
/** Why a goal does not hold, in words for the person: by whoever checked it, else by the last step that failed at it. */
export const whyNot = (record: AskRecord, goal: number, id = record.now): string => stateOf(record, id).holds[goal]!.why ?? (lastOf(record.steps, ({ goals, went }) => went === 'failed' && goals.includes(goal))?.said || record.goals[goal]!.what);
/** An end that is not whole, given as that: what is missing, and why where somebody knows it. Empty when all is true. */
export function howFar(record: AskRecord, id = record.now): string {
  const { goals } = record, not = openGoals(record, id).flat(), { holds } = stateOf(record, id), whole = (words: string): string => words.trim().replace(/[^.!?]$/u, '$&.');
  // What somebody saw says itself what is missing; of a step that nobody came to, or that failed, the goal does.
  const said = [...not.map((n) => holds[n]!.why ?? goals[n]!.what), ...not.flatMap((n) => (holds[n]!.why || whyNot(record, n, id) === goals[n]!.what ? [] : [whyNot(record, n, id)]))];
  return not.length ? `${(goals.length - not.length).toString()} of ${goals.length.toString()} steps are done. Not done: ${[...new Set(said.map(whole))].join(' ')}` : '';
}
const count = ({ holds }: State, is: Holds['is']): number => holds.filter((one) => one.is === is).length;
/** Above 0 when more holds in the first one, or as much and less is known to be wrong. */
export const aheadBy = (one: State, than: State): number => count(one, 'yes') - count(than, 'yes') || count(than, 'no') - count(one, 'no');

/** A step was taken. What it made becomes the state to go on from; whoever finds it worse goes back with `goneBack`. */
export function withStep(record: AskRecord, { made, ...step }: Omit<StepDone, 'made'> & { readonly made?: Pick<State, 'files' | 'holds'> }): AskRecord {
  const state: State | null = made ? { id: Math.max(...record.states.map(({ id }) => id)) + 1, from: record.now, files: made.files, holds: made.holds } : null, { left, spent } = record;
  return {
    ...record, steps: [...record.steps, { ...step, made: state?.id ?? null }], spent: plus(spent, step.spent),
    left: { usd: Math.max(0, left.usd - step.spent.usd), steps: Math.max(0, left.steps - 1), ms: Math.max(0, left.ms - step.spent.ms) },
    ...(state ? { states: [...record.states, state], now: state.id, best: aheadBy(state, stateOf(record, record.best)) >= 0 ? state.id : record.best } : {}),
  };
}
/** On from an earlier state. The later ones stay, and so does all that was found; a form is of the state that was left. */
export const goneBack = (record: AskRecord, id: number): AskRecord => ({ ...record, now: stateOf(record, id).id, form: record.form.every(({ state }) => state === id) ? record.form : [] });
/** What was found once, by its key: a later word about the same thing takes the place of the earlier one. */
export const withKept = (record: AskRecord, more: readonly Kept[]): AskRecord => ({ ...record, kept: [...record.kept.filter(({ key }) => !more.some((one) => one.key === key)), ...more] });

const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isAll = (value: unknown, is: (one: unknown) => boolean): value is unknown[] => Array.isArray(value) && value.every(is);
const has = (value: unknown, texts: readonly string[], numbers: readonly string[] = []): value is Record<string, unknown> => isRecord(value) && texts.every((key) => isText(value[key])) && numbers.every((key) => isNumber(value[key]));
const isFile = (value: unknown): boolean => has(value, ['name', 'print'], ['width', 'height']), isSpent = (value: unknown): boolean => has(value, [], ['usd', 'guessUsd', 'pictures', 'tokens', 'ms']);
const isOne = (all: readonly string[], value: unknown): boolean => isText(value) && all.includes(value);

/** Null for a record that is damaged or of another version: then the work begins anew. Whether it is of the same wish and the same photos, by their prints, is for the caller to see. */
export function recordIn(text: string): AskRecord | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!has(raw, ['wish'], ['now', 'best']) || raw.version !== 1) return null;
  const { best, end, form, goals, kept, left, more, now, spent, states, steps } = raw;
  if (!isAll(more, isText) || !isAll(goals, (one) => has(one, ['what'], ['turn']) && isOne(WORKS, one.work) && isRecord(one.check))) return null;
  const isHeld = (one: unknown): boolean => isRecord(one) && isOne(['open', 'yes', 'no'], one.is), ids = new Set<unknown>();
  // A state comes from one before it, so that going back always ends at the photo.
  if (!isAll(states, (one) => { const isGood = has(one, [], ['id']) && !ids.has(one.id) && (one.from === null ? !ids.size : ids.has(one.from)) && isAll(one.files, isFile) && isAll(one.holds, isHeld) && one.holds.length === goals.length; if (isGood) ids.add((one as { id: unknown }).id); return isGood; })) return null;
  if (!ids.has(now) || !ids.has(best) || !isSpent(spent) || !has(left, [], ['usd', 'steps', 'ms'])) return null;
  if (!isAll(kept, (one) => has(one, ['key', 'of', 'says'], ['usd']) && isOne(KEPT, one.kind) && (one.file === undefined || isFile(one.file)))) return null;
  if (!isAll(form, (one) => has(one, ['name', 'file']) && ids.has(one.state) && isFile(one.picture) && 'back' in one)) return null;
  if (!isAll(steps, (one) => has(one, ['text', 'said']) && isOne(STEPS, one.kind) && isOne(['good', 'doubtful', 'failed'], one.went) && isAll(one.goals, (n) => isNumber(n) && n < goals.length) && (one.made === null || ids.has(one.made)) && isSpent(one.spent))) return null;
  return end === null || (has(end, ['say']) && isOne(['whole', 'part', 'none'], end.is)) ? raw as unknown as AskRecord : null;
}
/** Every print that a record names: what lies beside it under another one may go. */
export const printsIn = ({ form, kept, states }: AskRecord): Set<string> => new Set([...states.flatMap(({ files }) => files), ...kept.flatMap(({ file }) => file ?? []), ...form.map(({ picture }) => picture)].map(({ print }) => print));
