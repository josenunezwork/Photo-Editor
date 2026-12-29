/**
 * A folder run whose --out holds the results and nothing else: one photo that goes away never costs the others their
 * results, and the same command goes on after a stop. Its journal (`batchContinue.ts`) lies beside --out, in `<out>-run`.
 */
import { mkdir, open, readFile, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, parse } from 'node:path';
import { exists } from '../run/replaced';
import { withContinuedBatch, type BatchContinueOptions, type BatchRun, type BatchSettings } from './batchContinue';
import { batchDigest, batchInput, missing, whoHolds, type BatchJournal } from './batchJournal';
import type { TriagePhoto } from './batchTriage';
import { hash } from './identity';
import { CatalogueUsageError } from './spec';
import { inside, json, outputPath } from './storage';

export const GONE_REASON = 'It is no longer in the folder. It was moved, renamed or deleted while this ran.';
/** For the help of every command that goes on this way. */
export const GOES_ON_HELP = `run the same command again after a stop, or when photos were added, changed or taken out: finished ones are kept. What it needs
for that is in a folder beside --out, named like it with -run at the end. Delete that folder when you are done.
  --resume          Go on although the options are not the same as before; what they change is made again.
  --fresh           Make every photo again. Earlier pictures move to replaced/ in the -run folder; none is deleted.
`;

/** The bytes of a photo, or null when it left the folder after the folder was listed. */
export const readListedPhoto = (path: string): Promise<Buffer | null> => readFile(path).catch((error: unknown) => {
  if (missing(error)) return null;
  throw error;
});

/** Writes a new file, never over another one. When the disk is full, no cut-off picture stays under the photo's name. */
export async function writeWholePhoto(path: string, bytes: Uint8Array): Promise<void> {
  const file = await open(path, 'wx');
  try {
    try { await file.writeFile(bytes); } finally { await file.close(); }
  } catch (error) {
    await unlink(path);
    throw error;
  }
}

/** The real path of --in. */
export async function photoFolder(path: string): Promise<string> {
  const folder = await batchInput(path).catch((error: unknown) => { throw missing(error) ? new CatalogueUsageError(`There is no folder ${path}.`) : error; });
  if (!(await stat(folder)).isDirectory()) throw new CatalogueUsageError(`${path} is a file, not a folder.`);
  return folder;
}

/** What was made of one photo. Only `result` comes back from the journal, as JSON keeps it. */
interface Made<T> {
  readonly result: T;
  /** The picture, by its path in --out. */
  readonly picture?: { readonly file: string; readonly bytes: Uint8Array };
  /** Nothing was settled about the photo: the next run tries it again. */
  readonly again?: boolean;
}
interface Kept { readonly result: unknown; readonly file: string | null; readonly sha256: string | null }

export class FolderRun {
  private readonly met = new Set<string>();
  /** The files placed by this run, by what the disk calls them: "Mug.jpg" and "mug.jpg" are one file on a Mac. */
  private readonly placed = new Set<string>();
  private readonly held: TriagePhoto[] = [];
  constructor(private readonly out: string, private readonly beside: string, private readonly fresh: boolean,
    private readonly journal: BatchJournal<Kept>, private readonly batch: BatchRun) {}

  /** `work` runs only when the photo, its `settings` or its picture in --out is not what an earlier run left. */
  async make<T>(key: string, sha256: string | null, settings: unknown, work: () => Promise<Made<T>>): Promise<{ readonly result: T; readonly reused: boolean }> {
    this.met.add(key);
    const earlier = [...this.journal.rows()].find((row) => row.key === key)?.result, stands = !earlier?.file || await this.isAsMade(earlier);
    let pending: string | undefined, reused = true, broke: unknown;
    const row = await this.journal.run(key, sha256, batchDigest(settings), 'photo', async () => {
      reused = false;
      try {
        const { again = false, picture, result } = await work(), made = picture ? hash(picture.bytes) : null;
        if (picture) {
          pending = join(this.beside, '.batch-pending', randomUUID());
          await writeWholePhoto(pending, picture.bytes);
        }
        const same = earlier?.file === picture?.file && earlier?.sha256 === made;
        if (earlier?.file && stands && !same && !await this.isPlaced(earlier.file)) await this.setAside(earlier.file);
        return { status: again ? 'failed' : 'completed', reason: null, outputs: [],
          result: { result: JSON.parse(JSON.stringify(result)) as T, file: picture?.file ?? null, sha256: made } };
      } catch (error) { broke = error; throw error; }
    }, stands && !this.fresh);
    if (!row.result) throw broke;
    const { file, result } = row.result;
    // The row is written first: a picture in --out that no row knows would stay there for good when its photo leaves the folder.
    if (pending && file) {
      const to = join(this.out, file);
      await mkdir(dirname(to), { recursive: true });
      // The same picture is put in anew, so that it has this photo's spelling and not that of a name before.
      if (await this.isAsMade(row.result)) await unlink(to);
      else if (await exists(to)) await this.setAside(file);
      await rename(pending, to);
    }
    const id = file && await this.idOnDisk(file);
    if (id) this.placed.add(id);
    return { result: result as T, reused };
  }

  /** Counts a photo for the summary, once, whatever was made for it. */
  answered(photo: string, reused: boolean, problem: string | null): void {
    this.batch.record(photo, { reused, retries: 0, failed: null });
    if (problem === null) return;
    this.held.push({ photo, before: photo, status: 'abstained', stage: 'photo', action: 'Held', reasons: [problem], severity: [] });
    // Each time, so that the summary of a stopped run tells them from finished ones too.
    this.batch.judge(this.held);
  }

  /** Writes a report over the one of an earlier run. */
  async report(file: string, text: string): Promise<void> {
    const pending = join(this.beside, '.batch-pending', randomUUID());
    await writeWholePhoto(pending, Buffer.from(text));
    await rename(pending, join(this.out, file));
  }

  async finish(): Promise<void> {
    let moved = 0;
    for (const { key, result } of this.journal.rows()) {
      if (this.met.has(key) || !result?.file || await this.isPlaced(result.file) || !await this.isAsMade(result)) continue;
      await this.setAside(result.file);
      moved += 1;
    }
    if (moved) console.error(`Pictures whose photo is no longer in the folder: ${String(moved)}, moved to ${join(this.beside, 'replaced')}.`);
  }

  private async isAsMade({ file, sha256 }: Kept): Promise<boolean> {
    const bytes = file === null ? null : await readListedPhoto(join(this.out, file));
    return bytes !== null && hash(bytes) === sha256;
  }

  private async idOnDisk(file: string): Promise<string | null> {
    const found = await stat(join(this.out, file), { bigint: true }).catch((error: unknown) => { if (missing(error)) return null; throw error; });
    return found && `${String(found.dev)}:${String(found.ino)}`;
  }

  private async isPlaced(file: string): Promise<boolean> {
    const id = await this.idOnDisk(file);
    return id !== null && this.placed.has(id);
  }

  private async setAside(file: string): Promise<void> {
    const first = join(this.beside, 'replaced', file), { dir, ext, name } = parse(first);
    await mkdir(dir, { recursive: true });
    let to = first;
    for (let copy = 2; await exists(to); copy += 1) to = join(dir, `${name} (${String(copy)})${ext}`);
    await rename(join(this.out, file), to);
  }
}

const NOTES = ['rows.ndjson', 'batch-settings.json', 'batch-run.json'] as const;
const visible = (path: string): Promise<string[]> => readdir(path).then((names) => names.filter((name) => !name.startsWith('.')), (error: unknown) => {
  if (missing(error)) return [];
  throw (error as NodeJS.ErrnoException).code === 'ENOTDIR' ? new CatalogueUsageError(`${path} is a file, not a folder.`) : error;
});

export interface FolderRunPlace { readonly tool: string; /** From `photoFolder`. */ readonly input: string; readonly out: string; readonly settings: BatchSettings; readonly continuing?: BatchContinueOptions | undefined }
export async function withFolderRun<R>({ continuing = {}, input, out, settings, tool }: FolderRunPlace, work: (run: FolderRun) => Promise<R>): Promise<R> {
  const real = await outputPath(out), beside = join(dirname(real), `${basename(real)}-run`), binding = { stage: tool, input }, marker = join(beside, 'batch-run.json');
  for (const folder of [real, beside]) if (inside(folder, input)) throw new CatalogueUsageError(`The photos are in ${folder}, where this run writes. Give another --out.`);
  const empty = (await visible(real)).length === 0, begun = await readListedPhoto(marker);
  if (!begun && !empty) throw new CatalogueUsageError(`${out} is not empty. Nothing is ever written over: give a new folder.`);
  if (!begun && (await visible(beside)).length) throw new CatalogueUsageError(`${beside} holds other files, and this run keeps its notes there. Give another --out.`);
  // The person took the results of another run away, so its notes are about nothing. The marker goes last: until then the next run comes here again.
  if (begun && empty && begun.toString('utf8') !== json(binding) && !(await whoHolds(beside)).length) for (const name of NOTES) await rm(join(beside, name), { force: true });
  await mkdir(real, { recursive: true });
  return withContinuedBatch<Kept, R>(beside, binding, settings, { ...continuing, resume: continuing.resume === true || empty }, async (journal, batch) => {
    const run = new FolderRun(real, beside, continuing.fresh === true, journal, batch), result = await work(run);
    await run.finish();
    return result;
  });
}
