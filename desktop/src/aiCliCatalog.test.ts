import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseResponse } from '../../src/lib/platform/host/desktopBridgeContract';
import {
  candidatePaths,
  CODEX_CONFIG_OVERRIDES,
  CODEX_TOOLS_OFF,
  CODEX_TOOLS_PROBE_ARGS,
  codexRunOverrides,
  codexToolsCleared,
  codexToolsProbeArgs,
  detectAiCatalog,
  INHERITED_ENV_KEYS,
  isSafeExecutable,
  judgeCodexTools,
  nodeCatalogDeps,
  parseOllamaList,
  parseVersion,
  scrubbedEnvironment,
  type CatalogDeps,
} from './aiCliCatalog';

// codex `debug prompt-input` output in the shape codex 0.174.0 prints (fix round 2).
const PERMISSIONS = '<permissions instructions>\nFilesystem sandboxing defines which files can be read or written. `sandbox_mode` is `read-only`: The sandbox only permits reading files. Network access is restricted.\nApproval policy is currently never. Do not provide the `sandbox_permissions` for any reason, commands will be rejected.\n</permissions instructions>';
const CONTAINER = 'Run JavaScript code to orchestrate/compose tool calls\n- Evaluates the provided JavaScript code in a fresh V8 isolate as an async module.\n- Runs raw JavaScript -- no Node, no file system, no network access, no console.\n';
const nested = (names: readonly string[]) => names.map(name => `### \`${name}\`\nDescription.\n\nexec tool declaration:\n\`\`\`ts\ndeclare const tools: { ${name}(input: string): Promise<unknown>; };\n\`\`\`\n`).join('\n');
const CLEAN_NESTED = ['apply_patch', 'list_mcp_resource_templates', 'list_mcp_resources', 'read_mcp_resource', 'clock__curr_time'];
const SPAWN_PARAMS = { type: 'object', properties: { message: { type: 'string' }, task_name: { type: 'string' } }, required: ['message'], additionalProperties: false };
const SPAWN_WITH_MODEL = { ...SPAWN_PARAMS, properties: { ...SPAWN_PARAMS.properties, model: { type: 'string', description: 'Model override for the new agent.' } } };
const fixture = (nestedNames: readonly string[], extraFunctions: readonly string[] = [], permissions = PERMISSIONS, spawnParams: object = SPAWN_PARAMS) => JSON.stringify([
  { type: 'additional_tools', id: 'at_1', role: 'developer', tools: [
    { type: 'namespace', name: 'functions', description: '', tools: [
      { type: 'custom', name: 'exec', description: CONTAINER + nested(nestedNames) },
      ...['wait', 'request_user_input', 'request_user_input_async', 'send_message_to_user_async', ...extraFunctions]
        .map(name => ({ type: 'function', name, description: 'd' })),
    ] },
    { type: 'namespace', name: 'collaboration', description: 'Tools for spawning and managing sub-agents.', tools: [
      'followup_task', 'interrupt_agent', 'list_agents', 'send_message', 'wait_agent',
    ].map((name): Record<string, unknown> => ({ type: 'function', name, description: 'd' })).concat([{ type: 'function', name: 'spawn_agent', description: 'd', parameters: spawnParams }]) },
  ] },
  { type: 'message', role: 'developer', content: [{ type: 'input_text', text: permissions }] },
  { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'ping' }] },
]);

// Stub binaries only, in a fake home under the temp folder: no live CLI is run.
let home = '';
beforeAll(() => { home = mkdtempSync(nodePath.join(tmpdir(), 'ai-catalog-test-')); });
afterAll(() => { rmSync(home, { recursive: true, force: true }); });

function stub(relative: string, body: string, mode = 0o755): string {
  const path = nodePath.join(home, relative);
  mkdirSync(nodePath.dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, mode);
  return path;
}

/** The real stat and probe, with the candidate list rooted at the fake home only. */
function depsAt(): CatalogDeps {
  const real = nodeCatalogDeps();
  const allowed = new Set(Object.values(candidatePaths(home)).flat().filter(path => path.startsWith(home)));
  return { ...real, home, platform: 'darwin', stat: path => (allowed.has(path) ? real.stat(path) : Promise.resolve(null)), probeCodexTools: async () => fixture(CLEAN_NESTED) };
}

describe('aiCliCatalog', () => {
  it('finds stub CLIs at the fixed ~/.local/bin and npm-global locations and reads --version', async () => {
    stub('.local/bin/codex', 'echo "codex-cli 0.153.4"');
    stub('.npm-global/bin/claude', 'echo "2.1.9 (Claude Code)"');
    stub('.local/bin/agy', 'echo broken >&2; exit 2');
    stub('.local/bin/ollama', 'if [ "$1" = list ]; then printf "NAME ID SIZE MODIFIED\\nllama3.2:latest abc 2GB now\\nqwen2.5-vl:7b def 5GB now\\n"; fi');
    const catalog = await detectAiCatalog(depsAt());
    expect(catalog.clis).toEqual([{ id: 'codex', version: '0.153.4' }, { id: 'claude', version: '2.1.9' }]);
    expect(catalog.local.map(entry => entry.id)).toEqual(['ollama:llama3.2:latest', 'ollama:qwen2.5-vl:7b']);
    expect(parseResponse('ai.list', { ok: true, value: { clis: catalog.clis, local: catalog.local } }).ok).toBe(true);
    expect(catalog.runnable.get('codex')?.path).toBe(nodePath.join(home, '.local/bin/codex'));
    expect(catalog.runnable.has('agy')).toBe(false);
    expect(catalog.runnable.get('ollama:qwen2.5-vl:7b')).toMatchObject({ kind: 'ollama', model: 'qwen2.5-vl:7b' });
  });

  it('skips a world- or group-writable candidate and a folder', async () => {
    expect(isSafeExecutable({ isFile: true, mode: 0o100755 })).toBe(true);
    expect(isSafeExecutable({ isFile: true, mode: 0o100777 })).toBe(false);
    expect(isSafeExecutable({ isFile: true, mode: 0o100775 })).toBe(false);
    expect(isSafeExecutable({ isFile: true, mode: 0o100644 })).toBe(false);
    expect(isSafeExecutable({ isFile: false, mode: 0o040755 })).toBe(false);
    expect(isSafeExecutable(null)).toBe(false);
    const writable = stub('.local/bin/agy', 'echo 9.9.9', 0o777);
    chmodSync(writable, 0o777);
    const catalog = await detectAiCatalog(depsAt());
    expect(catalog.runnable.has('agy')).toBe(false);
  });

  it('probes --version with a 5 s timeout and never names a config or credential path', async () => {
    const probes: { file: string; args: readonly string[]; timeoutMs: number }[] = [];
    const statted: string[] = [];
    await detectAiCatalog({
      home: '/Users/person', platform: 'darwin',
      stat: async (path) => { statted.push(path); return { isFile: true, mode: 0o100755 }; },
      probe: async (file, args, timeoutMs) => { probes.push({ file, args, timeoutMs }); return '1.0.0'; },
      probeCodexTools: async () => fixture(CLEAN_NESTED),
    }, new Map());
    expect(probes.filter(probe => probe.args[0] === '--version').map(probe => probe.timeoutMs)).toEqual([5000, 5000, 5000, 5000, 5000]); // codex, then every claude candidate (newest wins; agy is not offered)
    for (const path of [...statted, ...probes.map(probe => probe.file)]) {
      expect(path).not.toMatch(/\/\.(codex|claude|gemini|config|antigravity|ollama)\//u);
      expect(path).toMatch(/\/(codex|claude|agy|ollama)$/u);
    }
  });

  it('a hanging --version is cut off and the CLI left out', async () => {
    const real = nodeCatalogDeps();
    const path = stub('hang/codex', 'sleep 30');
    const started = Date.now();
    await expect(real.probe(path, ['--version'], 300)).rejects.toThrow('probe failed');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('parses versions and ollama lists defensively', () => {
    expect(parseVersion('codex-cli 0.153.4\n')).toBe('0.153.4');
    expect(parseVersion('\n  v1.2.3-beta.1 build\n')).toBe('1.2.3-beta.1');
    expect(parseVersion('')).toBeNull();
    expect(parseVersion('nightly')).toBe('nightly');
    expect(parseOllamaList('NAME ID\n-bad x\nok:1 y\nok:1 z\n../evil x\n')).toEqual(['ok:1']);
  });

  it('the scrubbed environment carries the allowlist and a fixed PATH only', () => {
    const env = scrubbedEnvironment({ HOME: '/h', PATH: '/evil', OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', GEMINI_API_KEY: 'k', LANG: 'C' });
    expect(Object.keys(env).sort()).toEqual(['HOME', 'LANG', 'PATH']);
    expect(env.PATH).not.toContain('/evil');
    expect(INHERITED_ENV_KEYS.some(key => /KEY|TOKEN|SECRET/u.test(key))).toBe(false);
  });
});

describe('fix round 1: nothing a local entry runs leaves the Mac', () => {
  const LIST = 'NAME  ID  SIZE  MODIFIED\nllava:7b  8dd30f6b0cb1  4.7 GB  2 days ago\ngpt-oss:120b-cloud  569662207105  -  1 day ago\nqwen3-coder:cloud  aa11bb22cc33  -  1 day ago\n';
  it('an Ollama cloud model is not offered as a local, on-this-Mac source', async () => {
    expect(parseOllamaList(LIST)).toEqual(['llava:7b']);
    const catalog = await detectAiCatalog({ home: '/h', platform: 'darwin',
      stat: async path => (path === '/opt/homebrew/bin/ollama' ? { isFile: true, mode: 0o755 } : null), probe: async () => LIST, probeCodexTools: async () => fixture(CLEAN_NESTED) });
    expect(catalog.local.map(entry => entry.id)).toEqual(['ollama:llava:7b']);
    expect([...catalog.runnable.keys()]).toEqual(['ollama:llava:7b']);
  });
  it('agy is not offered until a tools-off mode is proven for it', async () => {
    const catalog = await detectAiCatalog({ home: '/h', platform: 'darwin',
      stat: async path => (/\/(agy|codex)$/u.test(path) ? { isFile: true, mode: 0o755 } : null), probe: async () => '1.2.3\n', probeCodexTools: async () => fixture(CLEAN_NESTED) }, new Map());
    expect(catalog.clis.map(cli => cli.id)).toEqual(['codex']);
    expect(catalog.runnable.has('agy')).toBe(false);
  });
});

// Fix round 2: codex is offered only when its own rendering of the model-visible tool list, under exactly the run's
// overrides (`codex debug prompt-input`: no model call), shows no command, image-reading, browser, MCP-server or
// unknown tool. The fixtures copy the shape codex 0.174.0 prints.
describe('fix round 2: codex is offered only on a clean tools probe', () => {
  it('judges fixture tool lists: clean offered; exec tool, view_image, unparseable withheld', () => {
    expect(judgeCodexTools(fixture(CLEAN_NESTED)).offered).toBe(true);
    const exec = judgeCodexTools(fixture([...CLEAN_NESTED, 'exec_command', 'write_stdin']));
    expect(exec).toMatchObject({ offered: false });
    expect(exec.blocked).toEqual(expect.arrayContaining(['exec/exec_command', 'exec/write_stdin']));
    expect(judgeCodexTools(fixture([...CLEAN_NESTED, 'view_image']))).toMatchObject({ offered: false, blocked: ['exec/view_image'] });
    expect(judgeCodexTools('codex-cli 0.174.0\n{not json')).toMatchObject({ offered: false, blocked: ['unparseable'] });
  });

  it('withholds a top-level shell, an MCP server tool, an unknown tool, a writable apply_patch and an unrecognised exec', () => {
    expect(judgeCodexTools(fixture(CLEAN_NESTED, ['shell'])).offered).toBe(false);
    expect(judgeCodexTools(fixture([...CLEAN_NESTED, 'mcp__files__read_file'])).offered).toBe(false);
    expect(judgeCodexTools(fixture(CLEAN_NESTED, ['brand_new_tool'])).offered).toBe(false);
    expect(judgeCodexTools(fixture(CLEAN_NESTED, [], PERMISSIONS.replace('`read-only`', '`workspace-write`')))).toMatchObject({ offered: false, blocked: ['exec/apply_patch'] });
    expect(judgeCodexTools(fixture(CLEAN_NESTED).replace('no file system, no network access', 'full access')).offered).toBe(false);
    expect(judgeCodexTools(JSON.stringify([{ type: 'message', role: 'user', content: [] }])).offered).toBe(false); // no tool list at all
    expect(judgeCodexTools(fixture([])).offered).toBe(false); // a container whose nested list cannot be read
  });

  it('detection runs the probe with exactly the run overrides, offers codex only on a clean list, caches per version, fails closed', async () => {
    const calls: (readonly string[])[] = [];
    let output: string | Error = fixture(CLEAN_NESTED);
    let version = '0.174.0';
    const verdicts = new Map<string, boolean>();
    const deps: CatalogDeps = {
      home: '/h', platform: 'darwin',
      stat: async path => (path === '/opt/homebrew/bin/codex' ? { isFile: true, mode: 0o755 } : null),
      probe: async () => `codex-cli ${version}\n`,
      probeCodexTools: async (_path, args) => { calls.push(args); if (output instanceof Error) throw output; return output; },
    };
    expect((await detectAiCatalog(deps, verdicts)).clis).toEqual([{ id: 'codex', version: '0.174.0' }]);
    expect(calls).toEqual([CODEX_TOOLS_PROBE_ARGS]); // the empty home only; the own home waits for a run (round 4)
    expect(CODEX_TOOLS_PROBE_ARGS.slice(0, 2)).toEqual(['debug', 'prompt-input']);
    expect(CODEX_TOOLS_PROBE_ARGS.slice(2, -1)).toEqual([...CODEX_CONFIG_OVERRIDES]);
    await detectAiCatalog(deps, verdicts);
    expect(calls).toHaveLength(1); // cached for 0.174.0
    version = '0.175.0';
    output = fixture([...CLEAN_NESTED, 'view_image']);
    const withheld = await detectAiCatalog(deps, verdicts);
    expect(calls).toHaveLength(2);
    expect(withheld.clis).toEqual([]);
    expect(withheld.runnable.has('codex')).toBe(false);
    version = '0.176.0';
    output = new Error('probe failed');
    expect((await detectAiCatalog(deps, verdicts)).runnable.has('codex')).toBe(false);
    output = fixture(CLEAN_NESTED);
    expect((await detectAiCatalog(deps, verdicts)).runnable.has('codex')).toBe(true); // a failed probe is not cached
    expect(calls).toHaveLength(4);
  });

  it('the real probe runs codex in an empty throwaway CODEX_HOME (also its cwd), no shell, scrubbed env, then removes it', async () => {
    const path = stub('probe/codex', 'printf "%s\\n%s\\n%s\\n%s\\n" "$CODEX_HOME" "$(pwd -P)" "$(ls -A "$CODEX_HOME" | wc -l | tr -d " ")" "${OPENAI_API_KEY:-none} $*"');
    process.env.OPENAI_API_KEY = 'sk-KEY-SENTINEL-round2';
    try {
      const [codexHome, cwd, entries, rest] = (await nodeCatalogDeps().probeCodexTools(path, ['debug', 'prompt-input', 'ping'], 'throwaway')).split('\n');
      expect(nodePath.basename(codexHome!)).toMatch(/^gimpshop-codex-probe-/u);
      expect(cwd!.endsWith(nodePath.basename(codexHome!))).toBe(true);
      expect(entries).toBe('0');
      expect(rest).toBe('none debug prompt-input ping');
      expect(existsSync(codexHome!)).toBe(false);
    } finally {
      delete process.env.OPENAI_API_KEY;
    }
  });

  it('the overrides turn view_image and code_mode off', () => {
    expect(CODEX_TOOLS_OFF).toEqual(expect.arrayContaining(['view_image', 'code_mode', 'shell_tool', 'unified_exec']));
    expect(CODEX_CONFIG_OVERRIDES).toEqual(expect.arrayContaining(['-c', 'features.view_image=false', 'sandbox_mode="read-only"', 'approval_policy="never"', 'mcp_servers={}']));
  });
});

// Fix round 3 (orchestrator ruling 2026-12-11 #2): tool lists are per model, sub-agents may pick a model, and the run's
// codex home may add tools: the verdict is per (path, version, model) and needs both probes clean.
describe('fix round 3: the verdict covers the run model and the codex home the run uses', () => {
  it('a spawn_agent that accepts a model override withholds codex (sub-agents are not pinned to the probed model)', () => {
    expect(judgeCodexTools(fixture(CLEAN_NESTED, [], PERMISSIONS, SPAWN_WITH_MODEL))).toMatchObject({ offered: false, blocked: ['collaboration/spawn_agent'] });
    expect(judgeCodexTools(fixture(CLEAN_NESTED, [], PERMISSIONS, { ...SPAWN_PARAMS, additionalProperties: true })).offered).toBe(false);
    expect(judgeCodexTools(fixture([...CLEAN_NESTED, 'spawn_agent'])).offered).toBe(false); // nested: schema unseen
    expect(judgeCodexTools(fixture(CLEAN_NESTED)).offered).toBe(true);
  });

  it('probes carry the run model, both homes are probed, verdicts are per model, and any unclean probe withholds', async () => {
    const calls: { args: readonly string[]; home: string }[] = [];
    const outputs: Record<string, string> = {};
    const deps: CatalogDeps = {
      home: '/h', platform: 'darwin', stat: async () => null, probe: async () => '',
      probeCodexTools: async (_path, args, home) => {
        calls.push({ args, home });
        return outputs[`${home}:${args.includes('model="gpt-5.5"') ? 'gpt-5.5' : 'default'}`] ?? fixture(CLEAN_NESTED);
      },
    };
    const verdicts = new Map<string, boolean>();
    expect(codexToolsProbeArgs('gpt-5.5')).toEqual(['debug', 'prompt-input', ...codexRunOverrides('gpt-5.5')!, 'ping']);
    expect(codexRunOverrides('gpt-5.5')!.slice(-2)).toEqual(['-c', 'model="gpt-5.5"']);
    expect(codexRunOverrides('bad"model')).toBeNull();
    expect(await codexToolsCleared(deps, '/c', '1', undefined, verdicts)).toBe(true);
    expect(calls.map(call => call.home).sort()).toEqual(['own', 'throwaway']);
    outputs['throwaway:gpt-5.5'] = '[{"type":"message","role":"user","content":[]}]'; // no tool list for that model
    expect(await codexToolsCleared(deps, '/c', '1', 'gpt-5.5', verdicts)).toBe(false);
    expect(calls.slice(2).every(call => call.args.includes('model="gpt-5.5"'))).toBe(true);
    expect(await codexToolsCleared(deps, '/c', '1', undefined, verdicts)).toBe(true); // default still cached clean
    expect(calls).toHaveLength(4);
    outputs['own:default'] = fixture([...CLEAN_NESTED, 'exec_command']); // a tool only the person's codex home adds
    expect(await codexToolsCleared(deps, '/c', '2', undefined, verdicts)).toBe(false);
    expect(await codexToolsCleared(deps, '/c', '3', 'bad"model', verdicts)).toBe(false);
  });

  it('the real probe in the own home keeps the person\'s codex home (no CODEX_HOME) and still runs in a throwaway cwd', async () => {
    const path = stub('probe/codex-own', 'printf "%s|%s" "${CODEX_HOME:-unset}" "$(pwd -P)"');
    const [codexHome, cwd] = (await nodeCatalogDeps().probeCodexTools(path, ['x'], 'own')).split('|');
    expect(codexHome).toBe('unset');
    expect(nodePath.basename(cwd!)).toMatch(/^gimpshop-codex-probe-/u);
    expect(existsSync(cwd!)).toBe(false);
  });
});

// Fix round 4 (review 2; orchestrator ruling 2026-12-11 #3): the own-home half is never trusted from a cache, and the
// own-home probe (which reaches codex's provider with the person's sign-in) never runs before consent.
describe('fix round 4: own-home probe fresh at every run, never at catalogue time', () => {
  const recordingDeps = (outputs: Record<string, string>, calls: string[]): CatalogDeps => ({
    home: '/h', platform: 'darwin',
    stat: async path => (path === '/opt/homebrew/bin/codex' ? { isFile: true, mode: 0o755 } : null),
    probe: async () => 'codex-cli 0.174.0\n',
    probeCodexTools: async (_path, _args, home) => { calls.push(home); return outputs[home] ?? fixture(CLEAN_NESTED); },
  });

  it('a tool the person\'s codex home adds after a clean verdict withholds the next run (own home re-probed every call)', async () => {
    const outputs: Record<string, string> = {};
    const calls: string[] = [];
    const deps = recordingDeps(outputs, calls);
    const verdicts = new Map<string, boolean>();
    expect(await codexToolsCleared(deps, '/c', '1', undefined, verdicts)).toBe(true);
    outputs.own = fixture([...CLEAN_NESTED, 'exec_command']);
    expect(await codexToolsCleared(deps, '/c', '1', undefined, verdicts)).toBe(false);
    outputs.own = '[]';
    expect(await codexToolsCleared(deps, '/c', '1', undefined, verdicts)).toBe(false); // unparseable own home refuses
    delete outputs.own;
    expect(await codexToolsCleared(deps, '/c', '1', undefined, verdicts)).toBe(true);
    expect(calls.filter(home => home === 'throwaway')).toHaveLength(1); // the empty-home half stays cached
    expect(calls.filter(home => home === 'own')).toHaveLength(4);
  });

  it('detection never runs the own-home probe and lists codex as needs-check, not offered', async () => {
    const calls: string[] = [];
    const catalog = await detectAiCatalog(recordingDeps({}, calls), new Map());
    expect(calls).toEqual(['throwaway']);
    expect(catalog.runnable.get('codex')).toMatchObject({ kind: 'codex', check: 'at-run' });
    expect(catalog.needsCheck).toEqual(['codex']);
    expect(catalog.clis).toEqual([{ id: 'codex', version: '0.174.0' }]);
  });

  it('a dirty empty-home probe still withholds codex at catalogue time, with no own-home probe', async () => {
    const calls: string[] = [];
    const catalog = await detectAiCatalog(recordingDeps({ throwaway: fixture([...CLEAN_NESTED, 'view_image']) }, calls), new Map());
    expect(calls).toEqual(['throwaway']);
    expect(catalog.runnable.has('codex')).toBe(false);
  });
});

// rec-polish bug 1: an old claude earlier on the candidate list must not hide the newer one the person runs.
describe('rec-polish: the newest installed claude is listed and run', () => {
  it('lists and runs ~/.local/bin/claude 2.1.346 over an older /opt/homebrew/bin/claude 2.1.37', async () => {
    const versions: Record<string, string> = {
      '/opt/homebrew/bin/claude': '2.1.37 (Claude Code)\n',
      '/h/.local/bin/claude': '2.1.346 (Claude Code)\n',
    };
    const catalog = await detectAiCatalog({ home: '/h', platform: 'darwin',
      stat: async path => (path in versions ? { isFile: true, mode: 0o755 } : null),
      probe: async path => versions[path] ?? '', probeCodexTools: async () => fixture(CLEAN_NESTED) }, new Map());
    expect(catalog.clis).toEqual([{ id: 'claude', version: '2.1.346' }]);
    expect(catalog.runnable.get('claude')).toMatchObject({ path: '/h/.local/bin/claude', version: '2.1.346' });
  });
});
