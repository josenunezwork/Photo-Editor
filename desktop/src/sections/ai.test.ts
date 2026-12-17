import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { parseRequest, parseResponse } from '../../../src/lib/platform/host/desktopBridgeContract';
import { CODEX_CONFIG_OVERRIDES, CODEX_TOOLS_PROBE_ARGS, codexToolsProbeArgs, type AiCatalog, type CatalogEntry } from '../aiCliCatalog';
import type { SectionContext } from '../ipcRouter';
import { claudeStreamResult, CODEX_TOOLS_OFF, createSection, imageExtension, KILL_GRACE_MS, MAX_IN_FLIGHT, MAX_STDOUT_BYTES, planRun, type AiDeps, type SpawnLike } from './ai';

// Every CLI here is a tiny /bin/sh stub in its own temp folder: no live CLI and no paid call is ever made.
const context = {} as SectionContext;
const PROMPT_SENTINEL = 'PROMPT-SENTINEL-7f3a';
const STDERR_SENTINEL = 'STDERR-SENTINEL-91c2';
const KEY_SENTINEL = 'sk-KEY-SENTINEL-00aa';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const runId = (n: number) => n.toString(16).padStart(32, '0');

let root = '';
const made: string[] = [];
beforeAll(() => { root = mkdtempSync(nodePath.join(tmpdir(), 'ai-section-test-')); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
afterEach(() => { vi.restoreAllMocks(); });

function stub(name: string, body: string): string {
  const path = nodePath.join(root, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function catalogOf(entries: CatalogEntry[]): AiCatalog {
  return { clis: [], local: [], needsCheck: [], runnable: new Map(entries.map(entry => [entry.id, entry])) };
}

/** A section whose catalogue holds `entry`; temp folders it makes are recorded so the test can see them removed. */
function setup(entry: CatalogEntry, extra: Partial<AiDeps> = {}) {
  const spawned: { file: string; args: readonly string[]; shell: unknown; detached: unknown }[] = [];
  const spy: SpawnLike = (file, args, options) => {
    spawned.push({ file, args, shell: options.shell, detached: options.detached });
    return spawn(file, [...args], options);
  };
  const section = createSection(context, {
    detect: async () => catalogOf([entry]),
    codexCleared: async () => true,
    spawn: spy,
    makeTempDir: async () => { const dir = mkdtempSync(nodePath.join(root, 'run-')); made.push(dir); return dir; },
    ...extra,
  });
  const run = (request: Record<string, unknown>) => {
    const parsed = parseRequest('ai.run', { runId: runId(1), id: entry.id, prompt: PROMPT_SENTINEL, timeoutMs: 20_000, ...request });
    if (!parsed.ok) throw new Error('test request does not parse');
    return (section.handlers['ai.run'] as unknown as (r: unknown) => Promise<{ text: string }>)(parsed.value);
  };
  const cancel = (id: string) => (section.handlers['ai.cancel'] as unknown as (r: { runId: string }) => null)({ runId: id });
  return { section, run, cancel, spawned };
}

const codeOf = async (promise: Promise<unknown>) => promise.then(() => 'ok', (error: { desktopCode?: string }) => error.desktopCode ?? 'thrown');

describe('ai.run', () => {
  it('spawns with an argument array and no shell, in its own group, and gives the prompt on stdin only', async () => {
    const argvFile = nodePath.join(root, 'argv.txt');
    const path = stub('echo-agy', `printf '%s\\n' "$@" > '${argvFile}'\ncat`);
    const { run, spawned } = setup({ kind: 'agy', id: 'agy', path, version: '1.0.0' });
    const reply = await run({});
    expect(reply).toEqual({ text: PROMPT_SENTINEL });
    expect(parseResponse('ai.run', { ok: true, value: reply }).ok).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toMatchObject({ file: path, shell: false, detached: true });
    expect(Array.isArray(spawned[0]!.args)).toBe(true);
    const argv = readFileSync(argvFile, 'utf8');
    expect(argv).not.toContain(PROMPT_SENTINEL);
    expect(spawned[0]!.args.join(' ')).not.toContain(PROMPT_SENTINEL);
  });

  it('never puts the prompt in argv for any runner', () => {
    for (const kind of ['codex', 'claude', 'agy', 'ollama'] as const) {
      const plan = planRun({ kind, id: kind === 'ollama' ? 'ollama:m1' : kind, path: '/x', model: kind === 'ollama' ? 'm1' : undefined }, { prompt: PROMPT_SENTINEL, model: kind === 'ollama' ? undefined : 'some-model' }, ['image-1.png']);
      expect(plan.args.join('\n')).not.toContain(PROMPT_SENTINEL);
      expect(plan.args.some(arg => arg.startsWith('/'))).toBe(false);
    }
  });

  it('scrubs the environment: no provider key variable and no inherited PATH reaches the CLI', async () => {
    const envFile = nodePath.join(root, 'env.txt');
    const path = stub('env-dump', `env > '${envFile}'\necho done`);
    const saved = { ...process.env };
    process.env.OPENAI_API_KEY = KEY_SENTINEL;
    process.env.ANTHROPIC_API_KEY = KEY_SENTINEL;
    process.env.GEMINI_API_KEY = KEY_SENTINEL;
    process.env.GOOGLE_API_KEY = KEY_SENTINEL;
    process.env.PATH = `/sentinel-path:${saved.PATH ?? ''}`;
    try {
      const { run } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
      await expect(run({})).resolves.toEqual({ text: 'done' });
    } finally {
      process.env = saved;
    }
    const env = readFileSync(envFile, 'utf8');
    expect(env).not.toContain(KEY_SENTINEL);
    expect(env).not.toContain('/sentinel-path');
    expect(env).toMatch(/^PATH=\/opt\/homebrew\/bin:/mu);
  });

  it('answers timeout and kills the whole group: SIGTERM, then SIGKILL after the grace', async () => {
    const pidFile = nodePath.join(root, 'pid.txt');
    // Ignores SIGTERM (inherited by its sleep children), so only the SIGKILL ends it.
    const path = stub('hang', `trap '' TERM\necho $$ > '${pidFile}'\nwhile :; do sleep 1; done`);
    const signals: NodeJS.Signals[] = [];
    const { run } = setup({ kind: 'agy', id: 'agy', path, version: '1' }, {
      killGroup: (pid, signal) => { signals.push(signal); try { process.kill(-pid, signal); } catch { /* gone */ } },
    });
    const started = Date.now();
    expect(await codeOf(run({ timeoutMs: 1000 }))).toBe('timeout');
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000 + KILL_GRACE_MS - 100);
    expect(signals.slice(0, 2)).toEqual(['SIGTERM', 'SIGKILL']);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow();
  }, 15_000);

  it('caps stdout: a flood is killed and answers too-large', async () => {
    const path = stub('flood', `head -c ${MAX_STDOUT_BYTES * 2} /dev/zero | tr '\\0' 'a'`);
    const { run } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
    expect(await codeOf(run({}))).toBe('too-large');
  }, 15_000);

  it('cancel stops a run by its id and answers cancelled', async () => {
    const path = stub('slow', 'sleep 30');
    const { run, cancel } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
    const pending = run({});
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(cancel(runId(1))).toBeNull();
    expect(await codeOf(pending)).toBe('cancelled');
    expect(cancel(runId(99))).toBeNull();
  }, 10_000);

  it('a crash answers the code only: stderr never crosses and nothing is logged', async () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const warn = vi.spyOn(console, 'warn');
    const path = stub('crash', `echo '${STDERR_SENTINEL}' >&2\necho partial\nexit 3`);
    const { run } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
    const failure = await run({}).then(() => null, (thrown: unknown) => thrown);
    expect(failure).toMatchObject({ desktopCode: 'failed' });
    const seen = JSON.stringify([String(failure), (failure as Error).message, (failure as Error).stack, log.mock.calls, error.mock.calls, warn.mock.calls]);
    expect(seen).not.toContain(STDERR_SENTINEL);
    expect(seen).not.toContain(PROMPT_SENTINEL);
    expect(seen).not.toContain(root);
  });

  it('writes images into a private folder the CLI runs in and removes it on success, failure and timeout', async () => {
    const listFile = nodePath.join(root, 'list.txt');
    const ok = stub('ls-ok', `ls > '${listFile}'\nls -l image-1.png | cut -c1-10 >> '${listFile}'\necho seen`);
    const bad = stub('ls-bad', 'exit 1');
    const hang = stub('ls-hang', 'sleep 30');
    for (const [path, timeoutMs, expected] of [[ok, 20_000, 'ok'], [bad, 20_000, 'failed'], [hang, 1000, 'timeout']] as const) {
      made.length = 0;
      const { run } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
      expect(await codeOf(run({ images: [PNG], timeoutMs }))).toBe(expected);
      expect(made).toHaveLength(1);
      expect(existsSync(made[0]!)).toBe(false);
    }
    expect(readFileSync(listFile, 'utf8').split('\n')).toEqual(['image-1.png', '-rw-------', '']);
  }, 15_000);

  it('refuses bytes that are not PNG, JPEG or WebP before touching disk', async () => {
    made.length = 0;
    const { run } = setup({ kind: 'agy', id: 'agy', path: stub('never', 'echo no'), version: '1' });
    expect(await codeOf(run({ images: [new Uint8Array([1, 2, 3, 4])] }))).toBe('bad-request');
    expect(made).toHaveLength(0);
    expect(imageExtension(PNG)).toBe('png');
  });

  it('runs only what the catalogue found, one run per id, at most MAX_IN_FLIGHT at once', async () => {
    const path = stub('wait', 'sleep 30');
    const { run, cancel } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
    expect(await codeOf(run({ id: 'codex', runId: runId(5) }))).toBe('not-found');
    const first = run({ runId: runId(1) });
    expect(await codeOf(run({ runId: runId(1) }))).toBe('exists');
    const others = Array.from({ length: MAX_IN_FLIGHT - 1 }, (_, index) => run({ runId: runId(10 + index) }));
    expect(await codeOf(run({ runId: runId(20) }))).toBe('unavailable');
    cancel(runId(1));
    for (let index = 0; index < MAX_IN_FLIGHT - 1; index += 1) cancel(runId(10 + index));
    await Promise.allSettled([first, ...others]);
  }, 10_000);

  it('reads codex from its last-message file and claude from its result event', async () => {
    const codex = stub('codex-stub', `cat > /dev/null\nprintf 'final answer' > reply.txt\necho progress-noise`);
    await expect(setup({ kind: 'codex', id: 'codex', path: codex, version: '1' }).run({})).resolves.toEqual({ text: 'final answer' });
    const claude = stub('claude-stub', `cat > /dev/null\necho '{"type":"system"}'\necho '{"type":"result","subtype":"success","is_error":false,"result":"from claude"}'`);
    await expect(setup({ kind: 'claude', id: 'claude', path: claude, version: '1' }).run({ images: [PNG] })).resolves.toEqual({ text: 'from claude' });
    expect(claudeStreamResult('{"type":"result","subtype":"error","is_error":true,"result":"x"}')).toBeNull();
  });

  it('stop() on quit ends every active run', async () => {
    const path = stub('quit', 'sleep 30');
    const { run, section } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
    const pending = run({});
    await new Promise(resolve => setTimeout(resolve, 300));
    await section.stop?.();
    expect(await codeOf(pending)).toBe('cancelled');
  }, 10_000);

  it('leaves no run folder behind across the whole file', () => {
    expect(readdirSync(root).filter(name => name.startsWith('run-'))).toEqual([]);
  });
});

describe('fix round 1: a planner turn gets no agent tools', () => {
  it('codex: user config and rules ignored, shell/exec/apps/browser/MCP and other tools off', () => {
    const args = planRun({ kind: 'codex', id: 'codex', path: '/x/codex' }, { prompt: 'p' }, ['image-1.png']).args;
    expect(args).toContain('--ignore-user-config');
    expect(args).toContain('--ignore-rules');
    const overrides = args.flatMap((arg, i) => (args[i - 1] === '-c' ? [arg] : []));
    for (const feature of ['shell_tool', 'unified_exec', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser',
      'memories', 'plugins', 'hooks', 'multi_agent', 'image_generation', 'code_mode', 'standalone_web_search', 'enable_mcp_apps', 'request_permissions_tool', 'view_image']) {
      expect(overrides).toContain(`features.${feature}=false`);
    }
    expect(overrides).toContain('mcp_servers={}');
    expect(overrides).toContain('web_search="disabled"');
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
    // Fix round 2: the run carries exactly the overrides the tools probe proved (aiCliCatalog.ts judgeCodexTools).
    const at = args.indexOf(CODEX_CONFIG_OVERRIDES[0]!);
    expect(args.slice(at, at + CODEX_CONFIG_OVERRIDES.length)).toEqual([...CODEX_CONFIG_OVERRIDES]);
    expect(CODEX_TOOLS_PROBE_ARGS.filter(arg => arg.startsWith('features.')).length).toBe(CODEX_TOOLS_OFF.length);
  });
  it('claude keeps its tools-off flags', () => {
    const args = planRun({ kind: 'claude', id: 'claude', path: '/x/claude' }, { prompt: 'p' }, []).args;
    expect(args).toEqual(expect.arrayContaining(['--tools', '', '--strict-mcp-config', '--max-turns', '1']));
  });
});

describe('fix round 3: a codex run is refused unless its own model was probed clean', () => {
  it('planRun with model gpt-5.5 carries the model as the same override the probe for that model carries', () => {
    const args = planRun({ kind: 'codex', id: 'codex', path: '/x/codex' }, { prompt: 'p', model: 'gpt-5.5' }, []).args;
    expect(args).not.toContain('-m');
    const probe = codexToolsProbeArgs('gpt-5.5');
    const overrides = probe.slice(2, -1);
    const at = args.indexOf(overrides[0]!);
    expect(args.slice(at, at + overrides.length)).toEqual(overrides);
    expect(overrides).toContain('model="gpt-5.5"');
  });

  it('refuses (unavailable, nothing spawned) when the model has no clean verdict; runs when it has', async () => {
    const path = stub('codex-r3', 'cat >/dev/null; echo ok');
    const seen: (string | undefined)[] = [];
    const refused = setup({ kind: 'codex', id: 'codex', path, version: '1' }, { codexCleared: async (_entry, model) => { seen.push(model); return false; } });
    expect(await codeOf(refused.run({ model: 'gpt-5.5' }))).toBe('unavailable');
    expect(refused.spawned).toHaveLength(0);
    expect(seen).toEqual(['gpt-5.5']);
    const allowed = setup({ kind: 'codex', id: 'codex', path, version: '1' }, { codexCleared: async () => true });
    expect(await allowed.run({ model: 'gpt-5.5' })).toEqual({ text: 'ok' });
  });
});

// Fix round 4 (review 2; orchestrator ruling 2026-12-11 #3): the own-home check reaches codex's provider with the
// person's sign-in, so it runs only inside ai.run (after the renderer's consent grant), fresh for every run.
describe('fix round 4: the codex own-home check runs per run, never at listing', () => {
  it('ai.list never asks for the codex check; every ai.run asks again and a later unclean answer refuses', async () => {
    const path = stub('codex-r4', 'cat >/dev/null; echo ok');
    const answers = [true, false];
    let asked = 0;
    const { section, run, spawned } = setup({ kind: 'codex', id: 'codex', path, version: '1' }, { codexCleared: async () => answers[asked++] ?? false });
    await (section.handlers['ai.list'] as unknown as (r: unknown) => Promise<unknown>)({});
    expect(asked).toBe(0);
    expect(await run({})).toEqual({ text: 'ok' });
    expect(await codeOf(run({}))).toBe('unavailable');
    expect(asked).toBe(2);
    expect(spawned).toHaveLength(1);
  });
});

// desk-ipcneedscheck: ai.list sends each CLI's status from the catalogue's needsCheck; the reply still passes the
// contract and listing still never asks for the codex own-home check.
describe('ai.list sends a per-CLI status', () => {
  it('codex goes as needs-check, claude as offered, with no own-home probe and no path', async () => {
    let asked = 0;
    const section = createSection(context, {
      detect: async () => ({
        clis: [{ id: 'codex', version: '0.153.4' }, { id: 'claude', version: '2.1.0' }],
        local: [{ id: 'ollama:llava:7b', label: 'llava (Ollama, on this Mac)' }],
        needsCheck: ['codex'],
        runnable: new Map<string, CatalogEntry>([
          ['codex', { kind: 'codex', id: 'codex', path: '/opt/secret/codex', version: '0.153.4', check: 'at-run' }],
          ['claude', { kind: 'claude', id: 'claude', path: '/opt/secret/claude', version: '2.1.0' }],
        ]),
      }),
      codexCleared: async () => { asked += 1; return true; },
    });
    const value = await (section.handlers['ai.list'] as unknown as (r: unknown) => Promise<unknown>)({});
    expect(value).toEqual({
      clis: [{ id: 'codex', version: '0.153.4', status: 'needs-check' }, { id: 'claude', version: '2.1.0', status: 'offered' }],
      local: [{ id: 'ollama:llava:7b', label: 'llava (Ollama, on this Mac)' }],
    });
    expect(asked).toBe(0);
    expect(JSON.stringify(value)).not.toContain('/opt/secret');
    expect(parseResponse('ai.list', { ok: true, value })).toEqual({ ok: true, value });
  });
});
