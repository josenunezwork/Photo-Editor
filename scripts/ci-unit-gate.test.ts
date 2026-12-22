import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  buildChildArgs,
  caughtUnhandledInLine,
  UnhandledErrorCounter,
  classifyUnitRun,
  GATE_LIFECYCLE_EVENTS,
  isCliInvocation,
  LOST_ACK_CALL,
  NO_COVERAGE_NOTICE,
  parseGateArgv,
  heldResourcesLine,
  REPORT_PATH,
  runChild,
  stalledExitCode,
  stripAnsi,
  verdictAnnotation,
  type VitestJsonReport,
} from './ci-unit-gate';

const FIXTURES = fileURLToPath(new URL('./fixtures/ci-unit-gate/', import.meta.url));

/**
 * The two CI runs this gate exists for, trimmed to the tail that carries the
 * summary, the unhandled-error block and the coverage report. Raw bytes: the
 * reporters' SGR sequences and the job log's timestamp prefix are part of what
 * the classifier must read through.
 */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

const GREEN_WITH_LOST_ACK = fixture('run-35164234638-green-with-lost-ack.log');
const ONE_FAILED_TEST = fixture('run-35155061752-one-failed-test.log');

/**
 * Both recorded runs predate the JSON reporter this gate adds, so their report
 * object is reconstructed from the summary each log prints — 1511/1511 files for
 * the green run, 1 failed of 1504 for the other. The log itself stays the
 * evidence for everything the classifier reads out of the output.
 */
function report(options: {
  files: number;
  failedFiles?: number;
  failedTests?: number;
  pendingSuites?: number;
}): VitestJsonReport {
  const failedFiles = options.failedFiles ?? 0;
  return {
    numFailedTestSuites: failedFiles,
    numPendingTestSuites: options.pendingSuites ?? 0,
    numFailedTests: options.failedTests ?? 0,
    testResults: Array.from({ length: options.files }, (_unused, index) => ({
      name: `src/file-${index}.test.ts`,
      status: index < failedFiles ? 'failed' : 'passed',
    })),
  };
}

const LOST_ACK_ONLY = [
  'Vitest caught 1 unhandled error during the test run.',
  `Error: [vitest-worker]: Timeout calling "${LOST_ACK_CALL}"`,
  ' Test Files  4 passed (4)',
].join('\n');

describe('the unit gate classifier', () => {
  it('accepts the recorded run whose only refusal was the lost acknowledgement', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: GREEN_WITH_LOST_ACK,
      report: report({ files: 1511 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({ accepted: true, lostAck: true, files: 1511 });
    expect(verdictAnnotation(verdict)).toBe(
      `::warning::Unit gate accepted: lost ${LOST_ACK_CALL} ack with 1511/1511 files green, `
      + 'coverage thresholds held.',
    );
  });

  it('refuses the recorded run that also had one genuinely failed test', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: ONE_FAILED_TEST,
      report: report({ files: 1504, failedFiles: 1, failedTests: 1 }),
      summaryExists: true,
    });

    expect(verdict.accepted).toBe(false);
    expect(verdictAnnotation(verdict)).toContain('::error::');
  });

  it('refuses that run on its FAIL line alone, even if the report claimed green', () => {
    // The two fences are independent: a report that disagreed with the log
    // would still have to survive the log.
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: ONE_FAILED_TEST,
      report: report({ files: 1504 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({
      accepted: false,
      reason:
        'the run printed a failed file: src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx.',
    });
  });

  it('refuses two lost acknowledgements', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: [
        'Vitest caught 2 unhandled errors during the test run.',
        `Error: [vitest-worker]: Timeout calling "${LOST_ACK_CALL}"`,
        `Error: [vitest-worker]: Timeout calling "${LOST_ACK_CALL}"`,
      ].join('\n'),
      report: report({ files: 40 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({
      accepted: false,
      reason: 'exit 1 with 2 worker timeouts, not one.',
    });
  });

  it('refuses a second unhandled error of another kind beside the lost acknowledgement', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: [
        'Vitest caught 2 unhandled errors during the test run.',
        `Error: [vitest-worker]: Timeout calling "${LOST_ACK_CALL}"`,
        'Error: connection closed',
      ].join('\n'),
      report: report({ files: 40 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({
      accepted: false,
      reason: 'exit 1 with unhandled errors beyond the lost acknowledgement.',
    });
  });

  it('refuses a different timed-out worker call', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: [
        'Vitest caught 1 unhandled error during the test run.',
        'Error: [vitest-worker]: Timeout calling "onCollected"',
      ].join('\n'),
      report: report({ files: 40 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({ accepted: false, reason: 'exit 1 on a "onCollected" timeout.' });
  });

  it('refuses a coverage-threshold breach', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: [
        LOST_ACK_ONLY,
        'ERROR: Coverage for lines (77.9%) does not meet "src/ui/**" threshold (78%)',
      ].join('\n'),
      report: report({ files: 40 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({ accepted: false, reason: 'the run breached a coverage threshold.' });
  });

  it('refuses a threshold breach even when the child exited 0', () => {
    const verdict = classifyUnitRun({
      exitCode: 0,
      output: 'ERROR: Coverage for branches (84%) does not meet "src/lib/**" threshold (85%)',
      report: report({ files: 40 }),
      summaryExists: true,
    });

    expect(verdict.accepted).toBe(false);
  });

  it('refuses a missing JSON report', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: LOST_ACK_ONLY,
      report: null,
      summaryExists: true,
    });

    expect(verdict).toEqual({
      accepted: false,
      reason: `${REPORT_PATH} is missing or unreadable.`,
    });
  });

  it('refuses a report that collected no files', () => {
    const verdict = classifyUnitRun({
      exitCode: 0,
      output: '',
      report: report({ files: 0 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({
      accepted: false,
      reason: `${REPORT_PATH} collected no test files.`,
    });
  });

  it('refuses a pending suite', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: LOST_ACK_ONLY,
      report: report({ files: 40, pendingSuites: 1 }),
      summaryExists: true,
    });

    expect(verdict.accepted).toBe(false);
  });

  it('refuses the amnesty when coverage never wrote its summary', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: LOST_ACK_ONLY,
      report: report({ files: 40 }),
      summaryExists: false,
    });

    expect(verdict.accepted).toBe(false);
  });

  it('accepts an ordinary green run silently', () => {
    const verdict = classifyUnitRun({
      exitCode: 0,
      output: ' Test Files  40 passed (40)',
      report: report({ files: 40 }),
      summaryExists: true,
    });

    expect(verdict).toEqual({ accepted: true, lostAck: false });
    expect(verdictAnnotation(verdict)).toBeNull();
  });

  it('reads through the reporters SGR sequences', () => {
    expect(stripAnsi('[31mFAIL[39m')).toBe('FAIL');
    expect(GREEN_WITH_LOST_ACK).toContain('[');
  });
});

describe('the child command', () => {
  it('runs today command with the console reporters the config already chose', () => {
    const args = buildChildArgs({ CI: '1', GITHUB_ACTIONS: 'true' });

    expect(args.slice(0, 4)).toEqual(['vitest', 'run', '--coverage', '--no-file-parallelism']);
    expect(args).toContain('--reporter=dot');
    expect(args).toContain('--reporter=github-actions');
    expect(args).toContain('--reporter=json');
    expect(args).toContain(`--outputFile.json=${REPORT_PATH}`);
    expect(args).toContain('--coverage.reporter=json-summary');
    expect(args).toContain('--coverage.reporter=text-summary');
  });

  it('keeps the default reporter outside CI and appends the caller passthrough last', () => {
    const args = buildChildArgs({}, ['src/lib/automation/agent/trust']);

    expect(args).toContain('--reporter=default');
    expect(args.at(-1)).toBe('src/lib/automation/agent/trust');
  });

  it('drops coverage and its reporters in the sharded mode, keeping the report and the shard', () => {
    const args = buildChildArgs({ CI: '1', GITHUB_ACTIONS: 'true' }, ['--shard=1/6'], false);

    expect(args.slice(0, 3)).toEqual(['vitest', 'run', '--no-file-parallelism']);
    expect(args).not.toContain('--coverage');
    expect(args.some((argument) => argument.startsWith('--coverage.reporter='))).toBe(false);
    expect(args).toContain('--reporter=json');
    expect(args).toContain(`--outputFile.json=${REPORT_PATH}`);
    expect(args.at(-1)).toBe('--shard=1/6');
  });

  it('takes --parallel for itself and then leaves the worker count to vitest', () => {
    expect(parseGateArgv(['--parallel', '--testTimeout=90000'])).toEqual({
      coverage: true, parallel: true, passthrough: ['--testTimeout=90000'],
    });
    const args = buildChildArgs({ CI: '1' }, ['--testTimeout=90000'], true, true);
    expect(args).toContain('--coverage');
    expect(args).not.toContain('--no-file-parallelism');
    expect(args).not.toContain('--parallel');
  });
});

describe('the sharded, no-coverage mode', () => {
  it('takes --no-coverage as its own flag and forwards everything else in order', () => {
    expect(parseGateArgv(['--no-coverage', '--shard=2/6'])).toEqual({
      coverage: false,
      parallel: false,
      passthrough: ['--shard=2/6'],
    });
    expect(parseGateArgv(['--', '--no-coverage', 'src/lib/automation/agent/trust'])).toEqual({
      coverage: false,
      parallel: false,
      passthrough: ['src/lib/automation/agent/trust'],
    });
    expect(parseGateArgv(['--shard=2/6'])).toEqual({ coverage: true, parallel: false, passthrough: ['--shard=2/6'] });
    expect(parseGateArgv([])).toEqual({ coverage: true, parallel: false, passthrough: [] });
  });

  it('forgives the lost acknowledgement without a coverage summary, and says no threshold was checked', () => {
    const verdict = classifyUnitRun({
      exitCode: 1,
      output: LOST_ACK_ONLY,
      report: report({ files: 253 }),
      summaryExists: false,
      coverage: false,
    });

    expect(verdict).toEqual({ accepted: true, lostAck: true, files: 253 });
    expect(verdictAnnotation(verdict, false)).toBe(
      `::warning::Unit gate accepted: lost ${LOST_ACK_CALL} ack with 253/253 files green, `
      + 'no coverage in this run (no thresholds to hold).',
    );
    expect(NO_COVERAGE_NOTICE).toContain('no coverage threshold is checked here');
  });

  it('still refuses a failed file, a second error and a missing report in a shard', () => {
    expect(classifyUnitRun({
      exitCode: 1, output: ONE_FAILED_TEST, report: report({ files: 253 }), summaryExists: false, coverage: false,
    }).accepted).toBe(false);
    expect(classifyUnitRun({
      exitCode: 1,
      output: [
        'Vitest caught 2 unhandled errors during the test run.',
        `Error: [vitest-worker]: Timeout calling "${LOST_ACK_CALL}"`,
        'Error: connection closed',
      ].join('\n'),
      report: report({ files: 253 }),
      summaryExists: false,
      coverage: false,
    }).accepted).toBe(false);
    expect(classifyUnitRun({
      exitCode: 0, output: '', report: null, summaryExists: false, coverage: false,
    })).toEqual({ accepted: false, reason: `${REPORT_PATH} is missing or unreadable.` });
  });

  it('is reached from both npm aliases and from nothing else', () => {
    expect([...GATE_LIFECYCLE_EVENTS].sort()).toEqual(['test:ci', 'test:coverage:ci']);
    const entry = ['node', '/repo/node_modules/.bin/vite-node'];
    expect(isCliInvocation('file:///elsewhere/ci-unit-gate.ts', entry, 'test:ci')).toBe(true);
    expect(isCliInvocation('file:///elsewhere/ci-unit-gate.ts', entry, 'test:coverage:ci')).toBe(true);
    expect(isCliInvocation('file:///elsewhere/ci-unit-gate.ts', entry, 'test')).toBe(false);
  });
});

/** True while a process with this pid still exists. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const strays: number[] = [];
afterEach(() => {
  // A red run must not leave its synthetic children behind.
  for (const pid of strays.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL');
});

/** A green report as vitest's json reporter writes it. */
const GREEN_REPORT = JSON.stringify({ ...report({ files: 2 }), success: true });

/**
 * Runs a synthetic node child through the gate's runner. The child gets the
 * report path as `process.argv[1]`; every pid it prints on a `pid:` line is
 * recorded so the test can check (and clean up) what is left.
 */
async function runNode(script: string, options: { graceMs: number; killAfterTermMs?: number }) {
  const directory = mkdtempSync(join(tmpdir(), 'ci-unit-gate-'));
  const reportPath = join(directory, 'vitest-report.json');
  let output = '';
  const started = Date.now();
  try {
    const result = await runChild(process.execPath, ['-e', script, reportPath], {
      cwd: directory,
      shell: false,
      reportPath,
      reportPollMs: 50,
      graceMs: options.graceMs,
      killAfterTermMs: options.killAfterTermMs ?? 500,
      onChunk: (chunk) => {
        output += chunk;
      },
    });
    const pids = [...output.matchAll(/^pid:(\d+)$/gmu)].map((match) => Number(match[1]));
    strays.push(...pids);
    return { result, output, pids, elapsedMs: Date.now() - started };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const WRITE_REPORT = `require('node:fs').writeFileSync(process.argv[1], ${JSON.stringify(GREEN_REPORT)});`;
const TRAP_TERM = "process.on('SIGTERM', () => {});";
const HOLD = 'setInterval(() => {}, 1000);';

describe('the child runner', () => {
  it('does not hang when vitest writes its report and then keeps a handle open', async () => {
    // Run 48358445437: summary and JSON report written, then no exit for 96 minutes.
    const { result, output, pids, elapsedMs } = await runNode(
      `console.log('pid:' + process.pid); ${WRITE_REPORT} ${HOLD}`,
      { graceMs: 300 },
    );

    expect(result).toEqual({ exitCode: null, stalledAfterReport: true, stdioHeldAfterExit: false, unhandledErrorsCaught: 0 });
    expect(elapsedMs).toBeLessThan(5_000);
    expect(output).toContain('stopping its process group');
    expect(pids.filter(alive)).toEqual([]);
  });

  it('has already killed a SIGTERM-trapping stalled child when it returns, so the gate may exit at once', async () => {
    // Review round 1: the SIGKILL was an unref'd timer that the gate's process.exit dropped.
    const { result, pids } = await runNode(
      `${TRAP_TERM} console.log('pid:' + process.pid); ${WRITE_REPORT} ${HOLD}`,
      { graceMs: 300, killAfterTermMs: 300 },
    );

    expect(result.stalledAfterReport).toBe(true);
    expect(pids).toHaveLength(1);
    expect(pids.filter(alive)).toEqual([]);
  });

  it('keeps the real exit code and kills a SIGTERM-trapping grandchild that holds the output', async () => {
    const { result, pids } = await runNode(
      "const c = require('node:child_process').spawn(process.execPath, ['-e', "
      + JSON.stringify(`${TRAP_TERM} ${HOLD}`)
      + "], { stdio: 'inherit' }); console.log('pid:' + c.pid); setTimeout(() => process.exit(3), 200);",
      { graceMs: 300, killAfterTermMs: 300 },
    );

    expect(result).toEqual({ exitCode: 3, stalledAfterReport: false, stdioHeldAfterExit: true, unhandledErrorsCaught: 0 });
    expect(pids).toHaveLength(1);
    expect(pids.filter(alive)).toEqual([]);
  });

  it('leaves a healthy child alone when its output merely mentions a JSON report', async () => {
    // Review round 1: the watchdog armed on that text anywhere in either stream.
    const { result } = await runNode(
      "console.log('JSON report written to /tmp/other.json'); setTimeout(() => process.exit(0), 900);",
      { graceMs: 200 },
    );

    expect(result).toEqual({ exitCode: 0, stalledAfterReport: false, stdioHeldAfterExit: false, unhandledErrorsCaught: 0 });
  });

  it('arms on the report file whatever the streams interleave', async () => {
    // Review round 1: a stderr chunk between two halves of the marker line kept the watchdog from arming.
    const { result } = await runNode(
      "process.stdout.write('JSON report '); process.stderr.write('noise\\n');"
      + ` process.stdout.write('written to elsewhere\\n'); ${WRITE_REPORT} ${HOLD}`,
      { graceMs: 300 },
    );

    expect(result.stalledAfterReport).toBe(true);
  });

  it('does not arm on a report file left from before the child started', async () => {
    const { result } = await runNode(
      "const fs = require('node:fs'); fs.writeFileSync(process.argv[1], '{}');"
      + ' fs.utimesSync(process.argv[1], new Date(0), new Date(0)); setTimeout(() => process.exit(4), 900);',
      { graceMs: 200 },
    );

    expect(result).toEqual({ exitCode: 4, stalledAfterReport: false, stdioHeldAfterExit: false, unhandledErrorsCaught: 0 });
  });

  it('returns an ordinary exit unchanged and waits for a slow child that has not reported', async () => {
    const { result } = await runNode('setTimeout(() => process.exit(2), 600);', { graceMs: 100 });

    expect(result).toEqual({ exitCode: 2, stalledAfterReport: false, stdioHeldAfterExit: false, unhandledErrorsCaught: 0 });
  });
});

describe('a stopped child', () => {
  const green = { ...report({ files: 3 }), success: true };

  it('stands in green only for a report vitest itself marked successful, in a run with no coverage step', () => {
    expect(stalledExitCode(green, false, 0)).toBe(0);
  });

  it('reads the report, not the log, so a test title about unhandled errors cannot turn a green run red', () => {
    // Review round 1: an unanchored log regex matched this file's own test titles.
    expect(stalledExitCode(green, false, 0)).toBe(0);
    expect(stalledExitCode.length).toBe(3);
  });

  it('stays red when the report cannot decide', () => {
    expect(stalledExitCode({ ...report({ files: 3, failedFiles: 1, failedTests: 1 }), success: false }, false, 0)).toBe(1);
    expect(stalledExitCode({ ...report({ files: 3, failedTests: 1 }), success: true }, false, 0)).toBe(1);
    expect(stalledExitCode(report({ files: 3 }), false, 0)).toBe(1);
    expect(stalledExitCode(null, false, 0)).toBe(1);
    // A coverage run reports coverage after the JSON report: stopped there, its thresholds were never checked.
    expect(stalledExitCode(green, true, 0)).toBe(1);
  });

  it('names the gate process handles left at exit, ignoring its terminals', () => {
    expect(heldResourcesLine(['TTYWrap', 'TTYWrap'])).toBeNull();
    expect(heldResourcesLine(['TTYWrap', 'ProcessWrap', 'PipeWrap', 'PipeWrap', 'Timeout'])).toBe(
      'ci-unit-gate: exiting with handles still open in the gate process: ProcessWrap, PipeWrap x2, Timeout.',
    );
  });
});

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/**
 * A scratch directory under the git-ignored `.tmp/`: vite serves and vitest
 * loads files only inside the repo, not from the OS temp directory.
 */
function repoScratch(prefix: string): string {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  return mkdtempSync(join(ROOT, '.tmp', prefix));
}
/** vitest's own summary sentence, built here so no test title carries it. */
const caughtLine = (count: number): string =>
  `Vitest caught ${count} unhandled error${count > 1 ? 's' : ''} during the test run.`;

describe("vitest's unhandled-error count", () => {
  it('counts only the whole summary line, colour codes and all', () => {
    expect(caughtUnhandledInLine(caughtLine(1))).toBe(1);
    expect(caughtUnhandledInLine(`\u001B[31m\u001B[1m${caughtLine(2)}`)).toBe(2);
    expect(caughtUnhandledInLine(` ✓ scripts/a.test.ts > reports "${caughtLine(1)}" in a title`)).toBe(0);
    expect(caughtUnhandledInLine('no unhandled error was seen')).toBe(0);
  });

  it('keeps one buffer per stream, so the other stream cannot split the line', () => {
    const stdout = new UnhandledErrorCounter();
    const stderr = new UnhandledErrorCounter();
    const line = caughtLine(3);
    stdout.push(line.slice(0, 10));
    stderr.push('noise\n');
    stdout.push(`${line.slice(10)}\n`);
    expect(stdout.end() + stderr.end()).toBe(3);
  });

  it('decides a stalled run red when vitest counted unhandled errors, even with a successful report', () => {
    const green = { ...report({ files: 3 }), success: true };
    const exitCode = stalledExitCode(green, false, 1);
    expect(exitCode).toBe(1);
    expect(classifyUnitRun({ exitCode, output: caughtLine(1), report: green, summaryExists: false, coverage: false })
      .accepted).toBe(false);
  });

  it('judges a stalled real vitest run whose test left a late rejection exactly like one that exited: red', async () => {
    // Review round 2: vitest 3.2.7 writes success:true for this run and exits 1.
    const directory = repoScratch('ci-unit-gate-vitest-');
    try {
      writeFileSync(join(directory, 'vitest.config.mjs'), 'export default {};\n');
      writeFileSync(join(directory, 'late.test.ts'), [
        "import { expect, it } from 'vitest';",
        "it('passes but leaves a late rejection', async () => {",
        "  void Promise.reject(new Error('late'));",
        '  await new Promise((resolveWait) => setTimeout(resolveWait, 50));',
        '  expect(1).toBe(1);',
        '});',
      ].join('\n'));
      const reportPath = join(directory, 'report.json');
      let output = '';
      // vitest exits, then the shell keeps the group alive: the stalled shape, on real vitest output.
      const run = await runChild(process.execPath, [
        join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--root', directory,
        '--reporter=default', '--reporter=json', `--outputFile.json=${reportPath}`, 'late.test.ts',
        ';', 'exec', 'sleep', '600',
      ], {
        cwd: directory,
        shell: true,
        reportPath,
        reportPollMs: 100,
        graceMs: 500,
        killAfterTermMs: 500,
        onChunk: (chunk) => {
          output += chunk;
        },
      });
      const realReport = JSON.parse(readFileSync(reportPath, 'utf8')) as VitestJsonReport;

      expect(run.stalledAfterReport, output).toBe(true);
      expect(realReport.success, JSON.stringify(realReport).slice(0, 2000) + output).toBe(true);
      expect(run.unhandledErrorsCaught).toBe(1);
      const exitCode = stalledExitCode(realReport, false, run.unhandledErrorsCaught);
      const verdict = classifyUnitRun({ exitCode, output, report: realReport, summaryExists: false, coverage: false });
      expect(exitCode).toBe(1);
      expect(verdict.accepted).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('the gate under vite-node, stopped by a signal', () => {
  it('SIGKILLs a SIGTERM-trapping child group before vite exits the gate', async () => {
    // Review round 2: Vite's own SIGTERM listener exits about 10 ms later, so an async stop never ran.
    const directory = repoScratch('ci-unit-gate-signal-');
    const driver = join(directory, 'driver.ts');
    writeFileSync(driver, [
      `import { runChild } from ${JSON.stringify(join(ROOT, 'scripts/ci-unit-gate.ts'))};`,
      'await runChild(process.execPath, ["-e", '
        + JSON.stringify("process.on('SIGTERM', () => {}); console.log('pid:' + process.pid); setInterval(() => {}, 1000);")
        + '], {',
      `  cwd: ${JSON.stringify(directory)}, shell: false, graceMs: 60_000,`,
      '  onChunk: (chunk) => process.stdout.write(chunk),',
      '});',
    ].join('\n'));
    let output = '';
    let childPid = 0;
    try {
      const code = await new Promise<number | null>((resolveGate, rejectGate) => {
        const gate = spawn(join(ROOT, 'node_modules/.bin/vite-node'), [driver], {
          cwd: ROOT,
          env: { ...process.env, npm_lifecycle_event: '' },
        });
        gate.stdout.setEncoding('utf8');
        gate.stdout.on('data', (chunk: string) => {
          output += chunk;
          const match = /^pid:(\d+)$/mu.exec(output);
          if (match !== null && childPid === 0) {
            childPid = Number(match[1]);
            strays.push(childPid);
            gate.kill('SIGTERM');
          }
        });
        gate.stderr.on('data', (chunk: Buffer) => {
          output += chunk.toString();
        });
        gate.on('error', rejectGate);
        gate.on('close', resolveGate);
      });

      expect(childPid, output).toBeGreaterThan(0);
      expect(code).toBe(143);
      for (let attempt = 0; attempt < 20 && alive(childPid); attempt += 1) {
        await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      }
      expect(alive(childPid), `child ${childPid} outlived the gate`).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 30_000);
});
