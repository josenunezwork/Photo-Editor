/** What was typed after `npm run ask`: the first word says what to do, and each word takes its own flags. A wish begins with a flag. */
import { parseArgs } from 'node:util';

import { ASK_WAYS, isAskWay, type AskWay } from '@/lib/automation/askWay/askWay';
import { FRONTS, type Front } from '@/lib/automation/programBox/programBox';

import { holdsKey, KEY_PLACE } from './askKey';

/** A failure in one plain sentence that says what to do. */
export class Sentence extends Error {}

/** `mostUsd`: the ceiling the person typed. `yes`: their answer to the one question, typed ahead. */
export interface Paying { readonly way: AskWay | null; readonly mostUsd: number | null; readonly yes: boolean }
export type Asked =
  | { readonly is: 'way'; readonly save: AskWay | null }
  | { readonly is: 'help' }
  | ({ readonly is: 'wish'; /** The front of the lines that they are to be written in. */ readonly front: Front; readonly given: string; readonly out: string; readonly wish: string; readonly mend: boolean; readonly keepAs: string | null; readonly project: string | null; readonly json: boolean } & Paying)
  | ({ readonly is: 'python'; /** Photos, and files of words beside them. */ readonly given: string; readonly out: string; readonly wish: string; /** A relay on this computer, for trials. */ readonly relay: string | null; /** What has something written again: only what code is certain of, or a doubt of the last look, too. Null: as is best for the model that writes. */ readonly redo: 'code' | 'look' | null; readonly json: boolean } & Paying)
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
export type Word = Exclude<Asked['is'], 'way' | 'help'>;

const FLAGS = {
  in: { type: 'string' }, out: { type: 'string' }, 'out-dir': { type: 'string' }, say: { type: 'string' }, with: { type: 'string' }, most: { type: 'string' }, yes: { type: 'boolean' }, mend: { type: 'boolean' },
  'keep-as': { type: 'string' }, project: { type: 'string' }, json: { type: 'boolean' }, types: { type: 'boolean' }, set: { type: 'string', multiple: true }, 'dry-run': { type: 'boolean' }, only: { type: 'string' }, as: { type: 'string' }, front: { type: 'string' },
  relay: { type: 'string' }, redo: { type: 'string' }, list: { type: 'string' }, photos: { type: 'string' }, sizes: { type: 'string' },
} as const;
type Flag = keyof typeof FLAGS;
/** Of each word: its flags, how many bare words follow it, and how it is written. */
export const TAKES: Readonly<Record<Word, { readonly flags: readonly Flag[]; readonly words: number; readonly like: string }>> = {
  wish: { flags: ['in', 'out', 'say', 'with', 'most', 'yes', 'mend', 'keep-as', 'project', 'front', 'json'], words: 0, like: 'npm run ask -- --in <photo or folder> --out <new folder> --say "make the background white"' },
  python: { flags: ['in', 'out', 'say', 'with', 'most', 'yes', 'relay', 'redo', 'json'], words: 0, like: 'npm run ask -- python --in <photo or folder> --out <new folder> --say "cut the bag out and put its price in a corner"' },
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
const WORDS = Object.keys(TAKES).filter((word) => word !== 'wish'), WAYS = ASK_WAYS.join(' or ');
const listed = (flags: readonly Flag[]): string => { const all = flags.map((flag) => `--${flag}`); return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}` : all[0]!; };

/** The words typed are never repeated: one of them may be a key. */
export function askedIn(typed: readonly string[]): Asked {
  const args = typed.filter((arg) => arg !== '--');
  if (args.some(holdsKey)) throw new Sentence(`A key does not belong in a command: npm and your shell have now written it down. Make a new one in the Claude Console, put that in ${KEY_PLACE}, then run this again without it.`);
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
    case 'python': return { is: 'python', given: need('in'), out: need('out'), wish: need('say').trim(), relay: text('relay'), redo: values.redo === undefined ? null : values.redo === 'look' || values.redo === 'code' ? values.redo : noRedo(), json, ...paying };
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
const PAID: readonly Flag[] = ['mend', 'yes', 'most', 'with'];
const unknownWord = (): never => { throw new Sentence(`The first word after “ask” says what to do: ${WORDS.join(', ')} or way. A wish has no such word and begins with --in: ${TAKES.wish.like}`); };
/** How each word is written, a line each. */
export const helpText = (): string => [...Object.values(TAKES).map(({ like }) => like), 'npm run ask:way -- plan', 'All of it: docs/agents/ask-cli.md'].join('\n');
const missing = (like: string): never => { throw new Sentence(`Something is missing in this command. It goes like this: ${like}`); };
const noRedo = (): never => { throw new Sentence('After --redo comes code or look.'); };
const notMoney = (): never => { throw new Sentence('After --most comes a price in dollars, like --most 0.50.'); };
const noFront = (): never => { throw new Sentence(`After --front comes ${FRONTS.join(' or ')}: the front of the lines, which says what their words are.`); };
const notKnob = (): never => { throw new Sentence('After --set comes a knob and its value, like --set color=#f5f1ea.'); };
