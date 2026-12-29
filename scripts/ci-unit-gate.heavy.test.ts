import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { classifyUnitRun, runChild, stalledExitCode, type VitestJsonReport } from './ci-unit-gate';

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
const GREEN_REPORT = JSON.stringify({ numTotalTests: 2, success: true });

/**
 * Runs a synthetic node child through the gate's runner. The child gets the
 * report path as `process.argv[1]`; every pid it prints on a `pid:` line is
 * recorded so the test can check (and clean up) what is left.
 */
async function runNode(script: string, options: { graceMs: number; killAfterTermMs?: number }) {
  const directory = mkdtempSync(join(tmpdir(), 'ci-unit-gate-'));
  const reportPath = join(directory, 'vitest-report.json');
  let output = '';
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
    return { result, output, pids };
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
    const { result, output, pids } = await runNode(
      `console.log('pid:' + process.pid); ${WRITE_REPORT} ${HOLD}`,
      { graceMs: 300 },
    );

    expect(result).toEqual({ exitCode: null, stalledAfterReport: true, stdioHeldAfterExit: false, unhandledErrorsCaught: 0 });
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

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/**
 * A scratch directory under the git-ignored `.tmp/`: vite serves and vitest
 * loads files only inside the repo, not from the OS temp directory.
 */
function repoScratch(prefix: string): string {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  return mkdtempSync(join(ROOT, '.tmp', prefix));
}
describe("vitest's unhandled-error count", () => {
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
