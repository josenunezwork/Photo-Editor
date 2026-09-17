import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  buildChildArgs,
  classifyUnitRun,
  GATE_LIFECYCLE_EVENTS,
  isCliInvocation,
  LOST_ACK_CALL,
  NO_COVERAGE_NOTICE,
  parseGateArgv,
  REPORT_PATH,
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
});

describe('the sharded, no-coverage mode', () => {
  it('takes --no-coverage as its own flag and forwards everything else in order', () => {
    expect(parseGateArgv(['--no-coverage', '--shard=2/6'])).toEqual({
      coverage: false,
      passthrough: ['--shard=2/6'],
    });
    expect(parseGateArgv(['--', '--no-coverage', 'src/lib/automation/agent/trust'])).toEqual({
      coverage: false,
      passthrough: ['src/lib/automation/agent/trust'],
    });
    expect(parseGateArgv(['--shard=2/6'])).toEqual({ coverage: true, passthrough: ['--shard=2/6'] });
    expect(parseGateArgv([])).toEqual({ coverage: true, passthrough: [] });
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
