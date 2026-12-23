/**
 * `run-v1/request.json`: the command as it was given, so that a person or a later command can ask for the same again. It is a
 * file of its own because it holds full paths of this computer, which the record leaves out on purpose.
 */
import { createHash } from 'node:crypto';
import { readdir, realpath, unlink } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';

import { RUN_FOLDER, type RunRecord } from '@/lib/run/contract';
import { batchRead, batchWrite, missing } from '../catalogue/batchJournal';
import { directory, json } from '../catalogue/storage';
import { givenCommand } from './exitCodes';
import { EARLIER_FOLDER, REQUEST_FILE } from './runFolder';

export interface RunRequest {
  readonly schema: 'run-request-v1';
  /** The run it asked for. With another `runId` than the one in `run.json` it says nothing about that run. */
  readonly runId: string;
  readonly tool: string;
  /** `npm run <script> -- <args>` in this repository asks for the same again. Paths in `args` are full. */
  readonly script: string;
  readonly args: readonly string[];
  /** Where the command was given. */
  readonly cwd: string;
  /** The folder of originals. */
  readonly input: string | null;
  readonly out: string;
  /** The small files the command read, as they were when the run started. */
  readonly files: readonly {
    readonly option: string;
    readonly path: string;
    /** Null when it could not be read again. */
    readonly sha256: string | null;
    /** Relative to `run-v1/`. Null for a file too large to copy. */
    readonly copy: string | null;
  }[];
  readonly answers?: RunRecord['answers'];
}

const COPIES = 'request', COPY_MAX_BYTES = 8 * 1024 * 1024;

/** How a value reads with full paths, and which of them are files to copy. An option that is not listed is kept as it was typed. */
type Reading = (value: string, cwd: string) => { readonly value: string; readonly files?: readonly string[] };
const place: Reading = (value, cwd) => ({ value: resolve(cwd, value) });
const file: Reading = (value, cwd) => ({ value: resolve(cwd, value), files: [resolve(cwd, value)] });
const program: Reading = (value, cwd) => ({ value: value.includes(sep) ? resolve(cwd, value) : value });
/** Paths in the list itself are relative to the input folder. */
const photoList: Reading = (value, cwd) => {
  if (!value.startsWith('@')) return { value };
  const read = file(value.slice(1), cwd);
  return { ...read, value: '@' + read.value };
};
const profiles: Reading = (value, cwd) => {
  const entries = value.split(',').map(entry => entry.trim()), isFile = (entry: string) => entry.toLowerCase().endsWith('.json');
  return { value: entries.map(entry => isFile(entry) ? resolve(cwd, entry) : entry).join(','), files: entries.filter(isFile).map(entry => resolve(cwd, entry)) };
};
const OPTIONS: ReadonlyMap<string, Reading> = new Map(Object.entries({
  '--in': place, '--input': place, '--out': place, '--mask-dir': place, '--mattes': place, '--proof-sheet': place, '--save-brand-marks': place,
  '--sam31-checkpoint': place, '--sam31-code-root': place, '--sam31-python': program,
  '--method': file, '--report': file, '--hero': file, '--comparable-views': file, '--prompt-map': file, '--subject-map': file,
  '--brand-marks': (value, cwd) => value === 'auto' || value === 'off' ? { value } : file(value, cwd),
  '--sources': photoList, '--witness-sources': photoList, '--profile': profiles,
} satisfies Record<string, Reading>));

interface ReadArgs { readonly args: string[]; readonly files: { option: string; path: string }[]; readonly values: Map<string, string> }
function readArgs(given: readonly string[], cwd: string): ReadArgs {
  const args: string[] = [], files: { option: string; path: string }[] = [], values = new Map<string, string>();
  for (let index = 0; index < given.length; index++) {
    const token = given[index]!, equals = token.startsWith('--') ? token.indexOf('=') : -1;
    const option = equals < 0 ? token : token.slice(0, equals), reading = OPTIONS.get(option);
    const raw = equals < 0 ? given[index + 1] : token.slice(equals + 1);
    if (!reading || raw === undefined) { args.push(token); continue; }
    const { value, files: read = [] } = reading(raw, cwd);
    if (equals < 0) { args.push(option, value); index++; } else args.push(`${option}=${value}`);
    values.set(option, value);
    files.push(...read.map(path => ({ option, path })));
  }
  return { args, files, values };
}

/** Keys as the services write them, and a password inside an address. No option takes one, so this is a mistake in typing. */
const SECRET = /\b(?:sk-[\w-]{16,}|AIza[\w-]{30,}|gh[a-z]_\w{20,}|xox[a-z]-[\w-]{10,}|AKIA[0-9A-Z]{16}\b)|\bBearer\s+\S{8,}|:\/\/[^\s/:@]+:[^\s/@]+@/u;

async function copied(root: string, { option, path }: { option: string; path: string }): Promise<RunRequest['files'][number]> {
  const bytes = await realpath(path).then(real => batchRead(real)).catch(() => null);
  if (!bytes) return { option, path, sha256: null, copy: null };
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length > COPY_MAX_BYTES) return { option, path, sha256, copy: null };
  // Named by content: a file that changed between two runs gets a second copy, and the first run's request keeps its own.
  const copy = `${COPIES}/${sha256.slice(0, 16)}-${basename(path).replace(/[^\w.-]+/gu, '_').slice(-80)}`;
  await directory(join(root, COPIES));
  await batchWrite(root, copy, bytes);
  return { option, path, sha256, copy };
}

/** Removes copies that no request here names any more: each run may read a report of several megabytes. */
async function dropUnusedCopies(root: string): Promise<void> {
  const copies = (await readdir(join(root, COPIES)).catch(() => [])).filter(name => /^[0-9a-f]{16}-/u.test(name));
  if (!copies.length) return;
  const earlier = await readdir(join(root, EARLIER_FOLDER)).catch(() => []), requests: string[] = [];
  for (const folder of ['.', ...earlier.map(name => join(EARLIER_FOLDER, name))]) {
    // One that is there and cannot be read may name any of them.
    try { requests.push((await batchRead(join(root, folder, REQUEST_FILE))).toString('utf8')); } catch (error) { if (!missing(error)) return; }
  }
  for (const name of copies) if (!requests.some(text => text.includes(`${COPIES}/${name}"`))) await unlink(join(root, COPIES, name));
}

/**
 * Saves the command behind the run that was just opened in `out`. Without one, for a run that other code started, an earlier
 * request is taken away: the copy beside its own record stays.
 */
export async function saveRequest(out: string, run: { readonly runId: string; readonly tool: string; readonly input?: string; readonly answers?: RunRecord['answers'] }): Promise<void> {
  const folder = await realpath(out), root = join(folder, RUN_FOLDER), given = givenCommand();
  const { args, files: named, values } = given ? readArgs(given.args, given.cwd) : { args: [], files: [], values: new Map<string, string>() };
  const asked = values.get('--out') ?? null, ours = given !== null && asked !== null && await realpath(asked).catch(() => null) === folder;
  const secret = ours && given.args.some(arg => SECRET.test(arg));
  if (!ours || secret) {
    await unlink(join(root, REQUEST_FILE)).catch((error: unknown) => { if (!missing(error)) throw error; });
    if (secret) throw new Error('it holds what looks like a key or a password');
    return;
  }
  const files: RunRequest['files'][number][] = [];
  for (const item of named) files.push(await copied(root, item));
  await batchWrite(root, REQUEST_FILE, json({
    schema: 'run-request-v1', runId: run.runId, tool: run.tool, script: run.tool.split(' ')[0]!, args, cwd: given.cwd,
    input: run.input ?? values.get('--in') ?? values.get('--input') ?? null, out: asked, files, ...(run.answers ? { answers: run.answers } : {}),
  } satisfies RunRequest));
  await dropUnusedCopies(root);
}
