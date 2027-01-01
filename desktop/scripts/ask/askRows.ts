/** What a run made, photo by photo: its results are saved under names that were free, and each photo gets its row in the record. */
import { neverSaved } from '@/lib/automation/askRoad/neverSaved';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import { withoutKeptNames } from '@/lib/automation/programBox/keptShelf';
import type { ProgramBoxOutcome, ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';

import { saveResults, type Given } from './askFiles';
import { countsOf, countsText, type Counts, type PhotoRow, type Told } from './askHands';
import type { AskRecord } from './askRecord';

export interface Came {
  /** What goes out. Nothing of it is saved for a photo that has its row already. */
  readonly results: readonly ProgramBoxResult[];
  /** Why a photo is to be looked at, by the names of what was made of it; '' when nothing stands out. */
  readonly doubt: (photo: string, made: readonly string[]) => string;
  /** Why nothing was made of a photo; `NOTHING` where the program says nothing of it. */
  readonly none: (photo: string) => string;
  /** What names no photo. Nobody knows whose it is, so each of them is to look at; it is told once. */
  readonly unnamed?: string;
  readonly by: PhotoRow['by'];
  /** The photos that the program asked for: one of them may be in a picture that was made of several, or have lent its ground to another one. Without it all of them. */
  readonly read?: ReadonlySet<string>;
  /** Where code found what `doubt` says. */
  readonly marks?: PhotoRow['marks'];
  /** What the whole of it cost; it is laid on the photos evenly. */
  readonly usd?: number;
  /** False: what was left was left for want of something on this Mac, so the same command tries it again. */
  readonly lasts?: () => boolean;
  /** Nobody had finished checking it when it was stopped: it is there for the person, and the same command goes on with it. */
  readonly isCutOff?: boolean;
}

/** Why nothing was made of a photo where nothing was to be made of it: the line did what it says, so this is no failure. */
export const ASIDE = { words: 'The line answered in words and made no picture.', kept: 'The line only kept something for the next one, and that made no picture.' } as const;
/** Why nothing was made of a photo where nobody knows more. */
export const NOTHING = 'Nothing was made of it.';
const NO_FAILURE: ReadonlySet<string> = new Set(Object.values(ASIDE));
/** It says that it is done, and nobody has anything of it. */
export const UNSAVED = 'It drew a picture and did not save it: let the line end with .save(), or call savePicture.';
/** What a line that saved nothing says to the person, or prints because it was asked to; '' where it does neither. What the kit doubts is no answer. */
export function inWords(program: string, outcome: ProgramBoxOutcome): string {
  const { answer, printed, results } = outcome;
  if ((answer && answer.did !== 'done') || neverSaved(program, outcome)) return '';
  const lines = /\bconsole\s*\.\s*log\b/u.test(program) ? printed.split('\n').filter((line) => line.trim() && !line.startsWith(CAREFUL)) : [];
  return withoutKeptNames(results).length ? '' : [answer?.say ?? '', ...lines].filter(Boolean).join('\n');
}
export const isAside = ({ state, why }: Pick<PhotoRow, 'state' | 'why'>): boolean => state === 'left' && NO_FAILURE.has(why);

/** `todo`: the photos without a row; `prints`: of each photo's bytes. Gives the files that no row names. */
export async function keepRows(record: AskRecord, given: Given, todo: readonly string[], prints: ReadonlyMap<string, string>, { by, doubt, isCutOff = false, lasts = () => true, marks, none, read, results, unnamed = '', usd = 0 }: Came, desk: string): Promise<string[]> {
  const from = sourcesOf(results, given.names, { anyKind: true }), sourceOf = (one: ProgramBoxResult): string | null => (one.kind === 'move' ? one.from : from(one.name));
  const saved = await saveResults(results.filter((one) => { const source = sourceOf(one); return source === null || todo.includes(source); }), given.folder, record.out, desk), cents = Math.ceil(usd * 100 / Math.max(1, todo.length) - 1e-6);
  const pictures = saved.filter(({ of }) => of.kind === 'picture' || of.kind === 'photoshop'), ofSeveral = pictures.filter(({ of }) => sourceOf(of) === null), told = new Set<string>();
  const isIn = (name: string): boolean => !saved.some(({ of }) => sourceOf(of) === name) && none(name) === NOTHING && read?.has(name) !== false;
  // What is wrong with one thing in a picture is wrong with the picture, whoever else is in it.
  const doubtOfSeveral = (): string => { const all = [...new Set([...todo.filter(isIn).map((name) => doubt(name, ofSeveral.map(({ of }) => of.name))), unnamed])]; return all.filter((one) => one && !all.some((other) => other !== one && other.includes(one))).join(' '); };
  for (const name of todo) {
    const own = saved.filter(({ of }) => sourceOf(of) === name), isShared = isIn(name), mine = isShared ? ofSeveral : own, isLent = isShared && !mine.length && pictures.length > 0;
    const why = mine.length ? (isShared ? doubtOfSeveral() : [doubt(name, mine.map(({ of }) => of.name)), unnamed].filter(Boolean).join(' ')) : isLent ? `It was used for ${pictures.map(({ name: file }) => file).join(', ')}.` : none(name);
    for (const { name: file } of mine) told.add(file);
    await record.add({ is: 'photo', name, print: prints.get(name)!, state: isLent ? 'good' : mine.length ? (why ? 'check' : 'good') : 'left', why, by, cents, files: mine.map(({ name: file }) => file), ...(why && marks?.length ? { marks } : {}), ...(own.length && unnamed ? { unnamed } : {}) }, !isCutOff && (mine.length > 0 || isLent || lasts()));
  }
  return saved.flatMap(({ name }) => (told.has(name) ? [] : [name]));
}

/** What a row says of what was left: a card was not made, and of a photo that a person said no to a picture lies there. */
export const leftAs = ({ files, is }: Pick<PhotoRow, 'files' | 'is'>): string => (is === 'card' ? 'not made' : files.length ? `left, and ${files.join(', ')} is not to be used` : 'left as it was');
/** Why, without what names no photo: that is told once for all of them. */
export const ownWhy = ({ unnamed, why }: Pick<PhotoRow, 'unnamed' | 'why'>): string => (unnamed && why.endsWith(unnamed) ? why.slice(0, -unnamed.length).trim() : why);
export function tellUnnamed(rows: readonly PhotoRow[], { say }: Told): void {
  const open = rows.filter(({ state }) => state === 'check');
  for (const why of new Set(open.flatMap(({ unnamed }) => unnamed ?? []))) say(`Look at ${open.filter((one) => one.unnamed === why).flatMap(({ files }) => files).join(', ')}, for this does not say which of them it is about: ${why}`);
}
/** The rows and their sum, told; what it comes to decides how the command ends. */
export function tellRows(rows: readonly PhotoRow[], { row, say }: Told, word: string, out: string, more: { readonly looked?: 'code' | 'model' } & Readonly<Record<string, unknown>> = {}): Counts {
  const aside = rows.filter(isAside), isAllAside = rows.length > 0 && aside.length === rows.length, all = countsOf(rows), counts = { ...all, left: all.left - aside.length }, cents = rows.reduce((sum, one) => sum + one.cents, 0);
  const said = new Set<string>();
  for (const one of rows) {
    row(one);
    if (one.state === 'good' && one.why) say(`${one.name}: ${one.why}`);
    // A picture of several photos is in the row of each of them, and told once.
    if (one.state === 'check') { const own = ownWhy(one), line = `Look at ${one.files.join(', ')}: ${own}`; if (own && !said.has(line)) say(line); said.add(line); }
    if (one.state === 'left' && !isAside(one)) say(one.is === 'card' || one.files.length ? `${one.name}: ${leftAs(one)}. ${one.why}` : `Left as it was: ${one.name}. ${one.why}`);
  }
  tellUnnamed(rows, { row, say });
  say(isAllAside ? `${rows[0]!.why} The photos are as they were, as they were to be.` : `${aside[0] ? `${aside[0].why} ` : ''}${countsText(counts)}.${more.looked === 'code' && counts.good ? ' Good is what code found nothing against: nobody has looked at it.' : ''}${counts.check + counts.left ? ` What these are, and why: npm run ask -- failed --out ${out}` : ''}`);
  row({ is: 'sum', word, ...counts, cents, out, ...more });
  return counts;
}
