/** What was typed after `npm run ask`: the first word says what to do, and each word takes its own flags. A wish begins with a flag. */
import { parseArgs } from 'node:util';

import { ASK_WAYS, isAskWay, type AskWay } from '@/lib/automation/askWay/askWay';
import { FRONTS, type Front } from '@/lib/automation/programBox/programBox';

import { RUNGS, type Looker, type Rung } from '../pydesk/ladder';
import { GOOGLE_KEY_PLACES, holdsKey, KEY_PLACE } from './askKey';

/** A failure in one plain sentence that says what to do. */
export class Sentence extends Error {}

export function isDiskFull(error: unknown): boolean {
  let cur: unknown = error;
  for (let depth = 0; depth < 5 && cur && typeof cur === 'object'; depth += 1) {
    if ((cur as NodeJS.ErrnoException).code === 'ENOSPC') return true;
    cur = (cur as { readonly cause?: unknown }).cause;
  }
  return false;
}

export const DISK_FULL_SENTENCE = 'There is no room left on this disk to save the work. Free up space, then run it again.';

/** A command that was stopped says itself what is kept; `stopped` is for one that had no time to. */
export function cliFailureLine(error: unknown, isAborted: boolean, stopped: string): string {
  if (isAborted) return error instanceof Sentence && error.message.startsWith('Stopped.') ? error.message : stopped;
  if (isDiskFull(error)) return DISK_FULL_SENTENCE;
  return error instanceof Sentence ? error.message : 'Something went wrong that this command did not expect. Run it again.';
}

/** `mostUsd`: the ceiling the person typed. `yes`: their answer to the one question, typed ahead. */
export interface Paying { readonly way: AskWay | null; readonly mostUsd: number | null; readonly yes: boolean }
/** Left, top, right and bottom, in the picture's own pixels. */
type Spot = readonly [number, number, number, number];
/** A Python program that somebody else wrote: nobody is asked and nothing is spent. `given`: a photo, or a folder of them with what lies beside them; null where the output folder knows it from before. `what`: null for the photos themselves. */
export type OwnAsked =
  | { readonly is: 'program'; readonly does: 'guide'; readonly json: boolean }
  | { readonly is: 'program'; readonly does: 'run'; readonly file: string; readonly given: string | null; readonly out: string; readonly json: boolean }
  | { readonly is: 'program'; readonly does: 'show'; readonly what: string | null; readonly over: string | null; readonly beside: string | null; /** A view of each. */ readonly at: readonly Spot[]; readonly zoom: number | null; readonly given: string | null; readonly out: string; readonly json: boolean };
export type Asked =
  | { readonly is: 'way'; readonly save: AskWay | null }
  | { readonly is: 'help' }
  | ({ readonly is: 'wish'; /** The front of the lines that they are to be written in. */ readonly front: Front; readonly given: string; readonly out: string; readonly wish: string; readonly mend: boolean; readonly keepAs: string | null; readonly project: string | null; readonly json: boolean } & Paying)
  | ({ readonly is: 'python'; /** Photos, and files of words beside them. */ readonly given: string; readonly out: string; readonly wish: string; /** A relay on this computer, for trials. */ readonly relay: string | null; /** What has something written again: only what code is certain of, or a doubt of the last look, too. Null: as is best for the model that writes. */ readonly redo: 'code' | 'look' | null; /** A ladder of models in the place of one (askLadder.ts). `start`: null for by the wish; `looker`: null for default (helium with a Google key or --helium agy, else haiku). */ readonly ladder?: { readonly start: Rung | null; readonly looker: Looker | null; readonly helium?: 'agy' } | null; /** Done by two programs, of which the better result is kept. */ readonly twice?: boolean; /** Explicitly opts in to headless paid completion of hidden `cg.parts` layers via Google (Gemini). */ readonly complete?: boolean; readonly json: boolean } & Paying)
  | OwnAsked
  | { readonly is: 'look'; /** The one that the lines after it are written in: it says how large a photo is shown, and what a place counts. */ readonly front: Front; readonly given: string; readonly outDir: string; readonly json: boolean }
  | { readonly is: 'line'; /** The one that it is written in. */ readonly front: Front; readonly line: string; readonly given: string; readonly out: string; readonly sets: readonly (readonly [knob: string, value: string])[]; readonly json: boolean }
  | { readonly is: 'guide'; readonly front: Front; readonly types: boolean; readonly json: boolean }
  | { readonly is: 'recipes'; readonly project: string | null; readonly given: string | null; readonly json: boolean }
  | { readonly is: 'show'; readonly name: string; readonly project: string | null; readonly given: string | null; readonly json: boolean }
  | { readonly is: 'run'; readonly name: string; /** Null where nothing was said: a recipe has its own. */ readonly front: Front | null; readonly given: string; readonly out: string; readonly project: string | null; readonly sets: readonly (readonly [knob: string, value: string])[]; readonly dryRun: boolean; readonly json: boolean }
  | { readonly is: 'cards'; /** The layered file. */ readonly card: string; readonly list: string; /** The folder that a run wrote to. */ readonly photos: string; readonly out: string; /** Besides its own size. */ readonly sizes: readonly string[]; readonly json: boolean }
  | { readonly is: 'review'; readonly out: string; readonly json: boolean }
  | { readonly is: 'failed'; readonly out: string; readonly json: boolean }
  | ({ readonly is: 'mend'; readonly out: string; readonly only: readonly string[] | null; readonly json: boolean } & Paying)
  | { readonly is: 'keep'; readonly file: string; readonly as: string; readonly project: string; readonly json: boolean };
/** `program` is typed `python`, too: a flag says which of the two is meant. */
export type Word = Exclude<Asked['is'], 'way' | 'help' | 'program'>;

const FLAGS = {
  in: { type: 'string' }, out: { type: 'string' }, 'out-dir': { type: 'string' }, say: { type: 'string' }, with: { type: 'string' }, most: { type: 'string' }, yes: { type: 'boolean' }, mend: { type: 'boolean' },
  'keep-as': { type: 'string' }, project: { type: 'string' }, json: { type: 'boolean' }, types: { type: 'boolean' }, set: { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' }, only: { type: 'string' }, as: { type: 'string' }, front: { type: 'string' },
  relay: { type: 'string' }, redo: { type: 'string' }, twice: { type: 'boolean' }, complete: { type: 'boolean' }, ladder: { type: 'boolean' }, start: { type: 'string' }, looker: { type: 'string' }, helium: { type: 'string' }, list: { type: 'string' }, photos: { type: 'string' }, sizes: { type: 'string' },
  run: { type: 'string' }, show: { type: 'string' }, over: { type: 'string' }, beside: { type: 'string' }, at: { type: 'string', multiple: true }, zoom: { type: 'string' }, guide: { type: 'boolean' },
} as const;
type Flag = keyof typeof FLAGS;
/** Of each word: its flags, how many bare words follow it, and how it is written. */
export const TAKES: Readonly<Record<Word, { readonly flags: readonly Flag[]; readonly words: number; readonly like: string }>> = {
  wish: { flags: ['in', 'out', 'say', 'with', 'most', 'yes', 'mend', 'keep-as', 'project', 'front', 'json'], words: 0, like: 'npm run ask -- --in <photo or folder> --out <new folder> --say "make the background white"' },
  python: { flags: ['in', 'out', 'say', 'with', 'most', 'yes', 'relay', 'redo', 'ladder', 'start', 'looker', 'helium', 'twice', 'complete', 'run', 'show', 'over', 'beside', 'at', 'zoom', 'guide', 'json'], words: 0, like: 'npm run ask -- python --in <photo or folder> --out <new folder> --say "cut the bag out and put its price in a corner"' },
  look: { flags: ['in', 'out-dir', 'front', 'json'], words: 0, like: 'npm run ask -- look --in <photo or folder> --out-dir <folder>' },
  line: { flags: ['in', 'out', 'set', 'front', 'json'], words: 1, like: 'npm run ask -- line "photo.light(0.3)" --in <photo or folder> --out <new folder>' },
  guide: { flags: ['types', 'front', 'json'], words: 0, like: 'npm --silent run ask -- guide' },
  recipes: { flags: ['project', 'in', 'json'], words: 0, like: 'npm run ask -- recipes --project <folder>' },
  show: { flags: ['project', 'in', 'json'], words: 1, like: 'npm run ask -- show <name> --project <folder>' },
  run: { flags: ['in', 'out', 'project', 'set', 'front', 'dry-run', 'json'], words: 1, like: 'npm run ask -- run <name> --in <folder> --out <new folder>' },
  cards: { flags: ['list', 'photos', 'out', 'sizes', 'json'], words: 1, like: 'npm run ask -- cards <card.psd> --list <rows.csv> --photos <folder of a run> --out <new folder>' },
  review: { flags: ['out', 'json'], words: 0, like: 'npm run ask -- review --out <folder of a run>' },
  failed: { flags: ['out', 'json'], words: 0, like: 'npm run ask -- failed --out <folder>' },
  mend: { flags: ['out', 'only', 'with', 'most', 'yes', 'json'], words: 0, like: 'npm run ask -- mend --out <folder>' },
  keep: { flags: ['as', 'project', 'json'], words: 1, like: 'npm run ask -- keep <file> --as <name> --project <folder>' },
};
/** The same word with a program of one's own. */
const OWN_LIKE = {
  guide: 'npm --silent run ask -- python --guide',
  show: 'npm run ask -- python --show <name> --out <folder>',
  run: 'npm run ask -- python --run <program.py> --in <photo or folder> --out <folder>',
} as const;
const WORDS = Object.keys(TAKES).filter((word) => word !== 'wish'), WAYS = ASK_WAYS.join(' or ');
const listed = (flags: readonly Flag[]): string => { const all = flags.map((flag) => `--${flag}`); return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}` : all[0]!; };

/** The words typed are never repeated: one of them may be a key. */
export function askedIn(typed: readonly string[]): Asked {
  const args = typed.filter((arg) => arg !== '--');
  if (args.some(holdsKey)) throw new Sentence(`A key does not belong in a command: npm and your shell have now written it down. Make a new one, put that in ${KEY_PLACE} or ${GOOGLE_KEY_PLACES}, then run this again without it.`);
  const [first, ...rest] = args;
  if (args.length === 1 && (first === 'help' || first === '--help' || first === '-h')) return { is: 'help' };
  if (first === 'way') {
    const [save, ...more] = rest;
    if (more.length || (save !== undefined && !isAskWay(save))) throw new Sentence(`Choose ${WAYS}: npm run ask:way -- plan`);
    return { is: 'way', save: save ?? null };
  }
  const word: Word = first === undefined || first.startsWith('-') ? 'wish' : (WORDS.find((one) => one === first) as Word | undefined) ?? unknownWord();
  const { flags, like, words } = TAKES[word], wrong = (): never => { throw new Sentence(`Something in this command is not known here. ${word === 'wish' ? 'A wish' : `“${word}”`} takes ${listed(flags)}, and never a key: ${like}`); };
  let values: { readonly [name in Flag]?: string | boolean | string[] }, bare: string[];
  // A recipe run is told why it takes nothing that sends or spends, so those are read there, too.
  try { ({ values, positionals: bare } = parseArgs({ args: word === 'wish' ? args : rest, options: Object.fromEntries([...flags, ...(word === 'run' ? PAID : [])].map((flag) => [flag, FLAGS[flag]])), allowPositionals: true })); } catch { return wrong(); }
  if (bare.length !== words) return wrong();
  const text = (flag: Flag): string | null => { const value = values[flag]; return typeof value === 'string' && value.trim() ? value : null; }, need = (flag: Flag): string => text(flag) ?? missing(like), json = values.json === true;
  if (values.with !== undefined && !isAskWay(values.with)) throw new Sentence(`After --with comes ${WAYS}.`);
  const most = values.most === undefined ? null : typeof values.most === 'string' && /^\d+(?:\.\d+)?$/u.test(values.most) && Number(values.most) > 0 ? Number(values.most) : notMoney();
  const paying: Paying = { way: isAskWay(values.with) ? values.with : null, mostUsd: most, yes: values.yes === true };
  const sets = (): (readonly [string, string])[] => (Array.isArray(values.set) ? values.set : []).map((one) => { const at = one.indexOf('='); return at > 0 ? [one.slice(0, at).trim(), one.slice(at + 1)] as const : notKnob(); });
  const saidFront = values.front === undefined ? null : FRONTS.find((one) => one.toString() === values.front) ?? noFront(), front = saidFront ?? 3;
  switch (word) {
    case 'wish': return { is: 'wish', front, given: need('in'), out: need('out'), wish: need('say').trim(), mend: values.mend === true, keepAs: text('keep-as'), project: text('project'), json, ...paying };
    case 'python': if (values.say === undefined || OWN.some((flag) => values[flag] !== undefined)) return ownIn(values, text, like, json); return { is: 'python', given: need('in'), out: need('out'), wish: need('say').trim(), relay: text('relay'), redo: values.redo === undefined ? null : values.redo === 'look' || values.redo === 'code' ? values.redo : noRedo(), ladder: ladderIn(values), twice: twiceIn(values), complete: values.complete === true, json, ...paying };
    case 'look': return { is: 'look', front, given: need('in'), outDir: need('out-dir'), json };
    case 'line': return { is: 'line', front, line: bare[0]!.trim() || missing(like), given: need('in'), out: need('out'), sets: sets(), json };
    case 'guide': return { is: 'guide', front, types: values.types === true, json };
    case 'recipes': return { is: 'recipes', project: text('project'), given: text('in'), json };
    case 'show': return { is: 'show', name: bare[0]!, project: text('project'), given: text('in'), json };
    case 'run': {
      if (PAID.some((flag) => values[flag] !== undefined)) throw new Sentence('A recipe run asks nobody and spends nothing, so it takes no --mend, --yes, --most or --with. What fails is named; then mend it with: npm run ask -- mend --out <folder>');
      return { is: 'run', name: bare[0]!, front: saidFront, given: need('in'), out: need('out'), project: text('project'), sets: sets(), dryRun: values['dry-run'] === true, json };
    }
    case 'cards': return { is: 'cards', card: bare[0]!, list: need('list'), photos: need('photos'), out: need('out'), sizes: text('sizes')?.split(',').map((one) => one.trim()).filter(Boolean) ?? [], json };
    case 'review': return { is: 'review', out: need('out'), json };
    case 'failed': return { is: 'failed', out: need('out'), json };
    case 'mend': return { is: 'mend', out: need('out'), only: text('only')?.split(',').map((name) => name.trim()).filter(Boolean) ?? null, json, ...paying };
    case 'keep': return { is: 'keep', file: bare[0]!, as: need('as'), project: need('project'), json };
  }
}
const PAID: readonly Flag[] = ['mend', 'yes', 'most', 'with'], OWN: readonly Flag[] = ['run', 'show', 'over', 'beside', 'at', 'zoom', 'guide'];
function ownIn(values: { readonly [name in Flag]?: unknown }, text: (flag: Flag) => string | null, wishLike: string, json: boolean): OwnAsked {
  const has = (flag: Flag): boolean => values[flag] !== undefined, verbs = (['say', 'run', 'show', 'guide'] as const).filter(has), [does] = verbs;
  if (verbs.length > 1) throw new Sentence(`Choose one of ${listed(verbs)}. With --say your Claude writes the program, --run runs one of your own, --show looks at what it left, and --guide says how to write one.`);
  const views = (['over', 'beside', 'at', 'zoom'] as const).filter(has), paid = (['with', 'most', 'yes', 'relay', 'redo', 'ladder', 'start', 'looker', 'helium', 'twice', 'complete'] as const).filter(has);
  if (views.length && does !== 'show') throw new Sentence(`What goes with --show is ${listed(views)}: ${OWN_LIKE.show} --at 240,100,400,300 --zoom 4`);
  if (paid.length) throw new Sentence(does ? `A program of your own asks nobody and spends nothing, so it takes no ${listed(paid)}.` : `Something is missing in this command. It goes like this: ${wishLike}`);
  if (does === 'guide') return { is: 'program', does, json };
  const like = does ? OWN_LIKE[does as 'run' | 'show'] : OWN_LIKE.run, need = (flag: Flag): string => text(flag) ?? missing(like), all = { given: text('in'), out: need('out'), json };
  if (does === 'run') return { is: 'program', does, file: need('run'), ...all };
  const at = (Array.isArray(values.at) ? values.at as string[] : []).map((one) => one.split(',').map(Number)), zoom = has('zoom') ? Number(text('zoom')) : null;
  if (!at.every((one): one is number[] & Spot => one.length === 4 && one.every((side) => Number.isFinite(side)) && one[0]! < one[2]! && one[1]! < one[3]!)) throw new Sentence('After --at comes a place in the picture’s own pixels, left, top, right and bottom: --at 240,100,400,300. Say it again for another place.');
  if (zoom !== null && !(zoom > 0 && zoom <= 64)) throw new Sentence('After --zoom comes how many times larger, up to 64: --zoom 4.');
  return { is: 'program', does: 'show', what: does ? need('show').trim() : null, over: text('over'), beside: text('beside'), at, zoom, ...all, ...(does ? {} : { given: need('in') }) };
}
const unknownWord = (): never => { throw new Sentence(`The first word after “ask” says what to do: ${WORDS.join(', ')} or way. A wish has no such word and begins with --in: ${TAKES.wish.like}`); };
/** How each word is written, a line each. */
/** A way of `python --say`, so it stands beside it. */
const LADDER_LIKE = 'npm run ask -- python --in <photo or folder> --out <new folder> --say "<the wish>" --ladder [--start haiku|helium|opus] [--looker haiku|helium] [--helium agy]';
const COMPLETE_LIKE = 'npm run ask -- python --in <photo or folder> --out <new folder> --say "<the wish>" --complete [--most <dollars>]   (parts hidden behind others may be completed by Google’s image model)';
export const helpText = (): string => ['Your wish is my command.', ...Object.entries(TAKES).flatMap(([word, { like }]) => (word === 'python' ? [like, LADDER_LIKE, COMPLETE_LIKE, ...Object.values(OWN_LIKE)] : [like])), 'npm run ask:way -- plan', 'All of it: docs/agents/ask-cli.md'].join('\n');
const missing = (like: string): never => { throw new Sentence(`Something is missing in this command. It goes like this: ${like}`); };
function twiceIn({ ladder, start, twice }: { readonly [name in Flag]?: unknown }): boolean {
  if (twice === true && (ladder === true || start !== undefined)) throw new Sentence('--twice and --ladder are two ways to a better result. Take one of them.');
  return twice === true;
}
/** `--start` alone means the ladder, too, from that model on. */
function ladderIn({ helium, ladder, looker, start, with: way }: { readonly [name in Flag]?: unknown }): { readonly start: Rung | null; readonly looker: Looker | null; readonly helium?: 'agy' } | null {
  if (ladder !== true && start === undefined) {
    if (looker !== undefined) throw new Sentence('--looker goes with --ladder or --start.');
    if (helium !== undefined) throw new Sentence('--helium goes with --ladder or --start.');
    return null;
  }
  if (way !== undefined) throw new Sentence('On the ladder Haiku is asked with your Anthropic API key, Helium with your Google API key (or --helium agy), and Opus over your Claude plan, so it takes no --with.');
  if (start === 'sonnet') throw new Sentence('Helium took Sonnet’s place on the ladder. Use --start helium instead.');
  if (looker === 'sonnet') throw new Sentence('Helium took Sonnet’s place on the ladder. Use --looker helium instead.');
  if (helium !== undefined && helium !== 'agy') throw new Sentence('After --helium comes agy.');
  const from = RUNGS.find((one) => one === start) ?? null;
  if (start !== undefined && !from) throw new Sentence(`After --start comes ${RUNGS.join(', ')}.`);
  const eye = looker === undefined ? null : looker === 'haiku' || looker === 'helium' ? looker : null;
  if (looker !== undefined && !eye) throw new Sentence('After --looker comes haiku or helium.');
  return { start: from, looker: eye, ...(helium === 'agy' ? { helium: 'agy' as const } : {}) };
}
const noRedo = (): never => { throw new Sentence('After --redo comes code or look.'); };
const notMoney = (): never => { throw new Sentence('After --most comes a price in dollars, like --most 0.50.'); };
const noFront = (): never => { throw new Sentence(`After --front comes ${FRONTS.join(' or ')}: the front of the lines, which says what their words are.`); };
const notKnob = (): never => { throw new Sentence('After --set comes a knob and its value, like --set color=#f5f1ea.'); };
