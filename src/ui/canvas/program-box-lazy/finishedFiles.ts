/** The files a program finished, whatever became of the program: they stay with the person until they are saved, or thrown away on purpose. */
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { sourcesOf } from '@/lib/automation/programBox/manyNames';

import type { Subject } from './whatMayLeave';

/** A few pictures of which none is named after a given one: a program that only looked closer made them for its writer. */
const MOST_LOOKS = 6;

/** Each program of one run, and each new beginning without a bad file, is a try; the one that finished the most counts. */
export class FinishedFiles {
  private best: readonly ProgramBoxResult[] = [];
  private now: ProgramBoxResult[] = [];

  startTry(): void { this.best = this.most(); this.now = []; }
  add(result: ProgramBoxResult): void { if (result.kind !== 'layer' && result.kind !== 'move') this.now.push(result); }
  /** The program ended by itself and gave no answer: what it saved was for its writer. */
  onlyLooked(): void { this.now = []; }
  get count(): number { return this.now.length; }
  most(): readonly ProgramBoxResult[] { return this.now.length > this.best.length ? this.now : this.best; }
  /** What a person is shown when the run did not come to its end. */
  forPerson(given: readonly string[]): readonly ProgramBoxResult[] {
    const all = this.most(), comesFrom = sourcesOf(all.map(({ name }) => name), given);
    return all.length <= MOST_LOOKS && given.length > 1 && all.every(one => one.kind === 'picture' && comesFrom(one.name) === null) ? [] : all;
  }
}

/** A file that is not saved, with the given one it is only another name for, and what it was made of. */
export interface UnsavedFile { readonly result: ProgramBoxResult; readonly from: File | null; readonly subject: Subject }

/** Files of a window that went away without a question, because its photo was closed or the app left the place. The next window offers them. */
let leftBehind: readonly UnsavedFile[] = [];
export const filesLeftBehind = (): readonly UnsavedFile[] => leftBehind;
/** They belong to no photo or files of the next window, so nothing there takes their place. */
export const leaveBehind = (files: readonly UnsavedFile[]): void => { leftBehind = [...new Map(files.map(one => [one.result, { ...one, subject: 'a window before' }])).values()]; };
/** A later try over the same photo or files made a file of the same name. */
export const isReplaced = ({ result, subject }: UnsavedFile, later: { readonly subject: Subject; readonly results: readonly ProgramBoxResult[] } | null): boolean => later !== null && later.subject === subject && later.results.some(({ name }) => name === result.name);
