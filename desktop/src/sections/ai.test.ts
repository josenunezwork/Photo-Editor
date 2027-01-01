import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { text } from 'node:stream/consumers';

import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi, beforeEach } from 'vitest';

import { parseRequest, parseResponse, type DesktopPhotosReply } from '../../../src/lib/platform/host/desktopBridgeContract';
import { CODEX_CONFIG_OVERRIDES, CODEX_TOOLS_PROBE_ARGS, codexToolsProbeArgs, type AiCatalog, type CatalogEntry } from '../aiCliCatalog';
import type { SectionContext } from '../ipcRouter';
import { claudeHasAnswered, claudeIsOffline, claudePieces, claudeStreamResult, CODEX_TOOLS_OFF, createSection, imageExtension, KILL_GRACE_MS, MAX_IN_FLIGHT, MAX_STDOUT_BYTES, nodeDeps, planRun, type AiDeps, type SpawnLike } from './ai';
import { parseHelperLine, PHOTOS_TEMP_PREFIX, type PhotosDeps, createSection as createSection2 } from './photos';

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
    codexHome: () => nodePath.join(root, 'no-codex'),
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

it('hands on what claude writes piece by piece, whole lines only, and nothing it thinks', () => {
  const said = (delta: object) => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta } }), read = claudePieces();
  const [first, second] = [said({ type: 'text_delta', text: 'const a = “1”;' }), said({ type: 'text_delta', text: '\nnext' })];
  expect(read(`${said({ type: 'thinking_delta', thinking: 'a text_delta' })}\n${first.slice(0, 40)}`)).toBe('');
  expect(read(`${first.slice(40)}\n${second}\n${JSON.stringify({ type: 'result', result: 'const a = “1”;\nnext' })}\n`)).toBe('const a = “1”;\nnext');
  const entry: CatalogEntry = { id: 'claude', kind: 'claude', path: '/none' } as CatalogEntry;
  expect(planRun(entry, { prompt: 'x' }, []).args).not.toContain('--include-partial-messages');
});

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
    // The CLI's own folder, then the fixed list.
    expect(env).toMatch(/^PATH=[^:\n]*\/ai-section-test-[^:/\n]+:\/opt\/homebrew\/bin:\/usr\/local\/bin:\/usr\/bin:\/bin:\/usr\/sbin:\/sbin$/mu);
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

  it('takes along what a CLI has started, once that ends', async () => {
    expect(await text(nodeDeps().spawn('/bin/sh', ['-c', 'sleep 60 & echo said'], { env: {} }).stdout!)).toBe('said\n');
  });

  it('cancel stops a run by its id and answers cancelled', async () => {
    const path = stub('slow', 'sleep 30');
    const { run, cancel } = setup({ kind: 'agy', id: 'agy', path, version: '1' });
    const pending = run({});
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(cancel(runId(1))).toBeNull();
    expect(await codeOf(pending)).toBe('cancelled');
    expect(cancel(runId(99))).toBeNull();
  }, 10_000);

  describe('a claude that has said its whole answer', () => {
    const SAID = '{"type":"result","subtype":"success","is_error":false,"result":"whole"}', /** So long that only a Stop or a quit can end it in a test. */ never = 600_000;
    const isAlive = (pid: number): boolean => { try { process.kill(-pid, 0); return true; } catch { return false; } };
    /** It answers, and then neither ends nor heeds the first signal, and has a helper beside it. */
    const stays = (name: string) => { const pids = nodePath.join(root, `${name}-pids`); return { path: stub(name, `trap '' TERM\ncat > /dev/null\necho $$ >> '${pids}'\necho '${SAID}'\nsleep 60 & while :; do sleep 1; done`), pids: () => readFileSync(pids, 'utf8').trim().split('\n').map(Number) }; };

    it('is heard by the whole line of a success alone', () => {
      const hears = claudeHasAnswered();
      expect([hears(SAID.slice(0, 40)), hears(SAID.slice(40)), hears('\n'), hears('{"type":"assistant","text":"result"}\n'), hears('{"type":"result","subtype":"error_max_turns","is_error":true}\n')]).toEqual([false, false, true, false, false]);
    });

    it.each([['by itself, after a while', 300], ['at a Stop', never], ['at a quit', never]])('is not waited for, and %s nothing of it is left, and no folder', async (how, leaveMs) => {
      const signals: string[] = [], killGroup = (pid: number, signal: NodeJS.Signals): void => { signals.push(signal); nodeDeps().killGroup(pid, signal); };
      const { path, pids } = stays(`stays ${how}`.replaceAll(/\W/gu, '-')), { cancel, run, section } = setup({ kind: 'claude', id: 'claude', path, version: '1' }, { graceMs: 200, killGroup, leaveMs });
      await expect(run({ id: 'claude' })).resolves.toEqual({ text: 'whole' });
      const [pid] = pids(), folder = made.at(-1)!;
      // No clock: it is still there when the answer comes, and a Stop or a quit signals it at once.
      expect([signals, isAlive(pid!), existsSync(folder)]).toEqual([[], true, true]);
      if (how === 'at a Stop') { cancel(runId(1)); expect(signals).toEqual(['SIGTERM']); }
      if (how === 'at a quit') { await section.stop?.(); expect([isAlive(pid!), existsSync(folder)]).toEqual([false, false]); }
      await vi.waitUntil(() => !isAlive(pid!) && !existsSync(folder), { timeout: 25_000 });
    }, 30_000);

    it('holds no place of those that are asked next, and its number is free again when it is gone', async () => {
      const { path } = stays('stays-many'), { run, section } = setup({ kind: 'claude', id: 'claude', path, version: '1' }, { graceMs: 200, leaveMs: never });
      for (let n = 1; n <= MAX_IN_FLIGHT + 1; n += 1) await expect(run({ id: 'claude', runId: runId(n) })).resolves.toEqual({ text: 'whole' });
      expect(await codeOf(run({ id: 'claude' }))).toBe('exists');
      await section.stop?.();
      await expect(run({ id: 'claude' })).resolves.toEqual({ text: 'whole' });
      await section.stop?.();
    }, 30_000);

    it('goes with an app that is ended hard while it is on its way out', async () => {
      const { path, pids } = stays('stays-hard'), file = nodePath.join(root, 'hard.mjs'), from = (name: string) => JSON.stringify(nodePath.join(import.meta.dirname, name));
      await build({ stdin: { contents: `import { createSection } from ${from('ai.ts')}; import { spawnTied } from ${from('../spawnTied.ts')};
        const entry = { kind: 'claude', id: 'claude', path: ${JSON.stringify(path)}, version: '1' }, section = createSection({}, { detect: async () => ({ clis: [], local: [], needsCheck: [], runnable: new Map([['claude', entry]]) }), leaveMs: ${never.toString()}, spawn: (command, args, options) => spawnTied(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] }) });
        const { text } = await section.handlers['ai.run']({ runId: '1', id: 'claude', prompt: 'Hello', timeoutMs: 20000 });
        process.stdout.write(text, () => { process.kill(process.pid, 'SIGKILL'); });`, resolveDir: import.meta.dirname, loader: 'js' }, outfile: file, bundle: true, platform: 'node', format: 'esm', alias: { '@': nodePath.resolve(import.meta.dirname, '../../../src') }, logLevel: 'silent' });
      expect(await text(spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, TMPDIR: root } }).stdout)).toBe('whole');
      const [pid] = pids();
      await vi.waitUntil(() => !isAlive(pid!), { timeout: 20_000 });
      for (const name of readdirSync(root).filter((one) => one.startsWith('gimpshop-ai-'))) rmSync(nodePath.join(root, name), { recursive: true, force: true });
    }, 30_000);
  });

  it('ends a claude that nobody answers and calls it offline, and lets one that is only told to wait go on', async () => {
    const tried = (status: number | null) => JSON.stringify({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, error_status: status, error: 'unknown' });
    const isOffline = claudeIsOffline(), five = `${Array.from({ length: 5 }, () => tried(null)).join('\n')}\n`;
    expect([isOffline(`${tried(null)}\n${tried(null)}\n${tried(529)}\n`), isOffline(five.slice(0, 300)), isOffline(five.slice(300))]).toEqual([false, false, true]);
    const path = stub('no-net', `for i in 1 2 3 4 5; do echo '${tried(null)}'; done\nsleep 30`), { run } = setup({ kind: 'claude', id: 'claude', path, version: '1' });
    expect(await codeOf(run({ id: 'claude' }))).toBe('offline');
  }, 10_000);

  it('tells a used-up plan from any other failure, for only then the key is offered', async () => {
    const result = (says: string) => JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: says });
    const ends = async (name: string, line: string) => { const { run } = setup({ kind: 'claude', id: 'claude', path: stub(name, `echo '${line}'\nexit 1`), version: '1' }); return codeOf(run({ id: 'claude' })); };
    expect([await ends('used-up', result('Claude usage limit reached.')), await ends('busy', result('API Error: 429, not your usage limit')), await ends('signed-out', result('Invalid API key. Please run /login'))]).toEqual(['plan-used-up', 'failed', 'failed']);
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
  it('codex gets an empty home with its sign-in alone, and is not started where the person’s notes for it would go along', async () => {
    const own = nodePath.join(root, 'codex-own'), path = stub('codex-home', `cat > /dev/null\n{ ls -A "$CODEX_HOME"; cat "$CODEX_HOME/auth.json"; } > reply.txt`), ask = (): Promise<{ text: string }> => setup({ kind: 'codex', id: 'codex', path, version: '1' }, { codexHome: () => own }).run({});
    mkdirSync(own, { recursive: true });
    writeFileSync(nodePath.join(own, 'AGENTS.md'), 'note');
    expect(await codeOf(ask())).toBe('own-notes');
    writeFileSync(nodePath.join(own, 'auth.json'), 'made up');
    expect((await ask()).text).toBe('auth.json\nmade up');
  });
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

  it('claude with a sentence of ours gets none of the person’s settings, notes or hooks', () => {
    const args = planRun({ kind: 'claude', id: 'claude', path: '/x/claude' }, { prompt: 'p', effort: 'low', system: 'Ours.' }, []).args, after = (name: string) => args[args.indexOf(name) + 1];
    expect([after('--system-prompt'), after('--setting-sources'), after('--effort')]).toEqual(['Ours.', '', 'low']);
  });
  it('claude without one gets none of them, either, and not its own long page with the folder and the day', () => {
    const args = planRun({ kind: 'claude', id: 'claude', path: '/x/claude' }, { prompt: 'p' }, []).args;
    expect([args[args.indexOf('--setting-sources') + 1], (args[args.indexOf('--system-prompt') + 1] ?? '').length > 20]).toEqual(['', true]);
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

describe('photos', () => {
  const createSection = createSection2;
// The photos section against a stub helper (a node script); the real helper is never launched here, and
// nothing reads a Photos library.




let dir = '';
let tempRoot = '';
let stub = '';

// The stub reads its mode from argv[2], then takes the helper's own `--out <folder> --max <n>`.
const STUB = `
const fs = require('node:fs'); const path = require('node:path');
const [mode, flagOut, out, flagMax, max] = process.argv.slice(2);
if (flagOut !== '--out' || flagMax !== '--max') { console.log('{"status":"failed"}'); process.exit(0); }
const say = (o) => console.log(JSON.stringify(o));
const put = (name, size, fill = 1) => fs.writeFileSync(path.join(out, name), Buffer.alloc(size, fill));
switch (mode) {
  case 'ok': put('photo-1.heic', 10, 1); put('photo-2.jpg', 12, 2); say({ status: 'ok', files: ['photo-1.heic', 'photo-2.jpg'] }); break;
  case 'max': { const files = []; for (let i = 1; i <= Number(max); i++) { put('photo-' + i + '.jpg', 4); files.push('photo-' + i + '.jpg'); } say({ status: 'ok', files }); break; }
  case 'cancelled': say({ status: 'cancelled' }); break;
  case 'denied': say({ status: 'denied' }); break;
  case 'crash': put('photo-1.jpg', 8); process.exit(3);
  case 'garbage': put('photo-1.jpg', 8); console.log('not json'); break;
  case 'hang': put('photo-1.jpg', 8); setInterval(() => {}, 1000); break;
  case 'oversize': put('photo-1.jpg', 4096); say({ status: 'ok', files: ['photo-1.jpg'] }); break;
  case 'left': put('photo-1.jpg', 4096); put('photo-3.webp', 6);
    say({ status: 'ok', files: ['photo-1.jpg', 'photo-3.webp'], names: { 'photo-1.jpg': 'Café 10:30.jpg', 'photo-3.webp': 'Mug.webp' }, left: ['IMG_2.cr2', 'Clip.mov'] }); break;
  case 'mixed': put('photo-1.jpg', 4096); put('photo-2.png', 6); say({ status: 'ok', files: ['photo-1.jpg', 'photo-2.png'] }); break;
  case 'escape': {
    const outside = path.join(out, '..', 'outside.jpg'); fs.writeFileSync(outside, 'x');
    fs.symlinkSync(outside, path.join(out, 'photo-1.jpg'));
    fs.mkdirSync(path.join(out, 'photo-2.jpg'));
    put('notes.txt', 4); put('photo-3.png', 5);
    say({ status: 'ok', files: ['../outside.jpg', 'photo-1.jpg', 'photo-2.jpg', 'notes.txt', '/etc/hosts', 'photo-3.png'] }); break;
  }
  default: say({ status: 'failed' });
}
`;

beforeEach(() => {
  dir = mkdtempSync(nodePath.join(tmpdir(), 'photos-section-test-'));
  tempRoot = nodePath.join(dir, 'tmp');
  mkdirSync(tempRoot);
  stub = nodePath.join(dir, 'stub.cjs');
  writeFileSync(stub, STUB);
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const context = { emit: () => undefined, getWindow: () => null, userDataPath: '/none', isPackaged: false, isSmoke: false } as unknown as SectionContext;

function setup(mode: string, overrides: Partial<PhotosDeps> = {}) {
  const spawns = [] as Array<{ command: string; args: readonly string[]; env: Readonly<Record<string, string>> }>;
  const deps: PhotosDeps = {
    helperPath: () => '/Applications/GIMPshop.app/Contents/Resources/native/photosPicker',
    spawn: (command, args, env) => {
      spawns.push({ command, args, env });
      return spawn(process.execPath, [stub, mode, ...args], { env: { ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
    },
    tempRoot: () => tempRoot,
    timeoutMs: 5_000,
    maxFileBytes: 1024,
    maxReplyBytes: 4096,
    ...overrides,
  };
  const section = createSection(context, deps);
  const handler = section.handlers['photos.pick'] as unknown as (r: { max: number }) => Promise<DesktopPhotosReply>;
  const pick = async (max = 10): Promise<{ ok: true; value: DesktopPhotosReply } | { ok: false; code: string }> => {
    try { return { ok: true, value: await handler({ max }) }; } catch (error) { return { ok: false, code: (error as { desktopCode: string }).desktopCode }; }
  };
  const next = section.handlers['photos.next'] as unknown as () => Promise<DesktopPhotosReply>;
  return { section, spawns, pick, next };
}

const tempLeft = (): string[] => readdirSync(tempRoot).filter(name => name.startsWith(PHOTOS_TEMP_PREFIX));

describe('photos section with a stub helper', () => {
  it('success: answers name and bytes only, contract-valid, and removes the temp folder', async () => {
    const s = setup('ok');
    const reply = await s.pick(5);
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.value.items.map(i => [i.name, i.bytes.byteLength, i.bytes[0]])).toEqual([['photo-1.heic', 10, 1], ['photo-2.jpg', 12, 2]]);
    expect(Object.keys(reply.value.items[0]!).sort()).toEqual(['bytes', 'name']);
    expect(parseResponse('photos.pick', { ok: true, value: reply.value }).ok).toBe(true);
    expect(JSON.stringify(reply.value.items.map(i => i.name))).not.toContain(dir);
    expect(tempLeft()).toEqual([]);
  });

  it('spawns the helper with an argument array and a minimal env', async () => {
    const s = setup('ok');
    await s.pick(7);
    expect(s.spawns).toHaveLength(1);
    const [call] = s.spawns;
    expect(call!.command).toBe('/Applications/GIMPshop.app/Contents/Resources/native/photosPicker');
    expect(call!.args).toHaveLength(4);
    expect(call!.args[0]).toBe('--out');
    expect(nodePath.dirname(call!.args[1]!)).toBe(tempRoot);
    expect(nodePath.basename(call!.args[1]!).startsWith(PHOTOS_TEMP_PREFIX)).toBe(true);
    expect(call!.args.slice(2)).toEqual(['--max', '7']);
    expect(call!.env).toEqual({ PATH: '/usr/bin:/bin', LANG: 'C' });
  });

  it('honours max', async () => {
    const reply = await setup('max').pick(3);
    expect(reply.ok && reply.value.items.map(i => i.name)).toEqual(['photo-1.jpg', 'photo-2.jpg', 'photo-3.jpg']);
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['denied', 'denied'],
    ['crash', 'failed'],
    ['garbage', 'failed'],
  ])('%s answers %s and leaves no temp folder', async (mode, code) => {
    expect(await setup(mode).pick()).toEqual({ ok: false, code });
    expect(tempLeft()).toEqual([]);
  });

  it('names every pick that is not handed over, as Photos calls it', async () => {
    const reply = await setup('left').pick();
    expect(reply.ok && [reply.value.items.map(i => i.name), reply.value.left]).toEqual([['photo-3.webp'], ['IMG_2.cr2', 'Clip.mov', 'Café 10 30.jpg']]);
    expect(parseResponse('photos.pick', reply).ok).toBe(true);
    expect(await setup('oversize').pick()).toEqual({ ok: true, value: { items: [], left: ['photo-1.jpg'] } });
    expect(tempLeft()).toEqual([]);
  });

  it('hands over a pick larger than one reply in several, and removes the folder with the last', async () => {
    const s = setup('max', { maxReplyBytes: 10 });
    const first = await s.pick(5);
    expect(first.ok && [first.value.items.length, first.value.waiting]).toEqual([2, 3]);
    expect(parseResponse('photos.pick', first).ok).toBe(true);
    const second = await s.next();
    expect([second.items.map(i => i.name), second.waiting]).toEqual([['photo-3.jpg', 'photo-4.jpg'], 1]);
    expect(tempLeft()).toHaveLength(1);
    const third = await s.next();
    expect([third.items.map(i => i.name), third.waiting]).toEqual([['photo-5.jpg'], undefined]);
    expect(tempLeft()).toEqual([]);
  });

  it('a page that is gone leaves no pictures behind', async () => {
    const s = setup('max', { maxReplyBytes: 10 });
    await s.pick(5);
    s.section.pageGone?.();
    expect(tempLeft()).toEqual([]);
    await expect(s.next()).rejects.toThrow();
  });

  it('skips an oversized file but keeps the rest', async () => {
    const reply = await setup('mixed').pick();
    expect(reply.ok && reply.value.items.map(i => i.name)).toEqual(['photo-2.png']);
    expect(tempLeft()).toEqual([]);
  });

  it('timeout: kills the helper, answers timeout, removes the temp folder', async () => {
    const s = setup('hang', { timeoutMs: 300 });
    const started = Date.now();
    expect(await s.pick()).toEqual({ ok: false, code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(tempLeft()).toEqual([]);
  });

  it('ignores names outside the folder, symlinks, folders, unsafe names and other extensions', async () => {
    const reply = await setup('escape').pick();
    expect(reply.ok && reply.value.items.map(i => i.name)).toEqual(['photo-3.png']);
    expect(tempLeft()).toEqual([]);
  });

  it('no helper answers unavailable without spawning or making a folder', async () => {
    const s = setup('ok', { helperPath: () => null });
    expect(await s.pick()).toEqual({ ok: false, code: 'unavailable' });
    expect(s.spawns).toEqual([]);
    expect(tempLeft()).toEqual([]);
  });

  it('one pick at a time; stop kills a running helper and removes its folder', async () => {
    const s = setup('hang', { timeoutMs: 10_000 });
    const first = s.pick();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(await s.pick()).toEqual({ ok: false, code: 'unavailable' });
    await s.section.stop?.();
    expect(tempLeft()).toEqual([]);
    expect(await first).toEqual({ ok: false, code: 'failed' });
    expect(s.spawns).toHaveLength(1);
  });

  it('start sweeps only stale photos temp folders', async () => {
    const stale = nodePath.join(tempRoot, `${PHOTOS_TEMP_PREFIX}old`);
    const fresh = nodePath.join(tempRoot, `${PHOTOS_TEMP_PREFIX}new`);
    const other = nodePath.join(tempRoot, 'someone-else');
    for (const path of [stale, fresh, other]) mkdirSync(path);
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    utimesSync(stale, old, old);
    utimesSync(other, old, old);
    await setup('ok').section.start?.();
    expect([existsSync(stale), existsSync(fresh), existsSync(other)]).toEqual([false, true, true]);
  });
});

describe('parseHelperLine', () => {
  it('reads the last line and refuses anything unknown', () => {
    expect(parseHelperLine('noise\n{"status":"ok","files":["a.jpg",3]}\n')).toMatchObject({ status: 'ok', files: ['a.jpg'], left: [] });
    expect(parseHelperLine('{"status":"denied"}')).toEqual({ status: 'denied', files: [] });
    expect(parseHelperLine('{"status":"weird"}').status).toBe('failed');
    expect(parseHelperLine('[]').status).toBe('failed');
    expect(parseHelperLine('').status).toBe('failed');
  });
});
});
