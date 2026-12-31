/** What a run made, photo by photo: its results are saved under names that were free, and each photo gets its row in the record. */
import { sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

import { saveResults, type Given } from './askFiles';
import { countsOf, countsText, type Counts, type PhotoRow, type Told } from './askHands';
import type { AskRecord } from './askRecord';

export interface Came {
  /** What goes out. Nothing of it is saved for a photo that has its row already. */
  readonly results: readonly ProgramBoxResult[];
  /** Why a photo is to be looked at, by the names of what was made of it; '' when nothing stands out. */
  readonly doubt: (photo: string, made: readonly string[]) => string;
  /** Why nothing was made of a photo. */
  readonly none: (photo: string) => string;
  readonly by: PhotoRow['by'];
  /** What the whole of it cost; it is laid on the photos evenly. */
  readonly usd?: number;
  /** False: what was left was left for want of something on this Mac, so the same command tries it again. */
  readonly lasts?: () => boolean;
}

/** `todo`: the photos without a row; `prints`: of each photo's bytes. Gives the files that are of no single photo. */
export async function keepRows(record: AskRecord, given: Given, todo: readonly string[], prints: ReadonlyMap<string, string>, { by, doubt, lasts = () => true, none, results, usd = 0 }: Came, desk: string): Promise<string[]> {
  const from = sourcesOf(results, given.names, { anyKind: true }), sourceOf = (one: ProgramBoxResult): string | null => (one.kind === 'move' ? one.from : from(one.name));
  const saved = await saveResults(results.filter((one) => { const source = sourceOf(one); return source === null || todo.includes(source); }), given.folder, record.out, desk), cents = Math.ceil(usd * 100 / Math.max(1, todo.length) - 1e-6);
  for (const name of todo) {
    const mine = saved.filter(({ of }) => sourceOf(of) === name), why = mine.length ? doubt(name, mine.map(({ of }) => of.name)) : none(name);
    await record.add({ is: 'photo', name, print: prints.get(name)!, state: mine.length ? (why ? 'check' : 'good') : 'left', why, by, cents, files: mine.map(({ name: file }) => file) }, mine.length > 0 || lasts());
  }
  return saved.filter(({ of }) => sourceOf(of) === null).map(({ name }) => name);
}

/** The rows and their sum, told; what it comes to decides how the command ends. */
export function tellRows(rows: readonly PhotoRow[], { row, say }: Told, word: string, out: string, more: { readonly looked?: 'code' | 'model' } & Readonly<Record<string, unknown>> = {}): Counts {
  const counts = countsOf(rows), cents = rows.reduce((sum, one) => sum + one.cents, 0);
  for (const one of rows) {
    row(one);
    if (one.state === 'check') say(`Look at ${one.files.join(', ')}: ${one.why}`);
    if (one.state === 'left') say(`Left as it was: ${one.name}. ${one.why}`);
  }
  say(`${countsText(counts)}.${more.looked === 'code' && counts.good ? ' Good is what code found nothing against: nobody has looked at it.' : ''}${counts.check + counts.left ? ` What these are, and why: npm run ask -- failed --out ${out}` : ''}`);
  row({ is: 'sum', word, ...counts, cents, out, ...more });
  return counts;
}
