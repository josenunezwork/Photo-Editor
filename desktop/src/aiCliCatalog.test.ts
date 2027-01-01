import { APP_SHORT_NAME } from './brand';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi, afterEach, beforeEach } from 'vitest';

import { parseResponse, DESKTOP_CHANNELS, DESKTOP_EVENTS } from '../../src/lib/platform/host/desktopBridgeContract';
import { OWN_PATH_CASES } from '../../scripts/generalImageWorker/__fixtures__/ownPathCases';
import {
  candidatePaths,
  canRunCli,
  cliSearchPath,
  refusedAt,
  resolveOwnPath,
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
  SCRUBBED_PATH,
  type CliFiles,
} from './aiCliCatalog';
import {
  accountCandidates,
  accountRefusal,
  createCliAccounts,
  nodeCliAccountsDeps,
  OPEN,
  SIGN_IN_ARGV,
  SIGN_IN_CLEANUP_MS,
  signInScript,
  statusSandboxProfile,
  type CliAccountsDeps,
  type ProbeOutcome,
} from './cliAccounts';
import {
  aliveReason,
  closeAction,
  hiddenNotice,
  quitSheet,
  unsavedChangesMessage,
  type AliveReason,
} from './stayAlive';
import {
  createGrantStore,
  displayName,
  FolderError,
  GRANTS_FILE_NAME,
  parseGrantsFile,
  refusedRoot,
  resolveInside,
  type FolderGrantRecord,
  type GrantStoreOptions,
} from './folderGrants';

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

describe('CLIs installed with a version manager', () => {
  let person = '';
  beforeEach(() => { person = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'ai-managers-test-'))); });
  afterEach(() => { rmSync(person, { recursive: true, force: true }); });

  const put = (relative: string, body: string, mode = 0o755): string => {
    const path = nodePath.join(person, relative);
    mkdirSync(nodePath.dirname(path), { recursive: true, mode: 0o755 });
    writeFileSync(path, body);
    chmodSync(path, mode);
    return path;
  };
  /** The real file checks and the real `--version` probe, for files in the fake home only. */
  const detect = (codexTools: CatalogDeps['probeCodexTools'] = async () => fixture(CLEAN_NESTED)) => {
    const real = nodeCatalogDeps();
    return detectAiCatalog({
      ...real, home: person, platform: 'darwin', probeCodexTools: codexTools,
      stat: path => (path.startsWith(person) ? real.stat(path) : Promise.resolve(null)),
    }, new Map());
  };
  const says = (version: string) => `#!/bin/sh\necho "${version} (Claude Code)"\n`;
  const NVM = '.nvm/versions/node';

  it.each([
    ['nvm', `${NVM}/v22.4.1/bin/claude`],
    ['fnm', '.local/share/fnm/node-versions/v22.4.1/installation/bin/claude'],
    ['fnm, older folder', '.fnm/node-versions/v22.4.1/installation/bin/claude'],
    ['fnm, macOS folder', 'Library/Application Support/fnm/node-versions/v22.4.1/installation/bin/claude'],
    ['Bun', '.bun/bin/claude'],
    ['pnpm', 'Library/pnpm/bin/claude'],
    ['pnpm 10', 'Library/pnpm/claude'],
    ['the older local install', '.claude/local/claude'],
  ])('finds claude installed only with %s', async (_name, relative) => {
    const path = put(relative, says('2.1.346'));
    const catalog = await detect();
    expect(catalog.clis).toEqual([{ id: 'claude', version: '2.1.346' }]);
    expect(catalog.runnable.get('claude')?.path).toBe(path);
    expect(accountCandidates(person).claude).toContain(path);
  });

  it('the newest of two copies wins, whichever Node holds it', async () => {
    put(`${NVM}/v24.0.0/bin/claude`, says('2.1.37'));
    const newest = put(`${NVM}/v9.9.0/bin/claude`, says('2.1.346'));
    expect((await detect()).runnable.get('claude')).toMatchObject({ path: newest, version: '2.1.346' });
  });

  it('lists the newest Node first, by number, and only folders named like a version', () => {
    for (const name of ['v9.9.0', 'v22.4.1', 'v22.10.0', 'system', 'v1.0.0; x']) put(`${NVM}/${name}/bin/codex`, says('1.0.0'));
    const found = candidatePaths(person).codex.filter(path => path.includes('/.nvm/')).map(path => path.split('/').at(-3));
    expect(found).toEqual(['v22.10.0', 'v22.4.1', 'v9.9.0']);
  });

  it('refuses a file, or any folder on the way to it or to its target, that others can write', async () => {
    const bin = put(`${NVM}/v22.4.1/bin/claude`, says('2.1.346'));
    expect(candidatePaths(person).claude).toContain(bin);
    for (const path of [bin, nodePath.dirname(bin), nodePath.join(person, NVM), nodePath.join(person, '.nvm')]) {
      for (const mode of [0o775, 0o757]) {
        chmodSync(path, mode);
        expect(candidatePaths(person).claude, `${path} ${mode.toString(8)}`).not.toContain(bin);
        expect((await detect()).clis).toEqual([]);
      }
      chmodSync(path, 0o755);
    }
    rmSync(bin);
    const target = put('shared/pkg/cli', says('2.1.346'));
    symlinkSync(target, bin);
    expect(candidatePaths(person).claude).toContain(bin);
    chmodSync(nodePath.dirname(target), 0o777);
    expect(candidatePaths(person).claude).not.toContain(bin);
  });

  it.each(OWN_PATH_CASES.filter(entry => !entry.macOnly || process.platform === 'darwin'))('follows every link: $name', ({ build }) => {
    const { path, real } = build(person);
    expect(resolveOwnPath(path)).toBe(real);
  });

  it.each(OWN_PATH_CASES.filter(entry => entry.answers !== undefined))('runs by the path it was found at, or not at all: $name', async ({ build, answers }) => {
    const { path } = build(person);
    const ran = await nodeCatalogDeps().probe(path, ['--version'], 5000).then(text => text.trim(), () => null);
    expect(ran).toBe(answers);
    expect(canRunCli(path)).toBe(answers !== null);
    expect(candidatePaths(person).claude.includes(path)).toBe(answers !== null);
    // Sign-in finds its copy with this stat, then starts it by the same path.
    expect((await nodeCliAccountsDeps(nodePath.join(person, 'data')).stat(path)) !== null).toBe(answers !== null);
    expect(signInScript(path, 'claude')).toContain(`\nexec '${path}' auth login\n`);
  });

  it('names the folder a tool was refused for, and says nothing of one that is absent or cannot run', async () => {
    const list = async () => (await createCliAccounts({ ...nodeCliAccountsDeps(nodePath.join(person, 'data')), home: person, refusedAt: id => accountRefusal(id, person),
      stat: path => (path.startsWith(person) ? nodeCliAccountsDeps(nodePath.join(person, 'data')).stat(path) : Promise.resolve(null)) }).list()).clis;
    const agy = put('.local/bin/agy', says('1.5.29'));
    // A launcher script's answer is not the version of what it starts next, so none is given.
    expect((await list()).find(cli => cli.id === 'agy')).toEqual({ id: 'agy', installed: true, signedIn: 'unknown' });
    chmodSync(nodePath.dirname(agy), 0o775);
    const refused = (await list()).find(cli => cli.id === 'agy');
    expect(refused).toEqual({ id: 'agy', installed: false, signedIn: 'unknown', refusedAt: '~/.local/bin' });
    expect(parseResponse('accounts.list', { ok: true, value: { clis: [refused] } }).ok).toBe(true);
    chmodSync(nodePath.dirname(agy), 0o755);
    // Through a link, the folder that is open, not the one the link is in; and by the name the home has or the one it leads to.
    symlinkSync(put('shared/deep/cli', says('0.65.0')), nodePath.join(person, '.local/bin/gemini'));
    chmodSync(nodePath.join(person, 'shared'), 0o777);
    expect(accountRefusal('gemini', person)).toBe('~/shared');
    const named = `${person}-link`;
    symlinkSync(person, named);
    try { expect(accountRefusal('gemini', named)).toBe('~/shared'); } finally { rmSync(named); }
    // A version manager's copy, a file that is itself open, and one that could not run anyway.
    chmodSync(put(`${NVM}/v22.4.1/bin/claude`, says('2.1.346')), 0o757);
    expect(accountRefusal('claude', person)).toBe(`~/${NVM}/v22.4.1/bin/claude`);
    // One tool's refusal does not hide another in the same folder.
    const gemini = nodePath.join(person, '.local/bin/gemini');
    chmodSync(agy, 0o757);
    expect(accountCandidates(person).agy).not.toContain(agy);
    expect(accountCandidates(person).gemini).toContain(gemini);
    chmodSync(agy, 0o644);
    expect(accountRefusal('agy', person)).toBeNull();
    rmSync(agy);
    expect((await list()).find(cli => cli.id === 'agy')).toEqual({ id: 'agy', installed: false, signedIn: 'unknown' });
  });

  it('says nothing of a leftover link, or of a link to something that is no program, on the way through an open folder', () => {
    mkdirSync(nodePath.join(person, '.local/bin'), { recursive: true, mode: 0o755 });
    const cli = put('shared/cli', says('1.0.0')), at = nodePath.join(person, '.local/bin/agy');
    symlinkSync(cli, at);
    chmodSync(nodePath.dirname(cli), 0o777);
    expect(accountRefusal('agy', person)).toBe('~/shared');
    chmodSync(cli, 0o644);
    expect(accountRefusal('agy', person)).toBeNull();
    rmSync(cli);
    expect(accountRefusal('agy', person)).toBeNull();
    mkdirSync(cli);
    expect(accountRefusal('agy', person)).toBeNull();
    expect(canRunCli(at)).toBe(false);
  });

  it.runIf(process.platform === 'darwin')('writes the home as ~ however a link spells it, and never the account name', () => {
    mkdirSync(nodePath.join(person, '.local/bin'), { recursive: true, mode: 0o755 });
    chmodSync(nodePath.dirname(put('shared/cli', says('1.0.0'))), 0o777);
    const name = nodePath.basename(person), at = nodePath.join(person, '.local/bin/agy');
    const outside = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'refusal-out-')));
    try {
      for (const spelled of [person, `/System/Volumes/Data${person}`, nodePath.join(nodePath.dirname(person), name.toUpperCase())]) {
        rmSync(at, { force: true });
        symlinkSync(`${spelled}/shared/cli`, at);
        for (const home of [person, `${person}/`]) expect(accountRefusal('agy', home), spelled).toBe('~/shared');
      }
      const theirs = nodePath.join(outside, `${name}-tools`);
      mkdirSync(theirs);
      writeFileSync(nodePath.join(theirs, 'cli'), says('1.0.0'), { mode: 0o755 });
      chmodSync(theirs, 0o777);
      rmSync(at);
      symlinkSync(nodePath.join(theirs, 'cli'), at);
      expect(accountRefusal('agy', person)).toBe(`${outside}/\u2026`);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });

  it.runIf(process.platform === 'darwin')('names the entry whose access list lets others in, and nothing when the lists cannot be read', () => {
    const folder = nodePath.join(person, '.local/bin');
    const cli = put('.local/bin/agy', says('1.5.29'));
    execFileSync('/bin/chmod', ['+a', 'everyone allow add_file', folder]);
    expect(accountRefusal('agy', person)).toBe('~/.local/bin');
    execFileSync('/bin/chmod', ['-N', folder]);
    const kinds = (at: string) => (at === cli ? 'file' as const : 'folder' as const);
    const files = (othersMayWrite: CliFiles['othersMayWrite']): CliFiles => ({ uid: 501, list: () => [], readlink: () => null, othersMayWrite,
      lstat: at => ({ kind: kinds(at), mode: 0o755, uid: 501, gid: 20 }) });
    expect(refusedAt(cli, files(() => true))).toBeNull();
    expect(canRunCli(cli, files(() => true))).toBe(false);
  });

  it('checks again just before a run: a folder opened up after detection runs nothing', async () => {
    const real = put('safe/cli', says('2.1.346'));
    const cli = nodePath.join(person, '.local/bin/claude');
    mkdirSync(nodePath.dirname(cli), { recursive: true });
    symlinkSync(real, cli);
    expect((await detect()).runnable.get('claude')?.path).toBe(cli);
    chmodSync(nodePath.dirname(real), 0o777);
    await expect(nodeCatalogDeps().probe(cli, ['--version'], 5000)).rejects.toThrow('probe failed');
    await expect(nodeCliAccountsDeps(nodePath.join(person, 'data')).version(cli)).rejects.toThrow('version failed');
  });

  it.each([
    ['/opt/homebrew', '/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js'],
    ['/opt/homebrew', '/opt/homebrew/Cellar/codex/1.0.0/bin/codex'],
    ['/usr/local', '/usr/local/lib/node_modules/@openai/codex/bin/codex.js'],
  ])('Homebrew in %s: the admin group may write inside it, and nobody else anywhere (%s)', (prefix, program) => {
    type Entry = NonNullable<ReturnType<CliFiles['lstat']>>;
    const cli = `${prefix}/bin/codex`;
    /** Every folder in the prefix is `drwxrwxr-x admin`, as Homebrew leaves them. */
    const world = (links: Record<string, string>, over: Record<string, Partial<Entry>> = {}, aclOn = ''): CliFiles => ({
      uid: 501,
      list: () => [],
      readlink: at => links[at] ?? null,
      othersMayWrite: paths => paths.includes(aclOn),
      lstat: (at) => {
        const kind = at in links ? 'link' : at === program || at === '/h/safe/cli' ? 'file' : 'folder';
        const brewed = at.startsWith(`${prefix}/`);
        return { kind, mode: brewed ? 0o775 : 0o755, uid: 501, gid: brewed ? 80 : 20, ...over[at] };
      },
    });
    const inside = { [cli]: program };
    const lib = nodePath.dirname(nodePath.dirname(program));
    expect(canRunCli(cli, world(inside))).toBe(true);
    expect(canRunCli(cli, world(inside, { [lib]: { mode: 0o777 } }))).toBe(false);
    expect(canRunCli(cli, world(inside, { [program]: { mode: 0o777 } }))).toBe(false);
    expect(canRunCli(cli, world(inside, { [lib]: { gid: 20 } }))).toBe(false);
    expect(canRunCli(cli, world(inside, { [lib]: { uid: 502 } }))).toBe(false);
    expect(canRunCli(cli, world(inside, {}, lib))).toBe(false);
    // Out of the prefix, the full rule: neither an open folder nor an admin-writable one.
    const out = { [cli]: '/h/shared/hop', '/h/shared/hop': '/h/safe/cli' };
    expect(canRunCli(cli, world(out))).toBe(true);
    expect(canRunCli(cli, world(out, { '/h/shared': { mode: 0o777 } }))).toBe(false);
    expect(canRunCli(cli, world(out, { '/h/shared': { mode: 0o775, gid: 80 } }))).toBe(false);
    // Nothing in the home gets it, nor a folder whose name only starts like the prefix.
    for (const folder of ['/h/.local/bin', `${prefix}-old/bin`]) {
      const own = { [`${folder}/codex`]: '/h/safe/cli' };
      expect(canRunCli(`${folder}/codex`, world(own))).toBe(true);
      expect(canRunCli(`${folder}/codex`, world(own, { [folder]: { mode: 0o775, gid: 80 } }))).toBe(false);
    }
  });

  it('finds a CLI under an old Node behind many newer ones without it, and still lists at most 12', () => {
    const old = put(`${NVM}/v1.0.0/bin/claude`, says('2.1.346'));
    for (let minor = 0; minor < 14; minor += 1) put(`${NVM}/v22.${minor}.0/bin/node`, says('1.0.0'));
    expect(candidatePaths(person).claude).toContain(old);
    for (let minor = 0; minor < 14; minor += 1) put(`${NVM}/v22.${minor}.0/bin/claude`, says('1.0.0'));
    expect(candidatePaths(person).claude.filter(path => path.includes('/.nvm/'))).toHaveLength(12);
  });

  it('a dangling node link keeps the folder off the front of the search path', () => {
    const script = put('.bun/bin/claude', says('2.1.346'));
    mkdirSync(nodePath.join(person, 'shared'));
    chmodSync(nodePath.join(person, 'shared'), 0o777);
    symlinkSync(nodePath.join(person, 'shared/node'), nodePath.join(person, '.bun/bin/node'));
    expect(cliSearchPath(script)).toBe(SCRUBBED_PATH);
  });

  it('refuses a file or link another account owns', () => {
    const path = '/h/.nvm/versions/node/v22.4.1/bin/claude';
    const files = (owner: number, linkOwner = 501): CliFiles => ({
      uid: 501,
      list: folder => (folder === '/h/.nvm/versions/node' ? ['v22.4.1'] : []),
      readlink: () => '../claude',
      othersMayWrite: () => false,
      lstat: at => {
        if (at === path) return { kind: 'link', mode: 0o120755, uid: linkOwner, gid: 20 };
        if (at === '/h/.nvm/versions/node/v22.4.1/claude') return { kind: 'file', mode: 0o100755, uid: owner, gid: 20 };
        return path.startsWith(at) ? { kind: 'folder', mode: 0o040755, uid: at === '/' ? 0 : 501, gid: 20 } : null;
      },
    });
    expect(candidatePaths('/h', files(501)).claude).toContain(path);
    expect(candidatePaths('/h', files(0)).claude).toContain(path);
    expect(candidatePaths('/h', files(502)).claude).not.toContain(path);
    expect(candidatePaths('/h', files(501, 502)).claude).not.toContain(path);
  });

  it('a script whose node sits beside it answers the version check', async () => {
    const script = put(`${NVM}/v22.4.1/bin/claude`, '#!/usr/bin/env node\nnot run by a real node\n');
    put(`${NVM}/v22.4.1/bin/node`, says('2.1.346'));
    const catalog = await detect();
    expect(catalog.runnable.get('claude')).toMatchObject({ path: script, version: '2.1.346' });
    expect(scrubbedEnvironment({ PATH: '/evil' }, script).PATH).toBe(`${nodePath.dirname(script)}:${SCRUBBED_PATH}`);
  });

  it('never puts a folder first when others can write it or its node', () => {
    const script = put('.local/bin/claude', says('2.1.346'));
    const node = put('.local/bin/node', says('1.0.0'));
    const folder = nodePath.dirname(script);
    expect(cliSearchPath(script)).toBe(`${folder}:${SCRUBBED_PATH}`);
    chmodSync(node, 0o777);
    expect(cliSearchPath(script)).toBe(SCRUBBED_PATH);
    chmodSync(node, 0o755);
    chmodSync(folder, 0o777);
    expect(cliSearchPath(script)).toBe(SCRUBBED_PATH);
    expect(cliSearchPath('/opt/homebrew/bin/claude')).toBe(SCRUBBED_PATH);
    expect(cliSearchPath(put('a:b/claude', says('1.0.0')))).toBe(SCRUBBED_PATH);
  });

  it('runs the program inside the npm codex package, which needs no node', async () => {
    const root = `${NVM}/v22.4.1`;
    const script = put(`${root}/lib/node_modules/@openai/codex/bin/codex.js`, '#!/usr/bin/env node\n');
    mkdirSync(nodePath.join(person, root, 'bin'), { recursive: true });
    symlinkSync(script, nodePath.join(person, root, 'bin/codex'));
    const [pkg, triple] = process.arch === 'arm64' ? ['codex-darwin-arm64', 'aarch64-apple-darwin'] : ['codex-darwin-x64', 'x86_64-apple-darwin'];
    const native = put(`${root}/lib/node_modules/@openai/codex/node_modules/@openai/${pkg}/vendor/${triple}/bin/codex`, '#!/bin/sh\necho "codex-cli 0.174.0"\n');
    expect((await detect()).runnable.get('codex')).toMatchObject({ path: native, version: '0.174.0' });
  });

  it('sign-in in Terminal uses the same folder, quoted', () => {
    const path = put('Library/Application Support/fnm/node-versions/v22.4.1/installation/bin/codex', says('1.0.0'));
    expect(signInScript(path, 'codex')).toBe(`#!/bin/zsh -f\nexport PATH='${nodePath.dirname(path)}:${SCRUBBED_PATH}'\nexec '${path}' login\n`);
  });

  it('the sign-in check of a script runs with its own node', async () => {
    const script = put(`${NVM}/v22.4.1/bin/codex`, '#!/usr/bin/env node\n');
    put(`${NVM}/v22.4.1/bin/node`, '#!/bin/sh\necho ok\n');
    const deps = nodeCliAccountsDeps(nodePath.join(person, 'data'));
    await expect(deps.version(script)).resolves.toBe('ok\n');
    await expect(deps.sandboxed(script, ['login', 'status'])).resolves.toEqual({ code: 0, stdout: 'ok\n' });
  });
});

describe('cliAccounts', () => {
// CLI sign-in state and the Terminal sign-in, with fake stat, probes, files and `open`. No CLI runs here.



const HOME = '/Users/person';
const EXEC = { isFile: true, mode: 0o100755 };
const CLAUDE_AUTH_HELP = 'Usage: claude auth [options] [command]\n\nCommands:\n  help [command]\n  login [options]   Sign in\n  logout\n  status [options]  Show authentication status\n';
const CLAUDE_OLD_HELP = 'Usage: claude [options] [command] [prompt]\n\nCommands:\n  doctor\n  setup-token\n';

interface Fake {
  deps: CliAccountsDeps;
  installed: Map<string, { isFile: boolean; mode: number }>;
  versions: Map<string, string>;
  sandboxedCalls: [string, readonly string[]][];
  sandboxAnswers: Map<string, ProbeOutcome>;
  files: Map<string, { text: string; mode: number }>;
  folders: string[];
  removed: string[];
  opened: [string, readonly string[]][];
  timers: { callback: () => void; ms: number; cleared: boolean }[];
}

function fake(): Fake {
  const f: Fake = {
    installed: new Map(),
    versions: new Map(),
    sandboxedCalls: [],
    sandboxAnswers: new Map(),
    files: new Map(),
    folders: [],
    removed: [],
    opened: [],
    timers: [],
    deps: undefined as never,
  };
  let folderCount = 0;
  f.deps = {
    home: HOME,
    refusedAt: () => null,
    isNative: async () => true,
    stat: path => Promise.resolve(f.installed.get(path) ?? null),
    version: path => (f.versions.has(path) ? Promise.resolve(f.versions.get(path)!) : Promise.reject(new Error('no'))),
    sandboxed: (path, args) => {
      f.sandboxedCalls.push([path, args]);
      return Promise.resolve(f.sandboxAnswers.get(`${path} ${args.join(' ')}`) ?? { code: null, stdout: '' });
    },
    makePrivateFolder: () => {
      folderCount += 1;
      const folder = `/private/tmp/gimpshop-signin-${String(folderCount)}`;
      f.folders.push(folder);
      return Promise.resolve(folder);
    },
    writeExecutable: (path, text) => { f.files.set(path, { text, mode: 0o700 }); return Promise.resolve(); },
    removeFolder: (path) => { f.removed.push(path); return Promise.resolve(); },
    open: (file, args) => { f.opened.push([file, args]); return Promise.resolve(); },
    setTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; f.timers.push(timer); return timer; },
    clearTimer: (handle) => { (handle as { cleared: boolean }).cleared = true; },
  };
  return f;
}

function install(f: Fake, path: string, version: string): void {
  f.installed.set(path, EXEC);
  f.versions.set(path, version);
}

/** The four CLIs installed at the first candidate this Mac uses, claude with the auth commands. */
function everyCli(): Fake {
  const f = fake();
  install(f, '/opt/homebrew/bin/claude', '2.1.340 (Claude Code)');
  install(f, '/opt/homebrew/bin/codex', 'codex-cli 0.174.0');
  install(f, '/opt/homebrew/bin/gemini', '0.65.0');
  install(f, `${HOME}/.local/bin/agy`, '1.5.29');
  f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_AUTH_HELP });
  return f;
}

describe('candidates', () => {
  it('gemini is looked for at the same four fixed directories as the catalogue CLIs', () => {
    const candidates = accountCandidates(HOME);
    expect(candidates.gemini).toEqual(['/opt/homebrew/bin/gemini', '/usr/local/bin/gemini', `${HOME}/.local/bin/gemini`, `${HOME}/.npm-global/bin/gemini`]);
    expect(candidates.claude).toEqual(['/opt/homebrew/bin/claude', '/usr/local/bin/claude', `${HOME}/.local/bin/claude`, `${HOME}/.npm-global/bin/claude`]);
  });
});

describe('accounts list', () => {
  it('detects each CLI, including gemini, with its version; only claude and codex are probed for sign-in', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 1, stdout: '{"loggedIn":false,"authMethod":"none"}' });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 0, stdout: '' });
    const list = await createCliAccounts(f.deps).list();
    expect(list).toEqual({
      clis: [
        { id: 'claude', installed: true, version: '2.1.340', signedIn: 'no' },
        { id: 'codex', installed: true, version: '0.174.0', signedIn: 'yes' },
        { id: 'gemini', installed: true, version: '0.65.0', signedIn: 'unknown' },
        { id: 'agy', installed: true, version: '1.5.29', signedIn: 'unknown' },
      ],
    });
    expect(DESKTOP_CHANNELS['accounts.list'].response(list)).toEqual(list);
    expect(f.sandboxedCalls.map(([path, args]) => `${path} ${args.join(' ')}`).sort()).toEqual([
      '/opt/homebrew/bin/claude auth --help', '/opt/homebrew/bin/claude auth status', '/opt/homebrew/bin/codex login status',
    ]);
  });

  it('nothing installed: every CLI is not installed, state unknown, nothing run', async () => {
    const f = fake();
    expect(await createCliAccounts(f.deps).list()).toEqual({ clis: ['claude', 'codex', 'gemini', 'agy'].map(id => ({ id, installed: false, signedIn: 'unknown' })) });
    expect(f.sandboxedCalls).toEqual([]);
  });

  it('a group-writable file is not a CLI', async () => {
    const f = fake();
    f.installed.set('/opt/homebrew/bin/gemini', { isFile: true, mode: 0o100775 });
    expect((await createCliAccounts(f.deps).list()).clis[2]).toEqual({ id: 'gemini', installed: false, signedIn: 'unknown' });
  });

  it('claude yes needs loggedIn true and exit 0; codex exit 1 is no; anything else is unknown', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: '{"loggedIn":true}' });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 1, stdout: '' });
    let clis = (await createCliAccounts(f.deps).list()).clis;
    expect([clis[0]!.signedIn, clis[1]!.signedIn]).toEqual(['yes', 'no']);
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: null, stdout: '{"loggedIn":true}' });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 2, stdout: '' });
    clis = (await createCliAccounts(f.deps).list()).clis;
    expect([clis[0]!.signedIn, clis[1]!.signedIn]).toEqual(['unknown', 'unknown']);
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: 'not json' });
    expect((await createCliAccounts(f.deps).list()).clis[0]!.signedIn).toBe('unknown');
  });

  it('claude says whether a plan or an account billed by use pays, and nothing where it does not tell', async () => {
    const f = everyCli(), plan = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'pro', email: 'person@example.com' };
    const paidBy = async (status: object) => { f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: JSON.stringify(status) }); return createCliAccounts(f.deps).one('claude'); };
    expect(await paidBy(plan)).toEqual({ id: 'claude', installed: true, version: '2.1.340', signedIn: 'yes', paidBy: 'plan' });
    for (const billed of [
      { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: '/login managed key' }, { ...plan, apiKeySource: 'apiKeyHelper' }, { loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' },
    ]) expect((await paidBy(billed)).paidBy, JSON.stringify(billed)).toBe('billed');
    for (const unknown of [{ loggedIn: true }, ...[null, '', 'enterprise', 'free', 'none', 'unknown', 'console', 'PRO', ['pro']].map(subscriptionType => ({ ...plan, subscriptionType })), ...[{}, true, 1, ['none']].map(apiKeySource => ({ ...plan, apiKeySource })), { ...plan, authMethod: 'oauth_token' }, { ...plan, apiProvider: undefined }]) expect(await paidBy(unknown), JSON.stringify(unknown)).not.toHaveProperty('paidBy');
    for (const subscriptionType of ['pro', 'max', 'ultra', 'team']) expect((await paidBy({ ...plan, subscriptionType, apiKeySource: 'none' })).paidBy, subscriptionType).toBe('plan');
    expect((await paidBy({ ...plan, apiKeySource: null })).paidBy).toBe('plan');
  });

  it('a status probe that prints "token" never puts it in the reply', async () => {
    const f = everyCli();
    const secret = 'token sk-ant-oat01-SENTINEL refresh_token=SENTINEL person@example.com';
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 0, stdout: JSON.stringify({ loggedIn: true, email: secret, token: secret }) });
    f.sandboxAnswers.set('/opt/homebrew/bin/codex login status', { code: 0, stdout: secret });
    f.versions.set('/opt/homebrew/bin/gemini', `0.65.0 ${secret}`);
    const list = await createCliAccounts(f.deps).list();
    const text = JSON.stringify(list);
    expect(text.includes('token')).toBe(false);
    expect(text.includes('SENTINEL')).toBe(false);
    expect(text.includes('@')).toBe(false);
    expect(DESKTOP_EVENTS['accounts.changed'].parse(list)).toEqual(list);
  });

  it('an older claude without the auth commands is listed but never asked for its status', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_OLD_HELP });
    f.versions.set('/opt/homebrew/bin/claude', '2.1.37 (Claude Code)');
    const list = await createCliAccounts(f.deps).list();
    expect(list.clis[0]).toEqual({ id: 'claude', installed: true, version: '2.1.37', signedIn: 'unknown' });
    expect(f.sandboxedCalls.some(([, args]) => args.join(' ') === 'auth status')).toBe(false);
  });

  it('reports the newest claude, the copy the engine runs, and signs in with it', async () => {
    const f = everyCli();
    install(f, `${HOME}/.local/bin/claude`, '2.1.346 (Claude Code)');
    f.sandboxAnswers.set(`${HOME}/.local/bin/claude auth --help`, { code: 0, stdout: CLAUDE_AUTH_HELP });
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth status', { code: 1, stdout: '{"loggedIn":false}' });
    f.sandboxAnswers.set(`${HOME}/.local/bin/claude auth status`, { code: 0, stdout: '{"loggedIn":true}' });
    const accounts = createCliAccounts(f.deps);
    expect((await accounts.list()).clis[0]).toEqual({ id: 'claude', installed: true, version: '2.1.346', signedIn: 'yes' });
    await accounts.signIn('claude');
    expect([...f.files.values()][0]!.text).toContain(`exec '${HOME}/.local/bin/claude' auth login`);
  });

  it('prefers a later claude that has the auth commands over an older one that has not', async () => {
    const f = everyCli();
    f.versions.set('/opt/homebrew/bin/claude', '2.1.37 (Claude Code)');
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_OLD_HELP });
    install(f, `${HOME}/.local/bin/claude`, '2.1.340 (Claude Code)');
    f.sandboxAnswers.set(`${HOME}/.local/bin/claude auth --help`, { code: 0, stdout: CLAUDE_AUTH_HELP });
    f.sandboxAnswers.set(`${HOME}/.local/bin/claude auth status`, { code: 0, stdout: '{"loggedIn":true}' });
    expect((await createCliAccounts(f.deps).list()).clis[0]).toEqual({ id: 'claude', installed: true, version: '2.1.340', signedIn: 'yes' });
    expect(f.sandboxedCalls.some(([path, args]) => path === '/opt/homebrew/bin/claude' && args.join(' ') === 'auth status')).toBe(false);
  });
});

describe('status sandbox profile', () => {
  it('denies every network operation and reading the app data folder', () => {
    expect(statusSandboxProfile('/Users/person/Library/Application Support/GIMPshop')).toBe(
      '(version 1)(allow default)(deny network*)(deny file-read* (subpath "/Users/person/Library/Application Support/GIMPshop"))',
    );
  });
  it('refuses a data folder it cannot quote', () => {
    expect(statusSandboxProfile('/Users/person"b')).toBeNull();
    expect(statusSandboxProfile('relative/path')).toBeNull();
  });
});

describe('sign-in in Terminal', () => {
  const expected: Record<string, [string, string]> = {
    claude: ['/opt/homebrew/bin/claude', 'auth login'],
    codex: ['/opt/homebrew/bin/codex', 'login'],
    gemini: ['/opt/homebrew/bin/gemini', ''],
    agy: [`${HOME}/.local/bin/agy`, 'login'],
  };
  it.each(Object.entries(expected))('%s: a 0700 signin.command execs the catalogued path with the fixed argv, opened by open -a Terminal', async (id, [path, argv]) => {
    const f = everyCli();
    const accounts = createCliAccounts(f.deps);
    await accounts.signIn(id as never);
    expect(f.folders).toEqual(['/private/tmp/gimpshop-signin-1']);
    const file = '/private/tmp/gimpshop-signin-1/signin.command';
    expect([...f.files.keys()]).toEqual([file]);
    expect(f.files.get(file)).toEqual({
      text: `#!/bin/zsh -f\nexport PATH=${SCRUBBED_PATH}\nexec '${path}'${argv === '' ? '' : ` ${argv}`}\n`,
      mode: 0o700,
    });
    expect(f.opened).toEqual([[OPEN, ['-a', 'Terminal', file]]]);
    expect(OPEN).toBe('/usr/bin/open');
  });

  it('the login argv per id is fixed', () => {
    expect(SIGN_IN_ARGV).toEqual({ claude: ['auth', 'login'], codex: ['login'], gemini: [], agy: ['login'] });
  });

  it('refuses a path with a quote or $ (unavailable), writing and opening nothing', async () => {
    for (const bad of [`${HOME}/.local/bin/it's/codex`, `${HOME}/$(touch x)/codex`, `${HOME}/a\`b/codex`, `${HOME}/a\\b/codex`, `${HOME}/a\nb/codex`]) {
      expect(signInScript(bad, 'codex')).toBeNull();
    }
    const f = fake();
    // Only the npm-global candidate can carry an odd home; give the fake a home with a quote.
    const quoted = { ...f.deps, home: "/Users/test'q" };
    f.installed.set("/Users/test'q/.local/bin/agy", EXEC);
    await expect(createCliAccounts(quoted).signIn('agy')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    const dollar = { ...f.deps, home: '/Users/$HOME' };
    f.installed.set('/Users/$HOME/.local/bin/agy', EXEC);
    await expect(createCliAccounts(dollar).signIn('agy')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    expect(f.files.size).toBe(0);
    expect(f.opened).toEqual([]);
  });

  it('refuses an id that is not installed with not-found, and an unknown id with bad-request', async () => {
    const f = fake();
    install(f, '/opt/homebrew/bin/codex', 'codex-cli 0.174.0');
    const accounts = createCliAccounts(f.deps);
    await expect(accounts.signIn('gemini')).rejects.toMatchObject({ desktopCode: 'not-found' });
    await expect(accounts.signIn('bash' as never)).rejects.toMatchObject({ desktopCode: 'bad-request' });
    expect(f.opened).toEqual([]);
    expect(f.folders).toEqual([]);
  });

  it('refuses a claude without the auth commands (its "auth login" would be a prompt) with unavailable', async () => {
    const f = everyCli();
    f.sandboxAnswers.set('/opt/homebrew/bin/claude auth --help', { code: 0, stdout: CLAUDE_OLD_HELP });
    await expect(createCliAccounts(f.deps).signIn('claude')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    expect(f.opened).toEqual([]);
  });

  it('removes the folder after 10 minutes, or at stop, whichever comes first', async () => {
    const f = everyCli();
    const accounts = createCliAccounts(f.deps);
    await accounts.signIn('codex');
    await accounts.signIn('agy');
    expect(f.timers.map(timer => timer.ms)).toEqual([SIGN_IN_CLEANUP_MS, SIGN_IN_CLEANUP_MS]);
    expect(SIGN_IN_CLEANUP_MS).toBe(600_000);
    f.timers[0]!.callback();
    expect(f.removed).toEqual(['/private/tmp/gimpshop-signin-1']);
    await accounts.stop();
    expect(f.removed).toEqual(['/private/tmp/gimpshop-signin-1', '/private/tmp/gimpshop-signin-2']);
    expect(f.timers[1]!.cleared).toBe(true);
  });

  it('a failed open answers unavailable and still removes the folder later', async () => {
    const f = everyCli();
    const deps = { ...f.deps, open: vi.fn(() => Promise.reject(new Error('no Terminal'))) };
    const accounts = createCliAccounts(deps);
    await expect(accounts.signIn('codex')).rejects.toMatchObject({ desktopCode: 'unavailable' });
    await accounts.stop();
    expect(f.removed).toEqual(['/private/tmp/gimpshop-signin-1']);
  });
});
});

describe('stayAlive', () => {
  const section = (answer: AliveReason | null) => ({ keepsAppAlive: () => answer });

  describe('aliveReason', () => {
    it('is null with no hold and no watch, work with a hold, watch with a watch, and work when both', () => {
      expect(aliveReason([])).toBeNull();
      expect(aliveReason([{}, section(null)])).toBeNull();
      expect(aliveReason([section('work'), section(null)])).toBe('work');
      expect(aliveReason([section(null), section('watch')])).toBe('watch');
      expect(aliveReason([section('watch'), section('work')])).toBe('work');
      expect(aliveReason([section('work'), section('watch')])).toBe('work');
    });
  });

  describe('closeAction', () => {
    it('hides for work or a watch when not quitting', () => {
      expect(closeAction({ reason: 'work', quitting: false })).toBe('hide');
      expect(closeAction({ reason: 'watch', quitting: false })).toBe('hide');
    });

    it('closes when quitting, whatever keeps the app alive', () => {
      expect(closeAction({ reason: 'work', quitting: true })).toBe('close');
      expect(closeAction({ reason: 'watch', quitting: true })).toBe('close');
    });

    it('closes when nothing keeps the app alive', () => {
      expect(closeAction({ reason: null, quitting: false })).toBe('close');
      expect(closeAction({ reason: null, quitting: true })).toBe('close');
    });
  });

  describe('quitSheet', () => {
    it('a quit with work on asks in run words, Cancel the default and the Escape answer', () => {
      expect(quitSheet({ reason: 'work', kind: 'quit' })).toEqual({
        type: 'warning',
        message: 'Photos are still being worked on',
        detail: 'If you quit now, the work stops where it is. What has been made so far stays on this device.',
        buttons: ['Quit Anyway', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
    });

    it('promises no pause or resume, since the hold may be an export, which is cut', () => {
      expect(quitSheet({ reason: 'work', kind: 'quit' }).detail).not.toMatch(/pause|wait|resume|run/iu);
    });

    it('keeps the unsaved-changes sheet when no work is on, and for a close or reload', () => {
      for (const kind of ['quit', 'close', 'reload'] as const) {
        expect(quitSheet({ reason: null, kind })).toEqual(unsavedChangesMessage(kind));
        expect(quitSheet({ reason: 'watch', kind })).toEqual(unsavedChangesMessage(kind));
      }
      expect(quitSheet({ reason: 'work', kind: 'reload' })).toEqual(unsavedChangesMessage('reload'));
    });
  });

  describe('hiddenNotice', () => {
    it('says the app is still working, or still watching the folder by its granted name', () => {
      expect(hiddenNotice('work', 'Incoming')).toEqual({
        title: `${APP_SHORT_NAME} is still working`,
        body: 'Closing the window doesn’t stop it. Click the Dock icon to see how it’s going.',
      });
      expect(hiddenNotice('watch', 'Incoming')).toEqual({
        title: `${APP_SHORT_NAME} is still watching “Incoming”`,
        body: 'New photos are added while the window is closed. Click the Dock icon to open it.',
      });
      expect(hiddenNotice('watch', null).title).toBe(`${APP_SHORT_NAME} is still watching a folder`);
    });

    it('uses none of the words the app never shows', () => {
      const text = JSON.stringify([hiddenNotice('work', null), hiddenNotice('watch', 'Incoming'), quitSheet({ reason: 'work', kind: 'quit' })]);
      expect(text).not.toMatch(/\b(kind|rule|taught|learned|proof|proven|held|brief|delivery|step|tool|computed|generated|free|confidence|shelf|stale|check)\b|%/iu);
    });
  });
});

describe('folderGrants', () => {
// Folder grants: persistence, fail-closed loading, refused roots and `resolveInside` containment,
// against real temporary folders with real symlinks. Nothing outside os.tmpdir() is touched.




let base = '';
let options: GrantStoreOptions;

function refuse(path: string): void {
  if (/hold-?out|held-?out/iu.test(path)) throw new Error('refused path');
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-grants-test-')));
  refuse(base);
  mkdirSync(nodePath.join(base, 'userData'));
  mkdirSync(nodePath.join(base, 'home'));
  mkdirSync(nodePath.join(base, 'home', 'engine'));
  mkdirSync(nodePath.join(base, 'photos'));
  options = {
    userDataPath: nodePath.join(base, 'userData'),
    homeDir: nodePath.join(base, 'home'),
    engineDataPath: nodePath.join(base, 'home', 'engine'),
  };
});

afterEach(() => {
  if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true });
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return error instanceof FolderError ? error.desktopCode : 'uncoded';
  }
}

describe('grant store', () => {
  it('round-trips grants through the file, ids are 32 hex, the renderer view has no path', async () => {
    const store = createGrantStore(options);
    const grant = await store.add(nodePath.join(base, 'photos'));
    expect(grant.id).toMatch(/^[0-9a-f]{32}$/u);
    expect(grant).toEqual({ id: grant.id, name: 'photos' });
    expect(JSON.stringify(await store.list())).not.toContain(base);
    // Same folder again: same grant.
    expect(await store.add(nodePath.join(base, 'photos', '.'))).toEqual(grant);

    const reopened = createGrantStore(options);
    expect(await reopened.list()).toEqual([grant]);
    expect((await reopened.get(grant.id)).root).toBe(nodePath.join(base, 'photos'));
    // No temp file left behind by the atomic write.
    expect(readdirSync(options.userDataPath)).toEqual([GRANTS_FILE_NAME]);
  });

  it('fails closed on corrupt JSON and keeps the corrupt bytes aside on the next write', async () => {
    const file = nodePath.join(options.userDataPath, GRANTS_FILE_NAME);
    writeFileSync(file, '{"version":1,"grants":[{"id":"zz"');
    const store = createGrantStore(options);
    expect(await store.list()).toEqual([]);
    expect(await codeOf(store.get('0'.repeat(32)))).toBe('not-found');
    await store.add(nodePath.join(base, 'photos'));
    const names = readdirSync(options.userDataPath);
    expect(names.some(name => name.startsWith(`${GRANTS_FILE_NAME}.corrupt-`))).toBe(true);
  });

  it('fails closed on a well-formed file with any off-shape record', () => {
    const good = { id: 'a'.repeat(32), root: '/Users/dev/Pictures', name: 'Pictures' };
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [good] }))).toEqual([good]);
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [good, { ...good, id: 'b'.repeat(32), extra: 1 }] }))).toBeNull();
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [{ ...good, root: 'relative' }] }))).toBeNull();
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [good, good] }))).toBeNull();
    expect(parseGrantsFile(JSON.stringify({ version: 2, grants: [] }))).toBeNull();
    expect(parseGrantsFile('[]')).toBeNull();
  });

  it('refuses system roots, the home folder, userData, the engine folder and their ancestors, and holdout paths', async () => {
    for (const root of ['/', '/Users', '/Volumes', '/System', '/System/Library', '/Library', '/Applications', '/Applications/Utilities']) {
      expect(await refusedRoot(root, options), root).toBe('denied');
    }
    for (const root of [options.homeDir, options.userDataPath, nodePath.join(options.userDataPath, 'x'), options.engineDataPath, base]) {
      expect(await refusedRoot(root, options), root).toBe('denied');
    }
    expect(await refusedRoot('/Users/dev/heldout-set', options)).toBe('denied');
    expect(await refusedRoot('/Users/dev/HoldOut', options)).toBe('denied');
    expect(await refusedRoot(nodePath.join(base, 'photos'), options)).toBeNull();
    expect(await refusedRoot('/Volumes/Card', options)).toBeNull();

    const store = createGrantStore(options);
    expect(await codeOf(store.add(options.userDataPath))).toBe('denied');
    expect(await codeOf(store.add(options.homeDir))).toBe('denied');
    expect(await codeOf(store.add(nodePath.join(base, 'missing')))).toBe('not-found');
    // A symlink to userData resolves to userData and is refused too.
    symlinkSync(options.userDataPath, nodePath.join(base, 'link-to-userdata'));
    expect(await codeOf(store.add(nodePath.join(base, 'link-to-userdata')))).toBe('denied');
    expect(await store.list()).toEqual([]);
  });

  it('forget removes the grant only, never the folder or its files', async () => {
    writeFileSync(nodePath.join(base, 'photos', 'keep.jpg'), 'x');
    const store = createGrantStore(options);
    const grant = await store.add(nodePath.join(base, 'photos'));
    await store.remove(grant.id);
    expect(await store.list()).toEqual([]);
    expect(readFileSync(nodePath.join(base, 'photos', 'keep.jpg'), 'utf8')).toBe('x');
    expect(await codeOf(store.remove(grant.id))).toBe('not-found');
  });

  it('display names carry no slash or NUL and stay within 255', () => {
    expect(displayName('/Users/dev/Pictures')).toBe('Pictures');
    expect(displayName(`/Users/dev/${'n'.repeat(300)}`)).toHaveLength(255);
  });
});

describe('resolveInside', () => {
  let grant: FolderGrantRecord;
  let root = '';

  beforeEach(async () => {
    root = nodePath.join(base, 'photos');
    mkdirSync(nodePath.join(root, 'sub'));
    writeFileSync(nodePath.join(root, 'sub', 'a.jpg'), 'a');
    writeFileSync(nodePath.join(base, 'outside.jpg'), 'secret');
    mkdirSync(nodePath.join(base, 'outside-dir'));
    writeFileSync(nodePath.join(base, 'outside-dir', 'b.jpg'), 'secret');
    const store = createGrantStore(options);
    grant = await store.get((await store.add(root)).id);
  });

  it('resolves a plain file inside', async () => {
    const resolved = await resolveInside(grant, 'sub/a.jpg');
    expect(resolved.absolute).toBe(nodePath.join(root, 'sub', 'a.jpg'));
    expect(resolved.exists).toBe(true);
  });

  it('refuses .., absolute paths and a name 1,025 characters long', async () => {
    for (const path of ['..', '../outside.jpg', 'sub/../../outside.jpg', '/etc/hosts', nodePath.join(base, 'outside.jpg'), 'sub/./a.jpg', '']) {
      expect(await codeOf(resolveInside(grant, path)), path).toBe('bad-request');
    }
    expect(await codeOf(resolveInside(grant, 'n'.repeat(1025), { allowMissing: true }))).toBe('bad-request');
    // 1,024 is within the contract; the file system may still refuse the long leaf, but never with an escape.
    expect(['ok', 'failed', 'not-found']).toContain(await codeOf(resolveInside(grant, `sub/${'n'.repeat(250)}`, { allowMissing: true })));
  });

  it('refuses a symlink file and a symlink folder pointing out', async () => {
    symlinkSync(nodePath.join(base, 'outside.jpg'), nodePath.join(root, 'link.jpg'));
    symlinkSync(nodePath.join(base, 'outside-dir'), nodePath.join(root, 'linkdir'));
    expect(await codeOf(resolveInside(grant, 'link.jpg'))).toBe('denied');
    expect(await codeOf(resolveInside(grant, 'linkdir/b.jpg'))).toBe('denied');
    expect(await codeOf(resolveInside(grant, 'linkdir/new.jpg', { allowMissing: true }))).toBe('denied');
    // Even a symlink leaf that points inside is refused: the leaf is never followed.
    symlinkSync(nodePath.join(root, 'sub', 'a.jpg'), nodePath.join(root, 'inner-link.jpg'));
    expect(await codeOf(resolveInside(grant, 'inner-link.jpg'))).toBe('denied');
  });

  it('handles NFC and NFD names without leaving the root', async () => {
    const nfd = 'café.jpg';
    const nfc = 'café.jpg';
    writeFileSync(nodePath.join(root, nfd), 'u');
    const viaNfd = await resolveInside(grant, nfd);
    expect(viaNfd.absolute.startsWith(root + nodePath.sep)).toBe(true);
    const viaNfc = await resolveInside(grant, nfc, { allowMissing: true });
    expect(viaNfc.absolute.startsWith(root + nodePath.sep)).toBe(true);
  });

  it('a moved or deleted grant folder answers not-found and is never re-created', async () => {
    renameSync(root, nodePath.join(base, 'moved'));
    expect(await codeOf(resolveInside(grant, 'sub/a.jpg'))).toBe('not-found');
    expect(readdirSync(base)).not.toContain('photos');
    // Replaced by a symlink elsewhere: still not-found.
    symlinkSync(nodePath.join(base, 'outside-dir'), root);
    expect(await codeOf(resolveInside(grant, 'b.jpg'))).toBe('not-found');
  });
});
});
