// $0 replay of recorded paid carrier calls on the current code (see paidCarrierCassette.ts for the cassette format).
// Usage: npx vite-node scripts/engine-eval/replayPaidCarrierCassette.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...
// Cassettes hold photo-derived pixels: keep them outside the repository (live-task files them under <out>/paid-responses).
import { spawnSync } from 'node:child_process';
import { basename, relative, resolve } from 'node:path';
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
// vite-node's own options that take a value; every argument after the first file is the script's.
const VITE_NODE_VALUE_OPTION = /^(?:-r|--root|-c|--config|-m|--mode|--options)$/u;

/**
 * True when this file is the program. Under node, tsx and `vite-node --script` argv[1] names it (isEntryModule).
 * Plain `vite-node <file> [args]` replaces argv[1] with its own bin and runs only its first file, so this file is the
 * program only when it is the first file on the process command line; a path in a later argument is a script argument
 * of an importer. When the command line cannot be read the CLI runs: a run that silently did nothing would read as a pass.
 */
export function isReplayCliEntry(
  moduleUrl: string,
  argv: readonly string[] = process.argv,
  commandLine: () => string = ownCommandLine,
): boolean {
  if (isEntryModule(moduleUrl, argv, () => '')) return true;
  if (!VITE_NODE_LAUNCHER.test(basename(argv[1] ?? ''))) return false;
  const line = commandLine();
  if (!line) return true;
  // ps joins argv with spaces, and paths may hold spaces: match this file's path as a prefix, not as a token.
  const launcher = /vite-node(?:\.m?js)?(?=\s|$)/u.exec(line);
  if (!launcher) return true;
  let rest = line.slice(launcher.index + launcher[0].length).trimStart();
  for (;;) {
    const option = /^(-\S*)\s*/u.exec(rest);
    if (!option) break;
    rest = rest.slice(option[0].length);
    if (VITE_NODE_VALUE_OPTION.test(option[1]!)) rest = rest.replace(/^\S+\s*/u, '');
  }
  const self = fileURLToPath(moduleUrl);
  const relativePath = relative(process.cwd(), self);
  const names = [self, ...(relativePath && !relativePath.startsWith('..') ? [relativePath, `./${relativePath}`] : [])];
  return names.some(name => rest.startsWith(name) && (rest.length === name.length || /\s/u.test(rest[name.length]!)));
}

// The program only when run directly (`npx vite-node <this file>` included): a script that imports `main` must not
// start it. runtimeGateChecks.ts and generatePaidCarrierCassetteBank.ts import paidCarrierCassette.ts, not this file.
if (isReplayCliEntry(import.meta.url)) process.exitCode = await main();
