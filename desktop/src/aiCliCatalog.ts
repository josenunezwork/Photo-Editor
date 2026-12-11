// The person's installed AI command-line tools (codex, claude, agy) and local model runners (ollama), found at
// fixed candidate locations only. A GUI app on macOS does not inherit the login shell's PATH, so the shell never
// searches PATH: it checks the Homebrew, npm-global and `~/.local/bin` locations derived from `homedir()`.
//
// - Detection is a `stat` of each candidate (a regular file, executable, not group- or world-writable) and one
//   `<cli> --version` with an argument array, no shell, a 5 s timeout and the scrubbed environment `ai.ts` uses.
// - Nothing under a CLI's config or credential folders (`~/.codex`, `~/.claude`, `~/.gemini`, ...) is opened.
// - Local models come from `ollama list` (the local runner's own catalogue), same limits.
// - codex is offered only when its own rendering of the model-visible tool list (`codex debug prompt-input`, no model
//   call) under exactly the run's overrides holds no command, image-reading, browser, MCP-server or unknown tool. The
//   probe runs with an empty, throwaway CODEX_HOME; its verdict is cached per codex path and version; a failed or
//   unreadable probe withholds codex.

import { execFile } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { DESKTOP_AI_CLIS, DESKTOP_MAX_AI_LABEL_LENGTH, DESKTOP_MAX_AI_LOCAL, type DesktopAiCli } from '../../src/lib/platform/host/desktopBridgeContract';

export const CATALOG_PROBE_TIMEOUT_MS = 5000;
const PROBE_OUTPUT_BUFFER = 64 * 1024;
/** The tools probe renders the whole prompt (about 70 kB on codex 0.174.0). */
const TOOLS_PROBE_OUTPUT_BUFFER = 4 * 1024 * 1024;
export const CODEX_TOOLS_PROBE_TIMEOUT_MS = 15_000;
/** Directories every CLI may need to find its own interpreter (`node` for npm-installed codex). Never the inherited PATH. */
export const SCRUBBED_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
/** The only variables a CLI inherits. No provider key variable is on it: a CLI uses its own login. */
export const INHERITED_ENV_KEYS = Object.freeze(['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'] as const);

export type AiRunnerKind = DesktopAiCli | 'ollama';

/** Fixed executable locations per runner, in order of preference. */
export function candidatePaths(home: string = homedir()): Readonly<Record<AiRunnerKind, readonly string[]>> {
  const local = nodePath.join(home, '.local', 'bin');
  const npmGlobal = nodePath.join(home, '.npm-global', 'bin');
  const at = (name: string, extra: readonly string[] = []) => Object.freeze([
    nodePath.join('/opt/homebrew/bin', name), nodePath.join('/usr/local/bin', name), nodePath.join(local, name), nodePath.join(npmGlobal, name), ...extra,
  ]);
  return Object.freeze({
    codex: at('codex'),
    claude: at('claude'),
    agy: at('agy'),
    ollama: at('ollama', ['/Applications/Ollama.app/Contents/Resources/ollama']),
  });
}

/** The environment a CLI runs with: the allowlist above from `source`, and the fixed PATH. */
export function scrubbedEnvironment(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = { PATH: SCRUBBED_PATH };
  for (const key of INHERITED_ENV_KEYS) {
    const value = source[key];
    if (typeof value === 'string') env[key] = value;
  }
  return env;
}

// --- codex: tools off, proven by codex itself ---------------------------------------------------------

/**
 * codex features that let a turn do more than answer: run commands (a read-only sandbox still reads the whole disk),
 * attach any local image by path (`view_image`), reach apps, browsers, MCP servers, plugins, hooks, memories or
 * sub-agents. A planner turn needs none of them. Some names are ignored by some codex versions (0.174.0 keeps
 * `unified_exec` and `code_mode` on), which is why the tool list itself is checked (`judgeCodexTools`).
 */
export const CODEX_TOOLS_OFF = Object.freeze([
  'shell_tool', 'unified_exec', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser',
  'memories', 'plugins', 'hooks', 'multi_agent', 'image_generation', 'code_mode', 'standalone_web_search',
  'enable_mcp_apps', 'request_permissions_tool', 'view_image',
] as const);

/** The `-c` overrides every codex run carries, and the tools probe carries the same. */
export const CODEX_CONFIG_OVERRIDES: readonly string[] = Object.freeze([
  '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}',
  ...CODEX_TOOLS_OFF.flatMap(feature => ['-c', `features.${feature}=false`]),
]);

/** Renders the model-visible prompt, tool list included, as JSON. No model call. */
export const CODEX_TOOLS_PROBE_ARGS: readonly string[] = Object.freeze(['debug', 'prompt-input', ...CODEX_CONFIG_OVERRIDES, 'ping']);

/** Namespaces codex puts its own tools in. Any other (an MCP server, an app) withholds codex. */
const CODEX_NAMESPACES: ReadonlySet<string> = new Set(['functions', 'clock', 'collaboration']);
/**
 * Tools that cannot reach the disk, the network or another program beyond the turn's own model:
 * - waiting, asking the (absent) person, the clock;
 * - sub-agents, which get this same tool list (the overrides apply to the whole session);
 * - the MCP resource readers, which have no server to read from (`mcp_servers={}`, apps off).
 */
const CODEX_INERT_TOOLS: ReadonlySet<string> = new Set([
  'wait', 'request_user_input', 'request_user_input_async', 'send_message_to_user_async', 'sleep', 'curr_time', 'clock__curr_time',
  'followup_task', 'interrupt_agent', 'list_agents', 'send_message', 'spawn_agent', 'wait_agent', 'close_agent', 'assign_agent_task',
  'list_mcp_resource_templates', 'list_mcp_resources', 'read_mcp_resource',
]);
const CODE_MODE_CONTAINER = /^Run JavaScript code to orchestrate\/compose tool calls\b/u;
const CODE_MODE_SEALED = 'no file system, no network access';
const NESTED_TOOL = /^### `([^`\n]+)`$/gmu;
const READ_ONLY_NEVER = ['`sandbox_mode` is `read-only`', 'Approval policy is currently never'] as const;

export interface CodexToolsVerdict {
  readonly offered: boolean;
  /** Every tool seen, as `namespace/name` (`exec/name` for a code-mode nested tool). */
  readonly tools: readonly string[];
  /** The tools that withheld codex, or `unparseable`. */
  readonly blocked: readonly string[];
}

/**
 * Judges `codex debug prompt-input` output. Allowlist, so a tool a newer codex adds withholds codex until reviewed:
 * - a tool from `CODEX_INERT_TOOLS` in a codex namespace passes;
 * - `apply_patch` passes only when the same prompt says the sandbox is read-only with approval never (writes refused);
 * - the code-mode `exec` container (a JavaScript isolate with no file system or network) passes when every tool it
 *   lists passes by the same rules; any other `exec`, a command, `view_image`, browser, MCP server tool or unknown
 *   name withholds codex.
 * Output that is not JSON, has no tool list, or a container whose tools cannot be read withholds codex.
 */
export function judgeCodexTools(stdout: string): CodexToolsVerdict {
  const unparseable: CodexToolsVerdict = { offered: false, tools: [], blocked: ['unparseable'] };
  let items: unknown;
  try {
    items = JSON.parse(stdout);
  } catch {
    return unparseable;
  }
  if (!Array.isArray(items)) return unparseable;
  const texts: string[] = [];
  const collectText = (value: unknown): void => {
    if (typeof value === 'string') texts.push(value);
    else if (Array.isArray(value)) value.forEach(collectText);
    else if (typeof value === 'object' && value !== null && 'text' in value) collectText((value as { text: unknown }).text);
  };
  const toolLists: unknown[] = [];
  for (const item of items as unknown[]) {
    if (typeof item !== 'object' || item === null) return unparseable;
    const record = item as { type?: unknown; role?: unknown; tools?: unknown; content?: unknown };
    if (record.type === 'additional_tools') toolLists.push(record.tools);
    else if (record.type === 'message' && record.role === 'developer') collectText(record.content);
  }
  if (toolLists.length === 0) return unparseable;
  const writesRefused = texts.some(text => READ_ONLY_NEVER.every(phrase => text.includes(phrase)));
  const passes = (name: string) => CODEX_INERT_TOOLS.has(name) || (name === 'apply_patch' && writesRefused);

  const tools: string[] = [];
  const blocked: string[] = [];
  const visit = (list: unknown, namespace: string | null): boolean => {
    if (!Array.isArray(list)) return false;
    for (const tool of list as unknown[]) {
      if (typeof tool !== 'object' || tool === null) return false;
      const { type, name, description, tools: children } = tool as { type?: unknown; name?: unknown; description?: unknown; tools?: unknown };
      if (typeof name !== 'string' || name.length === 0) return false;
      if (type === 'namespace') {
        if (namespace !== null) return false;
        if (!CODEX_NAMESPACES.has(name)) { blocked.push(`${name}/*`); tools.push(`${name}/*`); continue; }
        if (!visit(children, name)) return false;
        continue;
      }
      const id = `${namespace ?? 'functions'}/${name}`;
      tools.push(id);
      if (name === 'exec' && typeof description === 'string' && CODE_MODE_CONTAINER.test(description) && description.includes(CODE_MODE_SEALED)) {
        const nested = [...description.matchAll(NESTED_TOOL)].map(match => match[1]!);
        if (nested.length === 0) return false;
        for (const inner of nested) {
          tools.push(`exec/${inner}`);
          if (!passes(inner)) blocked.push(`exec/${inner}`);
        }
        continue;
      }
      if (!passes(name)) blocked.push(id);
    }
    return true;
  };
  for (const list of toolLists) if (!visit(list, null)) return unparseable;
  return { offered: blocked.length === 0, tools, blocked };
}

export interface CatalogDeps {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** Size, mode and kind of the file at `path`, following links; null when absent. */
  readonly stat: (path: string) => Promise<{ readonly isFile: boolean; readonly mode: number } | null>;
  /** Runs `file` with `args`, no shell; resolves stdout, rejects on a non-zero exit, a signal or the timeout. */
  readonly probe: (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;
  /**
   * Runs codex at `path` with `args` (the tools probe), no shell, in an empty throwaway CODEX_HOME that is also the
   * working directory, so neither the person's codex config nor a project file shapes the answer; resolves stdout.
   */
  readonly probeCodexTools: (path: string, args: readonly string[]) => Promise<string>;
}

export function nodeCatalogDeps(): CatalogDeps {
  return {
    home: homedir(),
    platform: process.platform,
    stat: async (path) => {
      try {
        const info = await nodeFs.stat(path);
        return { isFile: info.isFile(), mode: info.mode };
      } catch {
        return null;
      }
    },
    probe: (file, args, timeoutMs) => new Promise((resolve, reject) => {
      execFile(file, [...args], {
        timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: PROBE_OUTPUT_BUFFER, shell: false, windowsHide: true,
        env: scrubbedEnvironment(), cwd: homedir(), encoding: 'utf8',
      }, (error, stdout) => {
        if (error) reject(new Error('probe failed'));
        else resolve(String(stdout));
      });
    }),
    probeCodexTools: async (path, args) => {
      const folder = await nodeFs.mkdtemp(nodePath.join(tmpdir(), 'gimpshop-codex-probe-'));
      try {
        return await new Promise<string>((resolve, reject) => {
          execFile(path, [...args], {
            timeout: CODEX_TOOLS_PROBE_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: TOOLS_PROBE_OUTPUT_BUFFER, shell: false, windowsHide: true,
            env: { ...scrubbedEnvironment(), CODEX_HOME: folder }, cwd: folder, encoding: 'utf8',
          }, (error, stdout) => {
            if (error) reject(new Error('probe failed'));
            else resolve(String(stdout));
          });
        });
      } finally {
        await nodeFs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}

/** A regular file with an execute bit, not writable by group or others. */
export function isSafeExecutable(info: { readonly isFile: boolean; readonly mode: number } | null): boolean {
  return info !== null && info.isFile && (info.mode & 0o111) !== 0 && (info.mode & 0o022) === 0;
}

/** The version a `--version` line names, printable and at most 64 characters; null when there is none. */
export function parseVersion(stdout: string): string | null {
  const line = stdout.split(/\r?\n/u).map(text => text.trim()).find(text => text.length > 0);
  if (!line) return null;
  const match = /\d+\.\d+(?:\.\d+)?(?:[-+.][0-9A-Za-z.-]+)?/u.exec(line);
  const version = (match ? match[0] : line).replace(/[^\x20-\x7e]/gu, '').slice(0, 64).trim();
  return version.length > 0 ? version : null;
}

const LOCAL_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,55}$/u;
/** An Ollama cloud model (`gpt-oss:120b-cloud`, `qwen3-coder:cloud`): `ollama run` sends the prompt to ollama.com. */
const OLLAMA_CLOUD_TAG = /(?:^|[:-])cloud$/iu;

/**
 * Model names from `ollama list` (first column, header skipped), each safe as an `ollama:<name>` id. Cloud models
 * are left out: their tag ends in `cloud` and they have no local weights (SIZE is `-`), so they do not run on this Mac.
 */
export function parseOllamaList(stdout: string): string[] {
  const names: string[] = [];
  for (const line of stdout.split(/\r?\n/u).slice(1)) {
    const columns = line.trim().split(/\s+/u);
    const name = columns[0] ?? '';
    const tag = name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : name;
    if (OLLAMA_CLOUD_TAG.test(tag) || columns[2] === '-') continue;
    if (LOCAL_MODEL.test(name) && !names.includes(name)) names.push(name);
    if (names.length >= DESKTOP_MAX_AI_LOCAL) break;
  }
  return names;
}

export interface CatalogEntry {
  readonly kind: AiRunnerKind;
  /** The id `ai.run` names: the CLI id, or `ollama:<model>`. */
  readonly id: string;
  readonly path: string;
  readonly version?: string;
  readonly label?: string;
  /** For a local runner: the model it runs. */
  readonly model?: string;
}

export interface AiCatalog {
  readonly clis: readonly { readonly id: DesktopAiCli; readonly version: string }[];
  readonly local: readonly { readonly id: string; readonly label: string }[];
  /** What `ai.run` may start, by id. Paths never cross IPC. */
  readonly runnable: ReadonlyMap<string, CatalogEntry>;
}

async function firstExecutable(deps: CatalogDeps, paths: readonly string[]): Promise<string | null> {
  for (const path of paths) if (isSafeExecutable(await deps.stat(path))) return path;
  return null;
}

/**
 * CLIs whose planner turn runs with every agent tool off (no shell, file reads, MCP or browser), so only the request
 * and its images leave. agy has no flag that turns its tools off (`--sandbox` only restricts its terminal), so it is
 * not offered until one is proven. codex is offered only on a clean tools probe as well (`judgeCodexTools`).
 */
const TOOLS_OFF_PROVEN: ReadonlySet<DesktopAiCli> = new Set<DesktopAiCli>(['codex', 'claude']);

/** Tools-probe verdicts by codex path and version, for the life of the app. A failed probe is not remembered. */
const CODEX_VERDICTS = new Map<string, boolean>();

async function codexToolsOff(deps: CatalogDeps, path: string, version: string, verdicts: Map<string, boolean>): Promise<boolean> {
  const key = `${path}\n${version}`;
  const known = verdicts.get(key);
  if (known !== undefined) return known;
  let stdout: string;
  try {
    stdout = await deps.probeCodexTools(path, CODEX_TOOLS_PROBE_ARGS);
  } catch {
    return false;
  }
  const offered = judgeCodexTools(stdout).offered;
  verdicts.set(key, offered);
  return offered;
}

/** Detects every runner in parallel; a runner that is absent, unsafe or does not answer is left out. */
export async function detectAiCatalog(deps: CatalogDeps = nodeCatalogDeps(), verdicts: Map<string, boolean> = CODEX_VERDICTS): Promise<AiCatalog> {
  const runnable = new Map<string, CatalogEntry>();
  if (deps.platform === 'win32') return { clis: [], local: [], runnable };
  const candidates = candidatePaths(deps.home);
  const clis = await Promise.all(DESKTOP_AI_CLIS.filter(id => TOOLS_OFF_PROVEN.has(id)).map(async (id) => {
    const path = await firstExecutable(deps, candidates[id]);
    if (path === null) return null;
    const version = await deps.probe(path, ['--version'], CATALOG_PROBE_TIMEOUT_MS).then(parseVersion, () => null);
    if (version === null) return null;
    if (id === 'codex' && !(await codexToolsOff(deps, path, version, verdicts))) return null;
    runnable.set(id, { kind: id, id, path, version });
    return { id, version };
  }));
  const local: { id: string; label: string }[] = [];
  const ollama = await firstExecutable(deps, candidates.ollama);
  if (ollama !== null) {
    const models = await deps.probe(ollama, ['list'], CATALOG_PROBE_TIMEOUT_MS).then(parseOllamaList, () => []);
    for (const model of models) {
      const id = `ollama:${model}`;
      const label = `${model} (Ollama, on this Mac)`.slice(0, DESKTOP_MAX_AI_LABEL_LENGTH);
      runnable.set(id, { kind: 'ollama', id, path: ollama, label, model });
      local.push({ id, label });
    }
  }
  return {
    clis: clis.filter((cli): cli is { id: DesktopAiCli; version: string } => cli !== null),
    local,
    runnable,
  };
}
