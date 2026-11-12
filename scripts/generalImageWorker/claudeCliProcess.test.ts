import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claudeCliArguments, runClaudeCliProcess, verifyClaudeExecutable, type ClaudeProcessInput, type VerifiedClaudeExecutable } from './claudeCliProcess';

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
  it('uses closed arguments, a private directory and a key-free environment, then removes ownership', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'dummy-test-value'); vi.stubEnv('ANTHROPIC_API_KEY', 'dummy-test-value'); vi.stubEnv('NODE_OPTIONS', '--inspect=0'); vi.stubEnv('OPENAI_API_KEY', 'dummy-test-value');
    const executable = await fixture("const fs=require('node:fs');let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>console.log(JSON.stringify({args:process.argv.slice(2),mode:fs.statSync(process.cwd()).mode&511,cwd:process.cwd(),input,keys:['GEMINI_API_KEY','ANTHROPIC_API_KEY','OPENAI_API_KEY','NODE_OPTIONS'].filter(k=>process.env[k]),fast:process.env.CLAUDE_CODE_DISABLE_FAST_MODE,maxOutput:process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS,structuredRetries:process.env.MAX_STRUCTURED_OUTPUT_RETRIES}))); ");
    const result = await invoke(executable, new AbortController(), 6000, () => Promise.reject(new Error('fixture-observer')));
    expect(result.receipt, `failure=${result.receipt.failure} exit=${result.receipt.exitCode} stdoutBytes=${result.stdout.byteLength}`).toMatchObject({ failure: null, exitCode: 0, groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null });
    const value = JSON.parse(Buffer.from(result.stdout).toString());
    expect(value.mode).toBe(0o700); expect(value.keys).toEqual([]); expect(value.fast).toBe('1'); expect(value.input).toBe('fixture-only\n');
    expect(value.maxOutput).toBe('8192'); expect(value.structuredRetries).toBe('3');
    expect(value.args.slice(value.args.indexOf('--max-turns'), value.args.indexOf('--max-turns') + 2)).toEqual(['--max-turns', '3']);
    expect(value.args).toEqual(claudeCliArguments({ ...turn, system: 'fixture', schemaText: '{}' }));
    expect(value.args.slice(value.args.indexOf('--model'), value.args.indexOf('--model') + 2)).toEqual(['--model', 'claude-opus-5-5']);
    expect(value.args.slice(value.args.indexOf('--effort'), value.args.indexOf('--effort') + 2)).toEqual(['--effort', 'low']);
    expect(value.args.slice(value.args.indexOf('--tools'), value.args.indexOf('--tools') + 2)).toEqual(['--tools', '']);
    expect(value.args).toContain('--strict-mcp-config'); expect(value.args).toContain('--safe-mode'); expect(value.args).not.toContain('--bare');
    await expect(stat(value.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('rejects a non-profile executable before any dispatch', async () => {
    const executable = await fixture('process.exit(0)');
    await expect(verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000)).rejects.toThrow('approved profile');
    expect(owned).toHaveLength(0);
  });
  it('admits only the exact pinned size and digest', async () => {
    const executable = await fixture('process.exit(0)'), bytes = await readFile(executable.path);
    const profile = { version: 'fixture', bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
    await expect(verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, profile)).resolves.toMatchObject({ path: executable.path });
    await expect(verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, { ...profile, sha256: '0'.repeat(64) })).rejects.toThrow('approved profile');
    // A refusal names what it found, so the build can be approved at launch instead of in source.
    const wrongDigest = await verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, { ...profile, sha256: '0'.repeat(64) }).catch((error: unknown) => error);
    expect(wrongDigest).toMatchObject({ name: 'PlannerExecutableProfileError', observedBytes: profile.bytes, observedSha256: profile.sha256 });
    expect((wrongDigest as Error).message).toContain(`--planner-executable-profile`);
    const wrongSize = await verifyClaudeExecutable(executable.path, new AbortController().signal, performance.now() + 1000, { ...profile, bytes: profile.bytes + 1 }).catch((error: unknown) => error);
    expect(wrongSize).toMatchObject({ name: 'PlannerExecutableProfileError', observedBytes: profile.bytes, observedSha256: null });
  });
  it('refuses an unreviewed model, effort or oversized argument vector before spawning', () => {
    expect(() => claudeCliArguments({ ...turn, model: 'gpt-5', system: 's', schemaText: '{}' })).toThrow();
    expect(() => claudeCliArguments({ ...turn, effort: 'max' as never, system: 's', schemaText: '{}' })).toThrow();
    expect(() => claudeCliArguments({ ...turn, system: 'x'.repeat(262_145), schemaText: '{}' })).toThrow();
    expect(claudeCliArguments({ ...turn, effort: 'medium', system: 's', schemaText: '{}' })).toContain('medium');
  });
  it('lets durable admission refuse immediately before spawn and still removes the private workspace', async () => {
    const executable = await fixture('process.exit(0)'); const onStart = vi.fn();
    const result = await runClaudeCliProcess({ ...turn, executable, input: 'fixture', system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000, onStart, beforeDispatch: () => { throw new Error('fixture-admission'); } }, new AbortController().signal);
    expect(onStart).not.toHaveBeenCalled(); expect(result.receipt).toMatchObject({ failure: 'spawn-error', pid: null, groupAbsent: true, workspaceRemoved: true });
  });
  it('refuses pathname replacement between admission and spawn', async () => {
    const executable = await fixture('process.exit(0)');
    await writeFile(executable.path, (await readFile(executable.path, 'utf8')) + '\n// changed');
    const result = await invoke(executable);
    expect(result.receipt).toMatchObject({ failure: 'spawn-error', pid: null, groupAbsent: true, workspaceRemoved: true });
  });
  it('collects immediate Stop, isolates a throwing start observer and returns no bytes', async () => {
    const executable = await fixture('setInterval(()=>{},1000)'); const controller = new AbortController();
    const result = await invoke(executable, controller, 6000, () => { controller.abort(); throw new Error('fixture-observer'); });
    expect(result.receipt).toMatchObject({ failure: 'aborted', groupAbsent: true, workspaceRemoved: true }); expect(result.stdout.byteLength).toBe(0);
  });
  it('retains a signal failure count without contradicting later proven collection', async () => {
    const executable = await fixture('setInterval(()=>{},1000)'); const controller = new AbortController();
    const kill = process.kill.bind(process); let failed = false;
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => { if (signal === 'SIGTERM' && !failed) { failed = true; throw Object.assign(new Error('fixture-signal'), { code: 'EPERM' }); } return kill(pid, signal); });
    const result = await invoke(executable, controller, 6000, () => controller.abort());
    expect(failed).toBe(true); expect(result.receipt).toMatchObject({ failure: 'aborted', signalFailures: 1, groupAbsent: true, workspaceRemoved: true }); expect(result.stdout.byteLength).toBe(0);
  });
  it('escalates a TERM-resistant process within the shared deadline', async () => {
    const executable = await fixture("process.on('SIGTERM',()=>{});setInterval(()=>{},1000)");
    const result = await invoke(executable, new AbortController(), 5500);
    expect(result.receipt).toMatchObject({ failure: 'deadline', groupAbsent: true, workspaceRemoved: true }); expect(result.receipt.seconds).toBeLessThan(5.5); expect(result.stdout.byteLength).toBe(0);
  }, 9000);
  it.each([['stdout', 1_048_577], ['stderr', 65_537]] as const)('collects %s overflow without returning partial data', async (channel, length) => {
    const executable = await fixture(`process.${channel}.write(Buffer.alloc(${length},120));setInterval(()=>{},1000)`);
    const result = await invoke(executable);
    expect(result.receipt).toMatchObject({ failure: 'output-limit', groupAbsent: true, workspaceRemoved: true }); expect(result.stdout.byteLength).toBe(0);
  });
});

it('opts into nonzero terminal diagnostics while preserving discarded stdout and legacy result shapes', async () => {
  const terminal = { type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 1, errors: ['private failure prose'], total_cost_usd: 0.004 };
  for (const captureFailureDiagnostic of [undefined, true]) {
    const executable = await fixture(`process.stdout.end(${JSON.stringify(JSON.stringify(terminal))});process.exitCode=1;`);
    const result = await runClaudeCliProcess({ ...turn, executable, input: 'fixture-only\n', system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000,
      ...(captureFailureDiagnostic === undefined ? {} : { captureFailureDiagnostic }), onStart: pid => { owned.push(pid); } }, new AbortController().signal);
    expect(result.receipt).toMatchObject({ failure: null, exitCode: 1, groupAbsent: true, workspaceRemoved: true });
    expect(result.stdout.byteLength).toBe(0);
    if (captureFailureDiagnostic === undefined) expect(Object.keys(result).sort()).toEqual(['receipt', 'stdout']);
    else { expect(result.failureDiagnostic).toMatchObject({ category: 'single-terminal', terminalSubtype: 'error_max_turns', isError: true, modelTurns: 1, reportedCostUsd: 0.004 }); expect(JSON.stringify(result)).not.toContain('private'); }
  }
  const executable = await fixture("process.stdout.end('legacy-success');");
  const success = await runClaudeCliProcess({ ...turn, executable, input: 'fixture-only\n', system: 'fixture', schemaText: '{}', deadline: performance.now() + 6000,
    captureFailureDiagnostic: true, onStart: pid => { owned.push(pid); } }, new AbortController().signal);
  expect(Buffer.from(success.stdout).toString()).toBe('legacy-success');
  expect(Object.keys(success).sort()).toEqual(['receipt', 'stdout']);
});
