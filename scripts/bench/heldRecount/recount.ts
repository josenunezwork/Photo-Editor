// Hand-run, in no gate. Recounts why a catalogue release held photos, against a manifest that states each file's
// expected outcome, and compares two runs of the same folder ("then" and "now"). Tallies only text receipts
// (`report.json`); never opens an image.
//
//   npx vite-node scripts/bench/heldRecount/recount.ts -- --manifest <manifest.json> --then <run-dir> --now <run-dir>
//     [--run <input-dir>] [--jobs <n>] [--json <out.json>]
//
// `--run <input-dir>` first runs `npm run -s catalogue:release -- --in <input-dir> --out <now> [--jobs n]` (no
// `--paid-outline`, so the release sends nothing anywhere). Hold reasons are keyed exactly as the 2026-12-08 batch
// analysis keyed them: the first Method reason, else the first Prepare reason, cut at '(' and to 60 characters.
// A hold is "wrong" when the manifest says the file should release and "right" when it says it should hold
// (room scenes, sources too small, unreadable files); other expectations count as "either".
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface ManifestEntry { file: string; kind: string; expect: string }
export interface ReleaseRow {
  source: string; status: string; route: string | null;
  methodReasons?: readonly string[] | null; prepareReasons?: readonly string[] | null;
}
export type Expected = 'release' | 'hold' | 'either';

/** Owner minutes per held photo: a wrong hold is a manual edit, a right hold is reading the stated reason. */
export const OWNER_MINUTES = { wrongHold: 2, rightHold: 0.5, eitherHold: 1 } as const;

export function refuseUnsafePath(path: string): string {
  if (/hold-?out|held-?out/i.test(path)) throw new Error(`refusing held-out path: ${path}`);
  return path;
}

/** The 12-08 analyse.py key: first Method reason, else first Prepare reason, cut at '(' and to 60 chars. */
export function holdReasonKey(row: ReleaseRow): string {
  const reasons = row.methodReasons?.length ? row.methodReasons : row.prepareReasons?.length ? row.prepareReasons : ['?'];
  return reasons[0]!.split('(')[0]!.slice(0, 60);
}

/** Groups the analyse.py keys the way the brief reports them (every not-separated variant together). */
export function holdReasonGroup(key: string): string {
  return key.startsWith('not-separated') ? 'not-separated (all variants)' : key;
}

export function expectedOutcome(entry: ManifestEntry, byFile: ReadonlyMap<string, ManifestEntry>, depth = 0): Expected {
  const expect = entry.expect.trim();
  const twin = /^same outcome as (.+?)(;|$)/.exec(expect);
  if (twin) {
    const other = byFile.get(twin[1]!.trim());
    return other && depth < 4 ? expectedOutcome(other, byFile, depth + 1) : 'either';
  }
  if (/^released:|^released at the set size/.test(expect)) return 'release';
  if (/^held\b/.test(expect) || /^reported as unreadable/.test(expect)) return 'hold';
  return 'either';
}

export interface ClassTally { held: number; wrong: number; right: number; either: number; ownerMinutes: number }
export interface RunTally {
  count: number; released: number; held: number;
  /** Released while the manifest says hold (silent-wrong by expectation). */
  wrongReleases: string[];
  byKey: Record<string, ClassTally>;
  byGroup: Record<string, ClassTally>;
  totals: ClassTally;
  /** Sources of wrong holds, by group, for reading receipts. */
  wrongSources: Record<string, string[]>;
}

const empty = (): ClassTally => ({ held: 0, wrong: 0, right: 0, either: 0, ownerMinutes: 0 });

function add(t: ClassTally, expected: Expected): void {
  t.held += 1;
  if (expected === 'release') { t.wrong += 1; t.ownerMinutes += OWNER_MINUTES.wrongHold; }
  else if (expected === 'hold') { t.right += 1; t.ownerMinutes += OWNER_MINUTES.rightHold; }
  else { t.either += 1; t.ownerMinutes += OWNER_MINUTES.eitherHold; }
}

export function tallyRun(rows: readonly ReleaseRow[], manifest: readonly ManifestEntry[]): RunTally {
  const byFile = new Map(manifest.map((m) => [m.file, m]));
  const out: RunTally = { count: rows.length, released: 0, held: 0, wrongReleases: [], byKey: {}, byGroup: {}, totals: empty(), wrongSources: {} };
  for (const row of rows) {
    const entry = byFile.get(row.source);
    const expected: Expected = entry ? expectedOutcome(entry, byFile) : 'either';
    if (row.status === 'released') {
      out.released += 1;
      if (expected === 'hold') out.wrongReleases.push(row.source);
      continue;
    }
    if (row.status !== 'held') continue;
    out.held += 1;
    const key = holdReasonKey(row), group = holdReasonGroup(key);
    add(out.byKey[key] ??= empty(), expected);
    add(out.byGroup[group] ??= empty(), expected);
    add(out.totals, expected);
    if (expected === 'release') (out.wrongSources[group] ??= []).push(row.source);
  }
  out.wrongReleases.sort();
  for (const list of Object.values(out.wrongSources)) list.sort();
  return out;
}

export interface Comparison { group: string; then: ClassTally; now: ClassTally }

/** One line per hold group, sorted by wrong holds now (the class costing most comes first). */
export function compareRuns(then: RunTally, now: RunTally): Comparison[] {
  const groups = new Set([...Object.keys(then.byGroup), ...Object.keys(now.byGroup)]);
  return [...groups].map((group) => ({ group, then: then.byGroup[group] ?? empty(), now: now.byGroup[group] ?? empty() }))
    .sort((a, b) => b.now.wrong - a.now.wrong || b.now.held - a.now.held || a.group.localeCompare(b.group));
}

export function formatTable(then: RunTally, now: RunTally): string {
  const lines = [
    '| hold class | held then | held now | wrong then | wrong now | right then | right now | either now | owner min then | owner min now |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  const row = (name: string, a: ClassTally, b: ClassTally) =>
    `| ${name} | ${a.held} | ${b.held} | ${a.wrong} | ${b.wrong} | ${a.right} | ${b.right} | ${b.either} | ${a.ownerMinutes} | ${b.ownerMinutes} |`;
  for (const c of compareRuns(then, now)) lines.push(row(c.group, c.then, c.now));
  lines.push(row('**total**', then.totals, now.totals));
  lines.push('', `released then ${then.released} / now ${now.released}; held then ${then.held} / now ${now.held}; ` +
    `released-but-expected-held then ${then.wrongReleases.length} [${then.wrongReleases.join(', ')}] / now ${now.wrongReleases.length} [${now.wrongReleases.join(', ')}]`);
  return lines.join('\n');
}

function readRows(runDir: string): ReleaseRow[] {
  const report = JSON.parse(readFileSync(resolve(refuseUnsafePath(runDir), 'report.json'), 'utf8')) as { rows: ReleaseRow[] };
  return report.rows;
}

function argValue(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function main(args: readonly string[]): number {
  const manifestPath = argValue(args, '--manifest'), thenDir = argValue(args, '--then'), nowDir = argValue(args, '--now');
  if (!manifestPath || !thenDir || !nowDir) {
    process.stderr.write('usage: recount.ts --manifest <m.json> --then <run> --now <run> [--run <in>] [--jobs n] [--json <out>]\n');
    return 64;
  }
  const input = argValue(args, '--run');
  if (input) {
    if (/paid-receipts/.test(resolve(nowDir))) throw new Error('refusing to write a run inside paid-receipts');
    const jobs = argValue(args, '--jobs');
    const cmd = ['run', '-s', 'catalogue:release', '--', '--in', refuseUnsafePath(input), '--out', resolve(nowDir), ...(jobs ? ['--jobs', jobs] : [])];
    const result = spawnSync('npm', cmd, { stdio: ['ignore', 'ignore', 'inherit'] });
    // A release that held photos exits 2; anything else but 0 is a failed run.
    if (result.status !== 0 && result.status !== 2) return result.status ?? 1;
  }
  const manifest = JSON.parse(readFileSync(refuseUnsafePath(manifestPath), 'utf8')) as ManifestEntry[];
  const then = tallyRun(readRows(thenDir), manifest), now = tallyRun(readRows(nowDir), manifest);
  process.stdout.write(`${formatTable(then, now)}\n`);
  const jsonPath = argValue(args, '--json');
  if (jsonPath) writeFileSync(refuseUnsafePath(jsonPath), `${JSON.stringify({ ownerMinutes: OWNER_MINUTES, then, now }, null, 1)}\n`);
  return 0;
}

// Run from the command line only; the test imports the functions (vite-node puts itself in argv[1]).
if (!process.env.VITEST) process.exitCode = main(process.argv.slice(2));
