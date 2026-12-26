import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { isRecord } from '@/lib/guards';
import { readRegularMethodFile } from './methodFileIO';
import { assertMethodDestination, openCompletedMethodRun } from './methodRun';

export interface MethodArtifactOptions {
  readonly input: string;
  readonly out?: string;
  readonly runs?: string;
  readonly file: string;
}

async function runFolders(options: MethodArtifactOptions) {
  if (options.out && !options.runs) return [{ folder: '', out: options.out }];
  const runsFile = options.runs;
  if (!runsFile || options.out) throw new Error('Choose one of --out or --runs.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readRegularMethodFile(runsFile, 1024 * 1024));
  if (!hasNoDuplicateJsonKeys(text, 2)) throw new Error('--runs needs a JSON object with unique photo folders.');
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw) || !Object.keys(raw).length) throw new Error('--runs needs at least one photo folder and run directory.');
  const seen = new Set<string>();
  return Object.entries(raw).sort(([a], [b]) => a < b ? -1 : 1).map(([folder, path]) => {
    if (!/^[a-z\d][a-z\d_-]{0,79}$/iu.test(folder) || typeof path !== 'string' || !path.trim() || path.includes('\0')) {
      throw new Error('--runs keys must be direct photo folder names and values must be run directory paths.');
    }
    const key = folder.toLowerCase();
    if (seen.has(key)) throw new Error('--runs photo folder names must also be distinct without case.');
    seen.add(key);
    return { folder, out: resolve(dirname(runsFile), path) };
  });
}

export async function openMethodArtifactInput(options: MethodArtifactOptions, ...endings: readonly [string, ...string[]]) {
  if (!endings.some(ending => options.file.toLowerCase().endsWith(ending))) throw new Error(`--file must end in ${endings[0]}.`);
  const requested = resolve(options.file);
  const file = join(await realpath(dirname(requested)), basename(requested));
  const input = await realpath(options.input);
  if (!(await lstat(options.input)).isDirectory()) throw new Error('Input must be a regular directory.');
  assertMethodDestination(input, file);
  const existing = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) throw new Error('Choose a new --file path. Existing files are never overwritten.');

  const methods = [];
  const photos = [];
  let written = 0;
  for (const { folder, out } of await runFolders(options)) {
    const destination = await realpath(out);
    assertMethodDestination(destination, file);
    assertMethodDestination(input, destination);
    const run = await openCompletedMethodRun({ input: join(input, folder), out });
    methods.push({ folder, methodDigest: run.methodDigest });
    for (const row of run.rows) photos.push({ source: join(folder, row.source), row, run });
    written += run.written;
  }
  return {
    file, written, needsCheck: photos.length - written, photos,
    binding: options.runs ? { methods } : { methodDigest: methods[0]!.methodDigest },
  };
}
