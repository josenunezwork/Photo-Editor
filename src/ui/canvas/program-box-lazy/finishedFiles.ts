/** The files a program finished, whatever became of the program: they stay with the person until they are saved, or thrown away on purpose. */
import { helpersIn, sourcesOf } from '@/lib/automation/programBox/manyNames';
import { nameClash, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import type { Subject } from './whatMayLeave';

/** A few pictures of which none is named after a given one: a program that only looked closer made them for its writer. */
const MOST_LOOKS = 6;

/** One program over some files, as the app saw it: what it made, the file it had in hand as each came, and the files it had come to by the last of them. */
interface Try { readonly made: ProgramBoxResult[]; readonly at: (string | null)[]; readonly moves: ProgramBoxResult[]; readonly looked: Set<string>; done: ReadonlySet<string>; inHand: string | null }
const newTry = (): Try => ({ made: [], at: [], moves: [], looked: new Set(), done: new Set(), inHand: null });

/** Each program of one run, and each new beginning without a bad file, is a try; the one that finished the most counts. */
export class FinishedFiles {
  private best = newTry();
  private now = newTry();
  private readonly finished = new Set<string>();
  private since: string[] = [];

  startTry(): void { this.best = this.most; this.now = newTry(); this.since = []; }
  /** The program asks for this file. */
  comesTo(name: string): void { this.now.inHand = name; this.now.looked.add(name); this.since.push(name); }
  /** What it asked for since this was asked last: what the result that comes now was made of. */
  takeRead(): readonly string[] { const read = this.since; this.since = []; return read; }
  /** `at`: the file it had in hand when this one came. */
  add(result: ProgramBoxResult, at: string | null): void {
    if (result.kind === 'layer') return;
    if (result.kind === 'move') { this.now.moves.push(result); return; }
    this.now.made.push(result); this.now.at.push(at); this.now.done = new Set(this.now.looked);
    if (at !== null) this.finished.add(at);
  }
  /** The program ended by itself and gave no answer: what it saved was for its writer. */
  onlyLooked(): void { this.now = newTry(); }
  get inHand(): string | null { return this.now.inHand; }
  /** Of this try. */
  get count(): number { return this.now.made.length; }
  /** In any try something came of this file: a program that stands still at it later stands still by itself. */
  hasFinished(name: string): boolean { return this.finished.has(name); }
  private get most(): Try { return this.now.made.length > this.best.made.length ? this.now : this.best; }
  get isEmpty(): boolean { return this.most.made.length === 0; }

  /** What a person is shown when the run did not come to its end. Nothing when the program lied about one of them: then it is believed in none, however it ended. */
  forPerson(given: readonly string[]): readonly ProgramBoxResult[] {
    const { made, moves } = this.most, comesFrom = sourcesOf(made.map(({ name }) => name), given);
    if (nameClash(given, [...moves, ...made]) !== null) return [];
    return made.length <= MOST_LOOKS && given.length > 1 && made.every(one => one.kind === 'picture' && comesFrom(one.name) === null) ? [] : made;
  }

  /**
   * The files it had not come to, with which the same program can go on. The app's own record tells them: names alone do not, for
   * “new-1.csv” may come from any file. Only when a program read many first and named its results after them, the names do.
   * `unsure`: it had read them, and nothing tells whether it was done with them.
   */
  notReached(given: readonly string[], program: string): { readonly others: readonly string[]; readonly unsure: readonly string[] } {
    // It goes by the lines of its list, and those that are done stand in it, too.
    if (/\bvariants\s*\(/u.test(program)) return { others: [], unsure: [] };
    const { at, done, made } = this.most, from = sourcesOf(made, given, { anyKind: true });
    // A list or a logo beside photos is no work of its own: the program needs it again.
    const helpers = helpersIn(program, given), helps = (name: string): boolean => helpers.has(name), named = made.map(({ name }) => { const source = from(name); return source === null || helps(source) ? null : source; });
    const byName = new Set(named.filter(name => name !== null)), byHand = new Set(at.filter(name => name !== null));
    const goesByName = byName.size >= byHand.size && named.some((name, index) => name !== null && name !== at[index]);
    const others = given.filter(name => (goesByName ? helps(name) || !byName.has(name) : helps(name) || !done.has(name)));
    return { others: others.every(helps) ? [] : others, unsure: goesByName ? [] : given.filter(name => done.has(name) && !helps(name) && !byHand.has(name) && !byName.has(name)) };
  }
}

/** A file that is not saved, with the given one it is only another name for, and what it was made of. */
export interface UnsavedFile { readonly result: ProgramBoxResult; readonly from: File | null; readonly subject: Subject }

/** Files of a window that went away without a question, because its photo was closed or the app left the place. The next window offers them. */
let leftBehind: readonly UnsavedFile[] = [];
const askFirst = (event: Event): void => { event.preventDefault(); };
let hears: ((files: readonly UnsavedFile[]) => void) | null = null;
export const filesLeftBehind = (): readonly UnsavedFile[] => leftBehind;
/** They belong to no photo or files of the next window, so nothing there takes their place. */
export const leaveBehind = (files: readonly UnsavedFile[]): void => {
  leftBehind = [...new Map(files.map(one => [one.result, { ...one, subject: 'a window before' }])).values()];
  // No window may be open that would ask for them before the app is closed.
  if (leftBehind.length > 0) globalThis.window?.addEventListener('beforeunload', askFirst); else globalThis.window?.removeEventListener('beforeunload', askFirst);
};
/** A window that is gone could not save these to the end. The next one may be open already. */
export function leaveBehindToo(files: readonly UnsavedFile[]): void {
  const before = leftBehind.length;
  leaveBehind([...leftBehind, ...files]);
  hears?.(leftBehind.slice(before));
}
export function hearOfLeftBehind(hear: (files: readonly UnsavedFile[]) => void): () => void { hears = hear; return () => { if (hears === hear) hears = null; }; }
/** A later try over the same photo or files made a file of the same name. The first three of many are only shown: they take the place of nothing. */
export const isReplaced = ({ result, subject }: UnsavedFile, later: { readonly subject: Subject; readonly isFirstThree: boolean; readonly results: readonly ProgramBoxResult[] } | null): boolean => later !== null && !later.isFirstThree && later.subject === subject && later.results.some(({ name }) => name === result.name);
