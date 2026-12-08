/**
 * Orchestrator only. Run in the private qualification checkout against its single canonical pack.
 * The process emits only family aggregates. Git worktrees share one use ledger.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { isEntryModule } from '../lib/isEntryModule';

const revisionFormat = /^[a-f0-9]{40}$/;
const families = ['text', 'logo', 'badge', 'sticker', 'caption', 'engraving', 'sham'] as const;
const here = dirname(fileURLToPath(import.meta.url));
type Family = typeof families[number];
type Box = readonly [number, number, number, number];

interface QualificationCase {
  readonly family: Family;
  readonly clean: string;
  readonly marked: string;
  readonly box: Box;
}

interface Measurement {
  readonly truthError: number;
  readonly exteriorWrites: number;
  readonly forbiddenWrites: number;
  readonly alphaWrites: number;
}

type Score = { readonly main: Measurement; readonly candidate: Measurement };

function parsePack(value: unknown): QualificationCase[] {
  if (typeof value !== 'object' || value === null || !('version' in value) || value.version !== 1 ||
      !('cases' in value) || !Array.isArray(value.cases) || value.cases.length < 1 || value.cases.length > 512) {
    throw new Error('Invalid qualification pack.');
  }
  const paths = new Set<string>();
  return (value.cases as unknown[]).map(item => {
    if (typeof item !== 'object' || item === null || !('family' in item) || !families.includes(item.family as Family)
      || !('clean' in item) || typeof item.clean !== 'string'
      || !('marked' in item) || typeof item.marked !== 'string' || !('box' in item)
      || !Array.isArray(item.box) || item.box.length !== 4 || item.box.some(n => !Number.isSafeInteger(n) || n < 0)
      || item.box[2] <= item.box[0] || item.box[3] <= item.box[1]) {
      throw new Error('Invalid qualification case.');
    }
    for (const file of [item.clean, item.marked]) {
      if (!/^[a-z0-9][a-z0-9._-]*\.(png|jpe?g|webp)$/i.test(file) || paths.has(file)) {
        throw new Error('Invalid qualification image.');
      }
      paths.add(file);
    }
    const [left, top, right, bottom] = item.box;
    return { family: item.family as Family, clean: item.clean, marked: item.marked, box: [left, top, right, bottom] };
  });
}

async function regularFile(root: string, name: string, maxBytes: number) {
  const path = join(root, name);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > maxBytes || await realpath(path) !== path) throw new Error('Invalid private input file.');
  return readFile(path);
}

function frozenRevision(sha: string) {
  if (!revisionFormat.test(sha)
    || execFileSync('git', ['rev-parse', '--verify', `${sha}^{commit}`], { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() !== sha) {
    throw new Error('Qualification needs a full commit SHA.');
  }
  return sha;
}

function qualificationLedger() {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return join(common, 'engine-qualification-uses');
}

function measureScore(input: { readonly base: string; readonly revision: string; readonly box: Box;
  readonly clean: Uint8Array; readonly marked: Uint8Array }): Score {
  const result = spawnSync(resolveIsolatedPython(), ['-B', join(here, 'qualifiedTruthWorker.py')], {
    input: JSON.stringify({ ...input, clean: Buffer.from(input.clean).toString('base64'), marked: Buffer.from(input.marked).toString('base64') }),
    encoding: 'utf8', maxBuffer: 16_384, timeout: 120_000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.status !== 0) throw new Error('Qualification scoring failed.');
  const score = JSON.parse(result.stdout) as Score;
  for (const arm of [score.main, score.candidate]) {
    if (!arm || !Number.isFinite(arm.truthError) || arm.truthError < 0 || arm.truthError > 255 ||
      [arm.exteriorWrites, arm.forbiddenWrites, arm.alphaWrites].some(n => !Number.isSafeInteger(n) || n < 0)) {
      throw new Error('Invalid qualification measurement.');
    }
  }
  return score;
}

function aggregate(rows: readonly Score[]) {
  const sum = (arm: keyof Score, key: keyof Measurement) => rows.reduce((total, row) => total + row[arm][key], 0);
  const mainMAE = sum('main', 'truthError') / rows.length;
  const candidateMAE = sum('candidate', 'truthError') / rows.length;
  const exteriorWrites = sum('candidate', 'exteriorWrites');
  const pass = candidateMAE <= mainMAE && exteriorWrites <= sum('main', 'exteriorWrites')
    && rows.every(row => row.candidate.forbiddenWrites === 0 && row.candidate.alphaWrites === 0);
  return { cases: rows.length, mainMAE, candidateMAE, exteriorWrites, pass };
}

export async function qualifySealedFolder(folder: string, revision: string, base: string, testLedger?: string) {
  const candidate = frozenRevision(revision);
  frozenRevision(base);
  const root = await realpath(folder);
  if (!(await lstat(root)).isDirectory()) throw new Error('Invalid qualification directory.');
  const state = testLedger ?? qualificationLedger();
  await mkdir(state, { recursive: true, mode: 0o700 });
  if (await realpath(state) !== state) throw new Error('Invalid qualification ledger.');

  // Claim before opening the pack. Failure or interruption consumes the attempt.
  const log = await open(join(state, candidate + '.jsonl'), 'wx', 0o600);
  const record = async (status: string) => {
    await log.writeFile(JSON.stringify({ revision: candidate, main: base, time: new Date().toISOString(), status }) + '\n');
    await log.sync();
  };
  try {
    await record('started');
    const pack = parsePack(JSON.parse((await regularFile(root, 'qualification.json', 512 * 1024)).toString('utf8')));
    const scores = new Map<Family, Score[]>();
    const cleanSources = new Set<string>();
    for (const item of pack) {
      const clean = await regularFile(root, item.clean, 32 * 1024 * 1024);
      const marked = await regularFile(root, item.marked, 32 * 1024 * 1024);
      const digest = createHash('sha256').update(clean).digest('hex');
      if (cleanSources.has(digest)) throw new Error('Repeated qualification source.');
      cleanSources.add(digest);
      const score = measureScore({ base, revision: candidate, box: item.box, clean, marked });
      const rows = scores.get(item.family) ?? [];
      rows.push(score);
      scores.set(item.family, rows);
    }
    if ([...scores.values()].some(rows => rows.length < 2)) throw new Error('A family aggregate needs at least two sources.');
    const byFamily = Object.fromEntries(families.flatMap(family => {
      const rows = scores.get(family);
      return rows ? [[family, aggregate(rows)] as const] : [];
    }));
    const pass = Object.values(byFamily).every(family => family.pass);
    await record(pass ? 'passed' : 'failed');
    return { pass, families: byFamily };
  } catch {
    await record('error');
    throw new Error('Qualification failed.');
  } finally {
    await log.close();
  }
}

if (isEntryModule(import.meta.url)) {
  try {
    const { values } = parseArgs({ args: process.argv.slice(2), options: {
      sealed: { type: 'string' }, revision: { type: 'string' }, main: { type: 'string' },
    } });
    if (!values.sealed || !values.revision || !values.main) throw new Error('Missing qualification arguments.');
    const result = await qualifySealedFolder(resolve(values.sealed), values.revision, values.main);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (!result.pass) process.exitCode = 1;
  } catch {
    process.stdout.write('{"pass":false}\n');
    process.exitCode = 1;
  }
}
