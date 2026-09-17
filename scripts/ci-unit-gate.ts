/**
 * `test:coverage:ci` — the unit gate CI runs instead of the bare vitest command.
 *
 * It runs exactly the command `test:coverage` runs, adds the two machine-readable
 * outputs a decision needs (vitest's JSON report and coverage's `json-summary`),
 * and then decides the job's exit code from that evidence rather than from the
 * child's status alone.
 *
 * The one contract a reader cannot infer: this is a NARROW amnesty, not a retry.
 * vitest's worker-side birpc call `onTaskUpdate` has a hard-coded 60 s ceiling
 * with no configuration knob (`tests/runner/ci-reporters.ts` reads the vitest
 * source for it), so a long run can lose one acknowledgement on a busy main
 * thread after every file has already passed, and the process exits 1 with a
 * green report. The ONLY refusal this gate forgives is that one lost
 * acknowledgement, and only when the JSON report proves every collected file
 * passed and the coverage thresholds held. It never re-runs anything, never
 * edits the report, and never forgives a second unhandled error, a different
 * timed-out call, a `FAIL` file, a threshold breach, or a missing report.
 *
 * Fail direction: `classifyUnitRun` refuses by default — every accept path is an
 * explicit positive finding, so a missing, unreadable or unexpected artifact
 * exits with the child's code. An accepted lost acknowledgement is never
 * silent: it prints a `::warning::` naming the run's file count.
 *
 * Pointer: `.codex/fix1-20260916-ci-fences-tooling.md` states the round; the
 * fixtures that pin each case are `ci-unit-gate.test.ts` and the two trimmed CI
 * logs under `scripts/fixtures/ci-unit-gate/`.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveCiReporters } from '../tests/runner/ci-reporters';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Where the gate writes the evidence it decides on (and CI uploads). */
export const ARTIFACT_DIRECTORY = '.artifacts';
export const REPORT_PATH = '.artifacts/vitest-report.json';
export const RUN_LOG_PATH = '.artifacts/vitest-run.log';
export const COVERAGE_SUMMARY_PATH = '.artifacts/coverage/coverage-summary.json';

/** The single birpc acknowledgement this gate forgives, spelled as vitest prints it. */
export const LOST_ACK_CALL = 'onTaskUpdate';

/** Every `[vitest-worker]: Timeout calling "<name>"` occurrence, in order. */
const TIMEOUT_CALL = /\[vitest-worker\]: Timeout calling "([^"]+)"/gu;
/** vitest's own count of unhandled errors, so a second error of any kind is seen. */
const CAUGHT_UNHANDLED = /Vitest caught (\d+) unhandled error/u;
/** A failed file line, with or without a CI log's timestamp prefix. */
const FAILED_FILE = /(?:^|[\s|])FAIL\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?)/u;
/** The `check-coverage` refusal line, printed once per breached axis. */
const THRESHOLD_BREACH = /ERROR: Coverage for [^\n]* does not meet/u;
// eslint-disable-next-line no-control-regex -- the CI log is raw terminal output; the classifier reads it after this strips the SGR sequences the reporters emit.
const ANSI = /\u001B\[[0-9;]*m/gu;

/** The fields of vitest's JSON report this gate reads. */
export interface VitestJsonReport {
  readonly numFailedTestSuites?: number;
  readonly numPendingTestSuites?: number;
  readonly numFailedTests?: number;
  readonly testResults?: readonly { readonly status?: string; readonly name?: string }[];
}

/** What the gate knows about one finished unit run. */
export interface UnitRunFacts {
  readonly exitCode: number;
  readonly output: string;
  readonly report: VitestJsonReport | null;
  readonly summaryExists: boolean;
}

/** Accepted runs carry the file count the warning names; refusals carry the reason. */
export type UnitGateVerdict =
  | { readonly accepted: true; readonly lostAck: false }
  | { readonly accepted: true; readonly lostAck: true; readonly files: number }
  | { readonly accepted: false; readonly reason: string };

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/** Refuse unless the whole report is green; the message names what was seen. */
function reportRefusal(report: VitestJsonReport | null): string | null {
  if (report === null) return `${REPORT_PATH} is missing or unreadable.`;
  const files = report.testResults ?? [];
  if (files.length === 0) return `${REPORT_PATH} collected no test files.`;
  if ((report.numFailedTestSuites ?? 0) !== 0) {
    return `${REPORT_PATH} reports ${report.numFailedTestSuites} failed suites.`;
  }
  if ((report.numFailedTests ?? 0) !== 0) {
    return `${REPORT_PATH} reports ${report.numFailedTests} failed tests.`;
  }
  if ((report.numPendingTestSuites ?? 0) !== 0) {
    return `${REPORT_PATH} reports ${report.numPendingTestSuites} pending suites.`;
  }
  const failed = files.filter((file) => file.status === 'failed');
  if (failed.length > 0) {
    return `${REPORT_PATH} reports a failed file: ${failed[0]?.name ?? 'unknown'}.`;
  }
  return null;
}

/**
 * The gate's whole decision, as a pure function of one run's evidence.
 *
 * Accepts a non-zero exit ONLY on the lost-acknowledgement shape; the order of
 * the checks is the order of the guarantees: the report first (what passed),
 * then the coverage thresholds, then the child's own status.
 */
export function classifyUnitRun(facts: UnitRunFacts): UnitGateVerdict {
  const output = stripAnsi(facts.output);
  const refusal = reportRefusal(facts.report);
  if (refusal !== null) return { accepted: false, reason: refusal };
  if (THRESHOLD_BREACH.test(output)) {
    return { accepted: false, reason: 'the run breached a coverage threshold.' };
  }
  const failedFile = FAILED_FILE.exec(output);
  if (failedFile !== null) {
    return { accepted: false, reason: `the run printed a failed file: ${failedFile[1]}.` };
  }
  if (facts.exitCode === 0) return { accepted: true, lostAck: false };

  const timedOutCalls = [...output.matchAll(TIMEOUT_CALL)].map((match) => match[1]);
  if (timedOutCalls.length !== 1) {
    return {
      accepted: false,
      reason: `exit ${facts.exitCode} with ${timedOutCalls.length} worker timeouts, not one.`,
    };
  }
  if (timedOutCalls[0] !== LOST_ACK_CALL) {
    return { accepted: false, reason: `exit ${facts.exitCode} on a "${timedOutCalls[0]}" timeout.` };
  }
  const caught = CAUGHT_UNHANDLED.exec(output);
  if (caught === null || Number(caught[1]) !== timedOutCalls.length) {
    return {
      accepted: false,
      reason: `exit ${facts.exitCode} with unhandled errors beyond the lost acknowledgement.`,
    };
  }
  if (!facts.summaryExists) {
    return {
      accepted: false,
      reason: `exit ${facts.exitCode} without ${COVERAGE_SUMMARY_PATH}: coverage never completed.`,
    };
  }
  return { accepted: true, lostAck: true, files: (facts.report?.testResults ?? []).length };
}

/**
 * The one line the job log carries about this decision.
 *
 * A refusal is a GitHub `::error::` annotation, and an accepted lost
 * acknowledgement is a `::warning::` naming the run — the amnesty is never
 * silent. An ordinary green run says nothing.
 */
export function verdictAnnotation(verdict: UnitGateVerdict): string | null {
  if (!verdict.accepted) return `::error::Unit gate refused this run: ${verdict.reason}`;
  if (!verdict.lostAck) return null;
  return `::warning::Unit gate accepted: lost ${LOST_ACK_CALL} ack with `
    + `${verdict.files}/${verdict.files} files green, coverage thresholds held.`;
}

/**
 * The child's argument list: today's command, plus the two reporters that make
 * the run readable by this gate, plus anything the caller passed after `--`.
 *
 * The console reporters come from `resolveCiReporters` rather than a second copy
 * of the list, because naming any reporter on the command line replaces the
 * config's array: repeating the config's own choice here is what keeps the CI
 * log (and its GitHub annotations) identical to `test:coverage`.
 */
export function buildChildArgs(
  env: NodeJS.ProcessEnv = process.env,
  passthrough: readonly string[] = [],
): string[] {
  const consoleReporters = resolveCiReporters(env) ?? ['default'];
  return [
    'vitest',
    'run',
    '--coverage',
    '--no-file-parallelism',
    ...consoleReporters.map((reporter) => `--reporter=${reporter}`),
    '--reporter=json',
    `--outputFile.json=${REPORT_PATH}`,
    '--coverage.reporter=text-summary',
    '--coverage.reporter=html',
    '--coverage.reporter=json-summary',
    ...passthrough,
  ];
}

function readReport(path: string): VitestJsonReport | null {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed === null || typeof parsed !== 'object') return null;
    return parsed as VitestJsonReport;
  } catch {
    return null;
  }
}

async function runChild(args: readonly string[], onChunk: (chunk: string) => void): Promise<number> {
  return await new Promise<number>((resolveExit) => {
    const child = spawn('npx', [...args], { cwd: ROOT, shell: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);
    child.on('error', (error) => {
      onChunk(`ci-unit-gate could not start vitest: ${error.message}\n`);
      resolveExit(1);
    });
    child.on('close', (code) => resolveExit(code ?? 1));
  });
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  // `vite-node --script` keeps the caller's `--` separator in argv; the plain
  // `vite-node` entry (what the npm alias uses) has already removed it.
  const passthrough = argv[0] === '--' ? argv.slice(1) : argv;
  const reportPath = resolve(ROOT, REPORT_PATH);
  const logPath = resolve(ROOT, RUN_LOG_PATH);
  mkdirSync(dirname(reportPath), { recursive: true });
  if (existsSync(reportPath)) writeFileSync(reportPath, '');

  const args = buildChildArgs(process.env, passthrough);
  let output = '';
  const exitCode = await runChild(args, (chunk) => {
    output += chunk;
    process.stdout.write(chunk);
  });
  writeFileSync(logPath, output);

  const verdict = classifyUnitRun({
    exitCode,
    output,
    report: readReport(reportPath),
    summaryExists: existsSync(resolve(ROOT, COVERAGE_SUMMARY_PATH)),
  });
  const annotation = verdictAnnotation(verdict);
  if (annotation !== null) process.stdout.write(`${annotation}\n`);
  if (!verdict.accepted) return exitCode === 0 ? 1 : exitCode;
  return 0;
}

export function isCliInvocation(
  moduleUrl: string = import.meta.url,
  argv: readonly string[] = process.argv,
  lifecycleEvent: string | undefined = process.env.npm_lifecycle_event,
): boolean {
  const entryPath = argv[1];
  if (entryPath === undefined) return false;
  return resolve(entryPath) === fileURLToPath(moduleUrl)
    || (
      /^vite-node(?:\.[a-z]+)?$/iu.test(basename(entryPath))
      && lifecycleEvent === 'test:coverage:ci'
    );
}

if (isCliInvocation()) process.exitCode = await main();
