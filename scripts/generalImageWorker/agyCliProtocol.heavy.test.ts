import { appendFileSync } from 'node:fs';
import { chmod, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runClaudeCliProcess, type ClaudeProcessInput, type VerifiedClaudeExecutable } from './claudeCliProcess';

describe('claudeCliProcess', () => {
const turn = { model: 'claude-opus-5-5', effort: 'low', maxOutputTokens: 8192, maxBudgetUsd: 2 } as const satisfies Partial<ClaudeProcessInput>;

const roots: string[] = [], owned: number[] = [];
const record = (value: unknown) => { const path = process.env.GIA_CLI_FIXTURE_RECEIPT; if (path) appendFileSync(path, JSON.stringify(value) + '\n', { mode: 0o600 }); };
async function fixture(body: string): Promise<VerifiedClaudeExecutable> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gia-cli-fixture-')); roots.push(root);
  const path = join(root, 'fake-cli');
  await writeFile(path, '#!' + process.execPath + '\n' + body); await chmod(path, 0o700);
  const value = await stat(path);
  return { path, requestedPath: path, identity: [value.dev, value.ino, value.size, value.mtimeMs, value.ctimeMs, value.mode].join(':') };
}
const absent = (pid: number) => { try { process.kill(-pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; } };
afterEach(async () => {
  vi.unstubAllEnvs(); vi.restoreAllMocks();
  for (const pid of owned.splice(0)) { const gone = absent(pid); record({ event: 'collected', pid, groupAbsent: gone }); expect(gone).toBe(true); }
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const invoke = (executable: VerifiedClaudeExecutable, controller = new AbortController(), duration = 6000, observer?: (pid: number) => unknown) => runClaudeCliProcess({ ...turn, executable, input: 'fixture-only\n', system: 'fixture', schemaText: '{}', deadline: performance.now() + duration, onStart: pid => { owned.push(pid); record({ event: 'spawned', pid, path: executable.path }); return observer?.(pid); } }, controller.signal);

describe('owned Claude CLI process transport with local fake executables', () => {
  it('escalates a TERM-resistant process within the shared deadline', async () => {
    const executable = await fixture("process.on('SIGTERM',()=>{});setInterval(()=>{},1000)");
    const result = await invoke(executable, new AbortController(), 5500);
    expect(result.receipt).toMatchObject({ failure: 'deadline', groupAbsent: true, workspaceRemoved: true }); expect(result.receipt.seconds).toBeLessThan(5.5); expect(result.stdout.byteLength).toBe(0);
  }, 9000);
});
});
