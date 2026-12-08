// $0 replay of recorded paid carrier calls on the current code (see paidCarrierCassette.ts for the cassette format).
// Usage: npx vite-node scripts/engine-eval/replayPaidCarrierCassette.ts [--json] [--fail-on-change] <call dir | paid-responses dir>...
// Cassettes hold photo-derived pixels: keep them outside the repository (live-task files them under <out>/paid-responses).
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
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

/**
 * True when this file is the program being run. `vite-node <file>` (without --script) rewrites argv[1] to its own bin and
 * drops the file, so the usual argv[1] === this-file test never matched and the CLI printed nothing. Only the test suite
 * imports this module, under vitest, whose argv[1] is neither.
 */
export function isDirectRun(argv: readonly string[], self: string): boolean {
  const entry = argv[1];
  if (!entry) return false;
  return resolve(entry) === self || /^vite-node(?:\.m?js)?$/u.test(basename(entry));
}

if (isDirectRun(process.argv, fileURLToPath(import.meta.url))) process.exitCode = await main();
