import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { HEADLESS_SUPERVISOR } from '@/lib/automation/agent/agentHeadlessKit';

const folder = mkdtempSync(join(tmpdir(), 'gimpshop-headless-'));
const supervisor = join(folder, 'run-headless.mjs');
writeFileSync(supervisor, HEADLESS_SUPERVISOR);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function run(seconds: string, executable: string, args: string[] = []) {
  return spawnSync(process.execPath, [supervisor, seconds, executable, ...args], { encoding: 'utf8', timeout: 10_000 });
}

describe.skipIf(process.platform === 'win32')('headless process supervisor', () => {
  it('preserves success and CLI failure status', () => {
    const success = run('5', process.execPath, ['-e', 'console.log("done")']);
    expect(success.status).toBe(0);
    expect(success.stdout).toContain('done');
    expect(success.stderr).toContain('"timedOut":false');
    expect(run('5', process.execPath, ['-e', 'process.exit(17)']).status).toBe(17);
  });

  it('bounds a hung process and distinguishes launch failure', () => {
    const hung = run('0.1', process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    expect(hung.status).toBe(124);
    expect(hung.stderr).toContain('"timedOut":true');
    expect(run('5', join(folder, 'missing-agent')).status).toBe(127);
    expect(run('invalid', process.execPath).status).toBe(127);
  });

  it('terminates descendants even when the direct CLI returns successfully', () => {
    const script = 'const {spawn}=require("node:child_process"); const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); console.log(c.pid); c.unref();';
    const result = run('5', process.execPath, ['-e', script]);
    expect(result.status).toBe(0);
    const pid = Number(result.stdout.trim());
    expect(Number.isInteger(pid) && pid > 0).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
