/**
 * `test:coverage:ci` — the unit gate CI runs instead of the bare vitest command.
 *
 * It runs exactly the command `test:coverage` runs, adds the two machine-readable
 * outputs a decision needs (vitest's JSON report and coverage's `json-summary`),
 * and then decides the job's exit code from that evidence rather than from the
 * child's status alone.
 *
 * `test:ci` is the same gate in its no-coverage mode, for CI's shards and the related tests of a push: the alias
 * passes `--no-coverage`, the workflow appends `--shard=N/M`, and the child runs
 * `vitest run --no-file-parallelism --shard=N/M` with the JSON report but with
 * no coverage at all — so there are no thresholds to hold and the gate says so
 * on stdout. Every other fence (a failed file, a second unhandled error, a
 * missing or empty report) applies to a shard exactly as to the whole corpus.
 * Thresholds are still enforced, once a night, by `test:coverage:ci` in
 * `.github/workflows/nightly.yml`.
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
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
  readonly success?: boolean;
  readonly testResults?: readonly { readonly status?: string; readonly name?: string }[];
}

/** What the gate knows about one finished unit run. */
export interface UnitRunFacts {
  readonly exitCode: number;
  readonly output: string;
  readonly report: VitestJsonReport | null;
  readonly summaryExists: boolean;
  /** False only in the sharded `test:ci` mode, where no coverage summary can exist. */
  readonly coverage?: boolean;
}

/** The gate's own arguments, split from what it forwards to the vitest child. */
export interface GateOptions {
  readonly coverage: boolean;
  /** Files in vitest's own number of parallel workers; the gate runs one file at a time without it. */
  readonly parallel: boolean;
  readonly passthrough: readonly string[];
}

/**
 * `--no-coverage` and `--parallel` are the gate's own flags; everything else — `--shard=N/M`,
 * a path — reaches the child untouched, in order. `vite-node --script` keeps
 * the caller's `--` separator in argv; the plain `vite-node` entry (what the
 * npm aliases use) has already removed it.
 */
export function parseGateArgv(argv: readonly string[]): GateOptions {
  const withoutSeparator = argv[0] === '--' ? argv.slice(1) : argv;
  return {
    coverage: !withoutSeparator.includes('--no-coverage'),
    parallel: withoutSeparator.includes('--parallel'),
    passthrough: withoutSeparator.filter((argument) => argument !== '--no-coverage' && argument !== '--parallel'),
  };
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
  if ((facts.coverage ?? true) && !facts.summaryExists) {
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
export function verdictAnnotation(verdict: UnitGateVerdict, coverage = true): string | null {
  if (!verdict.accepted) return `::error::Unit gate refused this run: ${verdict.reason}`;
  if (!verdict.lostAck) return null;
  return `::warning::Unit gate accepted: lost ${LOST_ACK_CALL} ack with `
    + `${verdict.files}/${verdict.files} files green, `
    + (coverage ? 'coverage thresholds held.' : 'no coverage in this run (no thresholds to hold).');
}

/** The one stdout line a no-coverage run prints before vitest starts, so a log reader cannot miss it. */
export const NO_COVERAGE_NOTICE = 'Unit gate: coverage is off for this run, so no coverage threshold is '
  + 'checked here; the nightly `test:coverage:ci` corpus enforces the thresholds.';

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
  coverage = true,
  parallel = false,
): string[] {
  const consoleReporters = resolveCiReporters(env) ?? ['default'];
  return [
    'vitest',
    'run',
    ...(coverage ? ['--coverage'] : []),
    ...(parallel ? [] : ['--no-file-parallelism']),
    ...consoleReporters.map((reporter) => `--reporter=${reporter}`),
    '--reporter=json',
    `--outputFile.json=${REPORT_PATH}`,
    ...(coverage ? [
      '--coverage.reporter=text-summary',
      '--coverage.reporter=html',
      '--coverage.reporter=json-summary',
    ] : []),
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

/**
 * How long the gate waits for vitest to exit after its report file appeared,
 * and for the child's stdio to close after it exited. vitest's own
 * `teardownTimeout` is 10 s; a coverage run still writes its coverage reports
 * after the JSON report, so it gets far longer before it counts as stalled.
 */
export const EXIT_GRACE_MS = 60_000;
export const COVERAGE_EXIT_GRACE_MS = 15 * 60_000;
/** How long a stopped process group gets between SIGTERM and SIGKILL. */
export const KILL_AFTER_TERM_MS = 5_000;
const REPORT_POLL_MS = 1_000;
const GROUP_POLL_MS = 50;

/** How the child ended. `exitCode` is null only when the gate had to stop a stalled child. */
export interface ChildRunResult {
  readonly exitCode: number | null;
  /** vitest wrote its report file, then did not exit within the grace: the gate stopped its process group. */
  readonly stalledAfterReport: boolean;
  /** The child exited but something it started still held its stdout or stderr open. */
  readonly stdioHeldAfterExit: boolean;
  /** The sum of vitest's own "Vitest caught N unhandled errors" lines, counted on whole lines per stream. */
  readonly unhandledErrorsCaught: number;
}

type ChildEnding = Omit<ChildRunResult, 'unhandledErrorsCaught'>;

/** vitest's own summary line, as one whole line once its colour codes are gone. */
const CAUGHT_UNHANDLED_LINE = /^\s*Vitest caught (\d+) unhandled errors? during the test run\.?\s*$/u;

/** The unhandled-error count one whole output line carries: vitest's summary line, or 0. */
export function caughtUnhandledInLine(line: string): number {
  const match = CAUGHT_UNHANDLED_LINE.exec(stripAnsi(line));
  return match === null ? 0 : Number(match[1]);
}

/**
 * Splits one stream into whole lines (each stream has its own buffer, so an
 * interleaved chunk from the other stream cannot split a line) and sums the
 * unhandled-error counts vitest printed.
 */
export class UnhandledErrorCounter {
  private partial = '';
  total = 0;

  push(chunk: string): void {
    const lines = (this.partial + chunk).split('\n');
    this.partial = lines.pop() ?? '';
    for (const line of lines) this.total += caughtUnhandledInLine(line);
  }

  end(): number {
    if (this.partial !== '') this.total += caughtUnhandledInLine(this.partial);
    this.partial = '';
    return this.total;
  }
}

export interface RunChildOptions {
  readonly cwd: string;
  readonly onChunk: (chunk: string) => void;
  /**
   * The report file the child was told to write (`--outputFile.json`). The
   * stall watchdog arms only once this file is newer than the child's start
   * and parses as JSON; without it the watchdog never arms.
   */
  readonly reportPath?: string;
  readonly graceMs?: number;
  readonly killAfterTermMs?: number;
  readonly reportPollMs?: number;
  readonly shell?: boolean;
}

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
};

/** True once the file at `path` was written at or after `since` and parses as JSON. */
export function reportFileWritten(path: string, since: number): boolean {
  try {
    if (statSync(path).mtimeMs < since) return false;
    JSON.parse(readFileSync(path, 'utf8'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs the child in its own process group and resolves once it has an answer,
 * even when vitest's process (or a grandchild holding its pipes) never exits:
 * CI run 48358445437 printed a green summary and its JSON report, then held
 * the runner for 96 minutes until a manual cancel. A stopped group is gone
 * (SIGTERM, then SIGKILL) before this resolves, so the caller may exit at once.
 */
export async function runChild(
  command: string,
  args: readonly string[],
  options: RunChildOptions,
): Promise<ChildRunResult> {
  const graceMs = options.graceMs ?? EXIT_GRACE_MS;
  const killAfterTermMs = options.killAfterTermMs ?? KILL_AFTER_TERM_MS;
  const posix = process.platform !== 'win32';
  const startedAt = Date.now();
  return await new Promise<ChildRunResult>((resolveRun) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      shell: options.shell ?? true,
      detached: posix,
    });
    const timers: NodeJS.Timeout[] = [];
    let settled = false;
    let stopping = false;
    let exitCode = null as number | null;
    const stdoutLines = new UnhandledErrorCounter();
    const stderrLines = new UnhandledErrorCounter();
    const signalGroup = (signal: NodeJS.Signals | 0): boolean => {
      try {
        if (posix && child.pid !== undefined) process.kill(-child.pid, signal);
        else if (signal !== 0) child.kill(signal);
        else return child.exitCode === null && child.signalCode === null;
        return true;
      } catch {
        return false;
      }
    };
    const waitForGroupGone = async (ms: number): Promise<boolean> => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (!signalGroup(0)) return true;
        await sleep(GROUP_POLL_MS);
      }
      return !signalGroup(0);
    };
    /** SIGTERM the group, wait for it to go, then SIGKILL whatever is left and wait again. */
    const stopGroup = async (): Promise<void> => {
      signalGroup('SIGTERM');
      if (await waitForGroupGone(killAfterTermMs)) return;
      signalGroup('SIGKILL');
      await waitForGroupGone(killAfterTermMs);
    };
    const clearTimers = (): void => {
      for (const timer of timers) clearTimeout(timer);
      timers.length = 0;
    };
    const finish = (ending: ChildEnding): void => {
      if (settled) return;
      settled = true;
      clearTimers();
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      resolveRun({ ...ending, unhandledErrorsCaught: stdoutLines.end() + stderrLines.end() });
    };
    const stopThenFinish = (notice: string, result: ChildEnding): void => {
      if (settled || stopping) return;
      stopping = true;
      clearTimers();
      options.onChunk(notice);
      void stopGroup().then(() => finish(result));
    };
    /**
     * The gate itself is being stopped (a cancelled or timed-out CI job, a
     * Ctrl-C). Under vite-node, Vite's own SIGTERM listener exits the process
     * about 10 ms later, so nothing asynchronous survives: SIGKILL the child's
     * group synchronously, here, before anything else.
     */
    function forward(signal: NodeJS.Signals): void {
      stopping = true;
      signalGroup('SIGKILL');
      clearTimers();
      process.exit(signal === 'SIGINT' ? 130 : 143);
    }
    process.once('SIGINT', forward);
    process.once('SIGTERM', forward);

    const armStallTimer = (): void => {
      timers.push(setTimeout(() => {
        if (exitCode !== null) return;
        stopThenFinish(
          `ci-unit-gate: vitest wrote its report but its process had not exited ${graceMs / 1000} s later; `
          + 'stopping its process group and deciding from the report.\n',
          { exitCode: null, stalledAfterReport: true, stdioHeldAfterExit: false },
        );
      }, graceMs));
    };
    const reportPath = options.reportPath;
    if (reportPath !== undefined) {
      const pollMs = options.reportPollMs ?? REPORT_POLL_MS;
      const poll = (): void => {
        if (settled || stopping || exitCode !== null) return;
        if (reportFileWritten(reportPath, startedAt)) armStallTimer();
        else timers.push(setTimeout(poll, pollMs));
      };
      timers.push(setTimeout(poll, pollMs));
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdoutLines.push(chunk);
      options.onChunk(chunk);
    });
    child.stderr.on('data', (chunk: string) => {
      stderrLines.push(chunk);
      options.onChunk(chunk);
    });
    child.on('error', (error) => {
      options.onChunk(`ci-unit-gate could not start vitest: ${error.message}\n`);
      finish({ exitCode: 1, stalledAfterReport: false, stdioHeldAfterExit: false });
    });
    child.on('exit', (code) => {
      if (settled || stopping) return;
      exitCode = code ?? 1;
      clearTimers();
      timers.push(setTimeout(() => {
        stopThenFinish(
          `ci-unit-gate: vitest exited ${exitCode} but a process it started still held its output `
          + `${graceMs / 1000} s later; stopping that process group.\n`,
          { exitCode, stalledAfterReport: false, stdioHeldAfterExit: true },
        );
      }, graceMs));
    });
    child.on('close', (code) => {
      if (stopping) return;
      finish({ exitCode: exitCode ?? code ?? 1, stalledAfterReport: false, stdioHeldAfterExit: false });
    });
  });
}

/**
 * The exit code the gate stands in for a child it had to stop: the code
 * vitest itself would have exited with, rebuilt from the same evidence.
 * vitest exits 1 on a failed file or test and on any unhandled error; its JSON
 * report's `success` ignores unhandled errors, so their count comes from
 * vitest's own summary line (`UnhandledErrorCounter`). A coverage run reports
 * coverage after the JSON report, so a stopped coverage run never checked its
 * thresholds and stays red. `classifyUnitRun` then judges the result exactly
 * as it judges a child that exited, lost-acknowledgement amnesty included.
 */
export function stalledExitCode(
  report: VitestJsonReport | null,
  coverage: boolean,
  unhandledErrorsCaught: number,
): number {
  if (coverage) return 1;
  if (report?.success !== true) return 1;
  if (reportRefusal(report) !== null) return 1;
  if (unhandledErrorsCaught !== 0) return 1;
  return 0;
}

/**
 * The gate process's own open handles, as one line, when anything beyond its
 * stdio is still open at exit — the next hang starts from this list.
 */
export function heldResourcesLine(resources: readonly string[]): string | null {
  const held = resources.filter((resource) => resource !== 'TTYWrap');
  if (held.length === 0) return null;
  const counts = new Map<string, number>();
  for (const resource of held) counts.set(resource, (counts.get(resource) ?? 0) + 1);
  const listed = [...counts].map(([name, count]) => (count === 1 ? name : `${name} x${count}`)).join(', ');
  return `ci-unit-gate: exiting with handles still open in the gate process: ${listed}.`;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const { coverage, parallel, passthrough } = parseGateArgv(argv);
  const reportPath = resolve(ROOT, REPORT_PATH);
  const logPath = resolve(ROOT, RUN_LOG_PATH);
  mkdirSync(dirname(reportPath), { recursive: true });
  if (existsSync(reportPath)) writeFileSync(reportPath, '');

  const args = buildChildArgs(process.env, passthrough, coverage, parallel);
  if (!coverage) process.stdout.write(`${NO_COVERAGE_NOTICE}\n`);
  let output = '';
  const run = await runChild('npx', args, {
    cwd: ROOT,
    reportPath,
    graceMs: coverage ? COVERAGE_EXIT_GRACE_MS : EXIT_GRACE_MS,
    onChunk: (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    },
  });
  writeFileSync(logPath, output);

  const report = readReport(reportPath);
  const exitCode = run.exitCode ?? stalledExitCode(report, coverage, run.unhandledErrorsCaught);
  if (run.stalledAfterReport || run.stdioHeldAfterExit) {
    process.stdout.write(
      `::warning::Unit gate: vitest ${run.stalledAfterReport ? 'did not exit after reporting' : 'left a process holding its output'}; `
      + `deciding on exit ${exitCode}. Add --reporter=hanging-process to find the open handle.\n`,
    );
  }
  const verdict = classifyUnitRun({
    exitCode,
    output,
    report,
    summaryExists: existsSync(resolve(ROOT, COVERAGE_SUMMARY_PATH)),
    coverage,
  });
  const annotation = verdictAnnotation(verdict, coverage);
  if (annotation !== null) process.stdout.write(`${annotation}\n`);
  if (!verdict.accepted) return exitCode === 0 ? 1 : exitCode;
  return 0;
}

/** The two npm aliases that run this file: the nightly corpus, and the CI shard or related tests. */
export const GATE_LIFECYCLE_EVENTS: ReadonlySet<string> = new Set(['test:coverage:ci', 'test:ci']);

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
      && GATE_LIFECYCLE_EVENTS.has(lifecycleEvent ?? '')
    );
}

/**
 * Exits explicitly: run 48358445437's orphan list shows vitest gone and this
 * gate's own vite-node and esbuild still alive 96 minutes after the report, so
 * the gate no longer waits for its own event loop to drain.
 */
async function exitCli(): Promise<void> {
  const code = await main();
  const held = heldResourcesLine(process.getActiveResourcesInfo());
  if (held !== null) process.stdout.write(`${held}\n`);
  process.stdout.write('', () => process.exit(code));
}

if (isCliInvocation()) await exitCli();
