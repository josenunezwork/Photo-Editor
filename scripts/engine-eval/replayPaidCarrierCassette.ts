// $0 replay of recorded paid carrier calls on the current code (see paidCarrierCassette.ts for the cassette format).
// Usage: npx vite-node scripts/engine-eval/replayPaidCarrierCassette.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...
// Cassettes hold photo-derived pixels: keep them outside the repository (live-task files them under <out>/paid-responses).
import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isEntryModule } from '../lib/isEntryModule';
import { findPaidCarrierCassettes, loadPaidCarrierCassette, replayPaidCarrierCassette, type PaidCarrierReplayReport } from './paidCarrierCassette';

function line(report: PaidCarrierReplayReport): string {
  const verdict = (v: PaidCarrierReplayReport['recorded']) => v.verdict === 'accepted' ? 'accepted' : `refused(${v.rejectedCheck ?? v.message?.slice(0, 60) ?? '?'})`;
  const parts = [
    report.call, report.fidelity, `recorded=${verdict(report.recorded)}`, `replay=${verdict(report.replay)}`,
    report.verdictChanged || report.rejectedCheckChanged ? 'VERDICT-CHANGED' : 'verdict-same',
    `checkDeltas=${String(report.checkDeltas.length)}`,
  ];
  if (report.pixels) parts.push(`pixelsChanged=${String(report.pixels.changedPixels)} maxDelta=${String(report.pixels.maxChannelDelta)}`);
  if (report.replay.outsideMaskChangedPixels !== null) parts.push(`outsideMask=${String(report.replay.outsideMaskChangedPixels)}`);
  if (report.witness) parts.push(`witness=${report.witness.recorded?.kinds.join('+') || '-'}->${report.witness.replay?.kinds.join('+') || '-'}`);
  if (report.targetMatchesRequest === false) parts.push('TARGET-MISMATCH');
  if (report.networkCalls) parts.push(`NETWORK=${String(report.networkCalls)}`);
  return parts.join(' ');
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, 'fail-on-change': { type: 'boolean' } } });
  if (!positionals.length) {
    console.error('Usage: replayPaidCarrierCassette.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...');
    return 2;
  }
  const reports: PaidCarrierReplayReport[] = [];
  for (const path of positionals) {
    const calls = await findPaidCarrierCassettes(resolve(path));
    if (!calls.length) console.error(`${path}: no replayable call (no checks-0.json).`);
    for (const call of calls) {
      try {
        const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(call));
        reports.push(report);
        if (!values.json) console.log(line(report));
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
      }
    }
  }
  if (values.json) console.log(JSON.stringify(reports, null, 2));
  const changed = reports.filter(report => report.verdictChanged || report.rejectedCheckChanged).length;
  if (!values.json) console.log(`replayed ${String(reports.length)} call(s); verdict changed on ${String(changed)}; network calls ${String(reports.reduce((sum, r) => sum + r.networkCalls, 0))}`);
  return values['fail-on-change'] && changed ? 1 : reports.some(report => report.networkCalls) ? 1 : 0;
}

/** This process's command line as `ps` reports it, or '' when it cannot be read (no `ps` on PATH, or a sandbox denies it). */
function ownCommandLine(): string {
  for (const ps of ['/bin/ps', 'ps']) {
    const result = spawnSync(ps, ['-o', 'command=', '-p', String(process.pid)], { encoding: 'utf8' });
    if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  }
  return '';
}

const VITE_NODE_LAUNCHER = /^vite-node(?:\.m?js)?$/u;
// vite-node's flags that take no value; any other option consumes the next argument, as its argument parser does.
const VITE_NODE_FLAG = /^(?:-w|--watch|--script|-v|--version|-h|--help)$/u;

/** The canonical path of an existing file or folder (symlinks, `..`, `//` and letter case resolved), else null. */
function realPath(path: string, cwd: string): Readonly<{ path: string; file: boolean }> | null {
  try {
    const canonical = realpathSync.native(resolve(cwd, path));
    return { path: canonical, file: statSync(canonical).isFile() };
  } catch {
    return null;
  }
}

/** The longest run of space-joined tokens from `start` naming an existing path: `ps` loses where an argument ends. */
function pathSpan(tokens: readonly string[], start: number, cwd: string) {
  for (let end = tokens.length; end > start; end--) {
    const found = realPath(tokens.slice(start, end).join(' '), cwd);
    if (found) return { ...found, end };
  }
  return null;
}

/**
 * True when this file is the program. Under node, tsx and `vite-node --script` argv[1] names it (isEntryModule).
 * Plain `vite-node <file> [args]` replaces argv[1] with its own bin and runs only its first file, so this file is the
 * program only when the first file on the process command line resolves to it; a later argument is the script's own,
 * as when an importer is given this path. Paths compare by real path, so any spelling of the file counts. When that
 * cannot be decided (no command line, or no first file that exists) the CLI runs: silence would read as a pass.
 */
export function isReplayCliEntry(
  moduleUrl: string,
  argv: readonly string[] = process.argv,
  commandLine: () => string = ownCommandLine,
  cwd = process.cwd(),
): boolean {
  if (isEntryModule(moduleUrl, argv, () => '')) return true;
  if (!VITE_NODE_LAUNCHER.test(basename(argv[1] ?? ''))) return false;
  const self = realPath(fileURLToPath(moduleUrl), cwd)?.path;
  const line = commandLine();
  const launcher = /vite-node(?:\.m?js)?(?=\s|$)/u.exec(line);
  if (!self || !launcher) return true;
  const tokens = line.slice(launcher.index + launcher[0].length).split(/\s+/u).filter(Boolean);
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index]!;
    if (token.startsWith('-')) {
      index += 1;
      if (!token.includes('=') && !VITE_NODE_FLAG.test(token) && index < tokens.length) {
        index = pathSpan(tokens, index, cwd)?.end ?? index + 1;
      }
      continue;
    }
    const file = pathSpan(tokens, index, cwd);
    return !file?.file || file.path === self;
  }
  return true;
}

// The program only when run directly (`npx vite-node <this file>` included): a script that imports `main` must not
// start it. runtimeGateChecks.ts and generatePaidCarrierCassetteBank.ts import paidCarrierCassette.ts, not this file.
if (isReplayCliEntry(import.meta.url)) process.exitCode = await main();
