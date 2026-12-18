// Hand-run, in no gate:
//   npx vite-node scripts/bench/holdReasons/measure.ts --run <run-dir> [--label <name>]
// Reads only text receipts (`report.json`) of a catalogue or method run and never opens a picture or lists a folder.
// Maps every held row through `normalizeHoldReason` and `classifyNeedCheckRow`, prints one line of numbers
// (`holds <N> unknown <U> otherCheck <O>`), and prints any distinct unmapped machine reason strings (no file names).
// When `--label <name>` is supplied, writes numbers-only JSON to `.tmp/bench/holdReasons/<label>.json` without overwriting.
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { classifyNeedCheckRow } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { refuseHeldOut, validateLabel, writeBenchReceiptOnce } from '../draftKeep/shared';

export interface ReceiptRow {
  readonly status?: string;
  readonly methodReasons?: readonly string[] | null;
  readonly prepareReasons?: readonly string[] | null;
  readonly reasons?: readonly string[] | null;
  readonly failures?: readonly string[] | null;
  readonly execution?: { readonly subject?: { readonly route?: unknown } } | null;
}

export interface HoldReasonsSummary {
  readonly holds: number;
  readonly unknown: number;
  readonly otherCheck: number;
  readonly normalizedCounts: Readonly<Record<string, number>>;
  readonly boardGroupCounts: Readonly<Record<string, number>>;
  readonly unmappedNormalized: readonly string[];
  readonly unmappedBoard: readonly string[];
}

/** Keeps only a short machine reason prefix; strips parenthetical detail or paths so no file names can leak. */
export function sanitizeReasonText(raw: string): string {
  const firstLine = raw.split('\n', 1)[0]!.trim();
  // Strip any path-like segments (e.g. /foo/bar.jpg) so no file name can ever be printed.
  const noPaths = firstLine.replace(/(?:\/[^\s,;)]+)+/g, '<path>');
  return noPaths.slice(0, 80);
}

/** Picks the deciding failure list for a held row from either a catalogue release report or a method run report. */
export function extractRowFailures(row: ReceiptRow): string[] {
  if (Array.isArray(row.failures) && row.failures.length > 0) {
    return row.failures.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  if (Array.isArray(row.methodReasons) && row.methodReasons.length > 0) {
    return row.methodReasons.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  if (Array.isArray(row.reasons) && row.reasons.length > 0) {
    return row.reasons.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  if (Array.isArray(row.prepareReasons) && row.prepareReasons.length > 0) {
    return row.prepareReasons.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  return [];
}

export function isHeldRow(row: ReceiptRow): boolean {
  return row.status === 'held' || row.status === 'needs-check';
}

export function tallyHoldReasonRows(rows: readonly ReceiptRow[]): HoldReasonsSummary {
  let holds = 0;
  let unknown = 0;
  let otherCheck = 0;
  const normalizedCounts: Record<string, number> = {};
  const boardGroupCounts: Record<string, number> = {};
  const unmappedNormalized = new Set<string>();
  const unmappedBoard = new Set<string>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (!isHeldRow(row)) continue;
    holds += 1;
    const failures = extractRowFailures(row);
    const first = failures[0] ?? '';
    const norm = normalizeHoldReason(first);
    normalizedCounts[norm] = (normalizedCounts[norm] ?? 0) + 1;
    if (norm === 'unknown') {
      unknown += 1;
      unmappedNormalized.add(first ? sanitizeReasonText(first) : '<empty>');
    }
    const route = typeof row.execution?.subject?.route === 'string' ? row.execution.subject.route : undefined;
    const boardRow: ProjectMethodResultRow = {
      ordinal: i,
      documentRefId: `row-${i}`,
      state: 'needs-check',
      reason: first || null,
      failure: {
        failures,
        ...(route ? { subjectRoute: route } : {}),
      },
    };
    const group = classifyNeedCheckRow(boardRow);
    boardGroupCounts[group] = (boardGroupCounts[group] ?? 0) + 1;
    if (group === 'other-check') {
      otherCheck += 1;
      unmappedBoard.add(failures.length ? failures.map(sanitizeReasonText).join(' | ') : '<empty>');
    }
  }

  return {
    holds,
    unknown,
    otherCheck,
    normalizedCounts,
    boardGroupCounts,
    unmappedNormalized: [...unmappedNormalized].sort(),
    unmappedBoard: [...unmappedBoard].sort(),
  };
}

function safeExistingPath(target: string): string {
  const resolved = resolve(refuseHeldOut(target));
  if (existsSync(resolved)) refuseHeldOut(realpathSync(resolved));
  return resolved;
}

/** Reads `report.json` from a flat or recursive catalogue release directory without listing any folder. */
export function readReportRows(runDir: string): ReceiptRow[] {
  const dir = safeExistingPath(runDir);
  const reportFile = safeExistingPath(join(dir, 'report.json'));
  const parsed = JSON.parse(readFileSync(reportFile, 'utf8')) as {
    schema?: unknown;
    rows?: unknown;
    folders?: unknown;
  };
  if (parsed.schema === 'catalogue-release-tree-v1' && Array.isArray(parsed.folders)) {
    const allRows: ReceiptRow[] = [];
    for (const entry of parsed.folders as { report?: unknown }[]) {
      if (typeof entry?.report !== 'string') continue;
      const subFile = safeExistingPath(join(dir, entry.report));
      const rel = relative(dir, subFile);
      if (rel.startsWith('..') || resolve(dir, rel) !== subFile) {
        throw new Error(`Refusing report path outside run directory: ${entry.report}`);
      }
      const sub = JSON.parse(readFileSync(subFile, 'utf8')) as { rows?: unknown };
      if (Array.isArray(sub.rows)) allRows.push(...(sub.rows as ReceiptRow[]));
    }
    return allRows;
  }
  if (!Array.isArray(parsed.rows)) {
    throw new Error(`Expected report.json with a rows array in ${reportFile}`);
  }
  return parsed.rows as ReceiptRow[];
}

function argValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

export function main(args: readonly string[]): number {
  const runDir = argValue(args, '--run');
  if (!runDir) {
    process.stderr.write('usage: measure.ts --run <run-dir> [--label <name>]\n');
    return 64;
  }
  const rows = readReportRows(runDir);
  const summary = tallyHoldReasonRows(rows);
  process.stdout.write(`holds ${summary.holds} unknown ${summary.unknown} otherCheck ${summary.otherCheck}\n`);
  if (summary.unmappedNormalized.length > 0) {
    process.stdout.write(`unmapped normalizeHoldReason: ${JSON.stringify(summary.unmappedNormalized)}\n`);
  }
  if (summary.unmappedBoard.length > 0) {
    process.stdout.write(`unmapped classifyNeedCheckRow: ${JSON.stringify(summary.unmappedBoard)}\n`);
  }
  const label = argValue(args, '--label');
  if (label) {
    const repoRoot = resolve(import.meta.dirname, '../../..');
    const outDir = join(repoRoot, '.tmp/bench/holdReasons');
    const file = writeBenchReceiptOnce(outDir, validateLabel(label), summary);
    process.stdout.write(`wrote ${file}\n`);
  }
  return 0;
}

if (!process.env.VITEST && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1] ?? '')) {
  process.exitCode = main(process.argv.slice(2));
}
