/**
 * The record of a run, as files. `OUT/run.json` is for whoever reads what came out: what was asked, and a row a photo. `OUT/.ask/` is for the same
 * command to go on from: every row as it was made, whose photos the folder is for, and the lock of the run that writes there now. Rows are only ever
 * added, on the journal and the lock of the folder commands (scripts/catalogue/batchJournal.ts).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { batchDigest, BatchJournal, batchLock, heldClaims } from '../../../scripts/catalogue/batchJournal';
import { countsOf, type Counts, type PhotoRow } from './askHands';
import { Sentence } from './askWords';

export const RUN_FILE = 'run.json', HIDDEN = '.ask';
/** What a run was asked. `what`: the wish, the line, the name of the recipe, or of the layered file. A change of any of it makes its photos anew. */
export interface Asking { readonly word: 'wish' | 'line' | 'run' | 'cards'; readonly what: string; /** Of a recipe: its text as it ran. */ readonly program?: string; readonly knobs: Readonly<Record<string, unknown>>; /** The version of the lines it was written for. */ readonly front: number }
export type Looked = 'code' | 'model';
export interface RunFile { readonly is: 'creative-gates-run'; readonly version: 1; readonly asked: Asking; /** Who looked at the results. */ readonly looked: Looked; readonly photos: readonly PhotoRow[]; readonly sum: Counts & { readonly cents: number; /** Photos of the folder that are not made yet. */ readonly missing: number } }
/** Whose photos an output folder is for. */
interface Bound { readonly is: 'creative-gates-ask'; readonly version: 1; readonly word: Asking['word']; readonly from: string }
interface Kept { readonly row: PhotoRow; /** Of each of its files, as it was written. */ readonly prints: readonly string[] }

export interface AskRecord {
  readonly asked: Asking;
  readonly out: string;
  /** The folder of the photos. */
  readonly from: string;
  /** The row of a photo that was made for this very asking, while what was made of it still lies there as it was written. */
  made(name: string, print: string): Promise<PhotoRow | null>;
  /** `isLasting` false: this Mac failed and not the photo, so the same command tries it again. */
  add(row: PhotoRow, isLasting?: boolean): Promise<void>;
  rows(): PhotoRow[];
  close(): Promise<void>;
}

export const printOf = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
/** '' where the file cannot be opened: what is said of it then counts for that run alone. */
export const printOrNone = (path: string): string => { try { return printOf(path); } catch { return ''; } };
export const printsOf = (folder: string, names: readonly string[]): ReadonlyMap<string, string> => new Map(names.map((name) => [name, printOrNone(join(folder, name))]));
const read = <T,>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; } };
const NOUN = { wish: 'a wish', line: 'a line', run: 'a recipe', cards: 'cards' } as const;
const boundIn = (out: string): Bound | null => { const one = read<Bound>(join(out, HIDDEN, 'asked.json')); return one?.is === 'creative-gates-ask' && one.version === 1 ? one : null; };

/** `names`: the photos of the folder as it is now. Throws where the folder is not this run's to write to. */
export async function openRecord(out: string, given: string, names: readonly string[], asked: Asking, looked: Looked): Promise<AskRecord> {
  const hidden = join(out, HIDDEN), from = realpathSync.native(given), was = boundIn(out), config = batchDigest(asked);
  if (!was && readdirSync(out).some((name) => name !== HIDDEN && name !== '.DS_Store')) throw new Sentence(`${out} holds files that this command did not make, and none of them was changed. Name a new folder after --out.`);
  if (was && (was.word !== asked.word || was.from !== from)) throw new Sentence(`${out} holds another run: ${NOUN[was.word]} over the photos in ${was.from}. Type that again to go on with it, or name a new folder after --out.`);
  mkdirSync(hidden, { recursive: true });
  const [claim] = await heldClaims(hidden);
  if (claim) throw new Sentence(`Another run is writing to ${out} right now. Wait for it, or name another folder after --out. If you are sure that none is, here or on another Mac, delete this file: ${claim.path}`);
  const release = await batchLock(hidden).catch((error: unknown) => { throw new Sentence(`The record in ${out} could not be opened. ${error instanceof Error ? error.message : ''} Name another folder after --out.`, { cause: error }); });
  try {
    if (!was) writeFileSync(join(hidden, 'asked.json'), JSON.stringify({ is: 'creative-gates-ask', version: 1, word: asked.word, from } satisfies Bound, null, 1), { flag: 'wx' });
    const journal = await BatchJournal.read<Kept>(hidden).catch(() => { throw new Sentence(`The record in ${out} cannot be read, and nothing in it was changed. Name a new folder after --out.`); }), order = new Map(names.map((name, at) => [name, at]));
    const rows = (): PhotoRow[] => [...journal.rows()].flatMap(({ configSha256, result }) => (configSha256 === config && result && order.has(result.row.name) ? [result.row] : [])).sort((a, b) => order.get(a.name)! - order.get(b.name)!);
    const write = (): void => {
      const photos = rows(), file: RunFile = { is: 'creative-gates-run', version: 1, asked, looked, photos, sum: { ...countsOf(photos), cents: photos.reduce((sum, { cents }) => sum + cents, 0), missing: names.length - photos.length } }, part = join(hidden, `run.${process.pid.toString()}.new`);
      writeFileSync(part, `${JSON.stringify(file, null, 1)}\n`);
      renameSync(part, join(out, RUN_FILE));
    };
    return {
      asked, out, from, rows,
      async made(name, print) {
        const kept = (await journal.reuse(name, print, config))?.result;
        return kept && kept.row.files.every((file, n) => existsSync(join(out, file)) && printOf(join(out, file)) === kept.prints[n]) ? kept.row : null;
      },
      async add(row, isLasting = true) {
        await journal.append({ key: row.name, inputSha256: row.print, configSha256: config, stage: row.by, status: isLasting && row.print ? 'completed' : 'failed', durationMs: 0, reason: row.why || null, outputs: [], result: { row, prints: row.files.map((file) => printOf(join(out, file))) } });
        write();
      },
      async close() { try { write(); } finally { await release(); } },
    };
  } catch (error) { await release(); throw error; }
}

/** What a run left for whoever reads it, and where its photos lie. */
export function readRun(out: string): { readonly run: RunFile; readonly from: string } {
  const run = read<RunFile>(join(out, RUN_FILE)), bound = boundIn(out);
  if (run?.is !== 'creative-gates-run' || run.version !== 1 || !Array.isArray(run.photos) || !bound) throw new Sentence(`There is no record of a run in ${out}. After --out comes the folder that a run wrote to.`);
  return { run, from: bound.from };
}
