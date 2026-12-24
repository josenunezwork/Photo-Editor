// The person's installed AI command-line tools (codex, claude, agy) and local model runners (ollama), found at
// fixed candidate locations only. A GUI app on macOS does not inherit the login shell's PATH, so the shell never
// searches PATH: it checks the Homebrew, npm-global and `~/.local/bin` locations derived from `homedir()`, then the
// default folders of nvm, fnm, Bun and pnpm and `~/.claude/local`. No shell file or variable names a folder. A file in
// those later folders counts only when nobody but this person (or root) can change it or any folder on the way to it.
//
// - Detection is a `stat` of each candidate (a regular file, executable, not group- or world-writable) and one
//   `<cli> --version` with an argument array, no shell, a 5 s timeout and the scrubbed environment `ai.ts` uses.
// - Nothing under a CLI's config or credential folders (`~/.codex`, `~/.claude`, `~/.gemini`, ...) is opened.
// - Local models come from `ollama list` (the local runner's own catalogue), same limits.
// - A codex run needs its own rendering of the model-visible tool list (`codex debug prompt-input`, no model call)
//   under exactly the run's overrides, model included, to hold no command, image-reading, browser, MCP-server,
//   model-choosing sub-agent or unknown tool, both in an empty throwaway CODEX_HOME and in the person's own.
//   The empty-home verdict is cached per codex path, version and model; it is the only probe catalogue detection runs.
//   The own-home probe lets codex refresh its model list with the person's sign-in (it reaches the provider), and the
//   person's codex home can change at any time, so it runs only inside `ai.run` (after the consent grant), fresh
//   before every codex run, and is never cached. Until then codex is listed as needing that check (`needsCheck`).
//   A failed or unreadable probe withholds codex.

import { execFile } from 'node:child_process';
import { readdirSync, realpathSync, statSync } from 'node:fs';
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

/** The file questions the per-user folders need; each answers null or [] when the path cannot be read. */
export interface CliFiles {
  /** This person's user id. */
  readonly uid: number;
  readonly list: (folder: string) => readonly string[];
  /** Follows links. */
  readonly stat: (path: string) => { readonly isFile: boolean; readonly mode: number; readonly uid: number } | null;
  readonly realpath: (path: string) => string | null;
}

const NODE_FILES: CliFiles = Object.freeze({
  uid: process.getuid?.() ?? -1,
  list: (folder: string) => { try { return readdirSync(folder); } catch { return []; } },
  stat: (path: string) => {
    try {
      const info = statSync(path);
      return { isFile: info.isFile(), mode: info.mode, uid: info.uid };
    } catch {
      return null;
    }
  },
  realpath: (path: string) => { try { return realpathSync(path); } catch { return null; } },
});

/**
 * Whether only this person (or root) can change what `path` names: it, every folder above it, and the same for the file
 * its links lead to, are owned by one of them and not writable by group or others. A sticky folder (`/private/tmp`)
 * passes, since others cannot replace this person's entries in it.
 */
function onlyMineToChange(path: string, files: CliFiles): boolean {
  const real = files.realpath(path);
  if (real === null) return false;
  for (const start of new Set([path, real])) {
    for (let at = start; ; at = nodePath.dirname(at)) {
      const info = files.stat(at);
      if (info === null || (info.uid !== files.uid && info.uid !== 0)) return false;
      if ((info.mode & 0o022) !== 0 && (info.isFile || (info.mode & 0o1000) === 0)) return false;
      if (at === nodePath.dirname(at)) break;
    }
  }
  return true;
}

/** Node versions looked at per version manager, newest first. */
const MAX_NODE_VERSIONS = 12;
const NODE_VERSION = /^v\d+\.\d+\.\d+$/u;
const CODEX_NATIVE = process.arch === 'arm64'
  ? { pkg: 'codex-darwin-arm64', triple: 'aarch64-apple-darwin' } : { pkg: 'codex-darwin-x64', triple: 'x86_64-apple-darwin' };

/**
 * `name` in the default per-user folders of the common version managers, only where it is installed and safe to run:
 * - nvm: `~/.nvm/versions/node/<version>/bin`;
 * - fnm: `<base>/node-versions/<version>/installation/bin`, its three default bases;
 * - Bun: `~/.bun/bin`; pnpm on macOS: `~/Library/pnpm/bin`, and `~/Library/pnpm` itself before pnpm 11;
 * - claude's older local npm install: `~/.claude/local`.
 * npm's `codex` is a script that needs `node`, so the program inside its package comes first.
 */
export function versionManagerPaths(home: string, name: string, files: CliFiles = NODE_FILES): readonly string[] {
  const versions = (folder: string): string[] => files.list(folder).filter(entry => NODE_VERSION.test(entry))
    .sort((a, b) => (newerThan(a.slice(1), b.slice(1)) ? -1 : 1)).slice(0, MAX_NODE_VERSIONS).map(entry => nodePath.join(folder, entry));
  const fnm = [['.local', 'share', 'fnm'], ['.fnm'], ['Library', 'Application Support', 'fnm']];
  const prefixes = [
    ...versions(nodePath.join(home, '.nvm', 'versions', 'node')),
    ...fnm.flatMap(base => versions(nodePath.join(home, ...base, 'node-versions'))).map(folder => nodePath.join(folder, 'installation')),
  ];
  const paths = prefixes.flatMap(prefix => [
    ...(name === 'codex' ? [nodePath.join(prefix, 'lib', 'node_modules', '@openai', 'codex', 'node_modules', '@openai', CODEX_NATIVE.pkg, 'vendor', CODEX_NATIVE.triple, 'bin', name)] : []),
    nodePath.join(prefix, 'bin', name),
  ]);
  paths.push(nodePath.join(home, '.bun', 'bin', name), nodePath.join(home, 'Library', 'pnpm', 'bin', name), nodePath.join(home, 'Library', 'pnpm', name));
  if (name === 'claude') paths.push(nodePath.join(home, '.claude', 'local', name));
  return paths.filter(path => isSafeExecutable(files.stat(path)) && onlyMineToChange(path, files));
}

/** Executable locations per runner, in order of preference: the fixed folders, then the version managers' folders. */
export function candidatePaths(home: string = homedir(), files: CliFiles = NODE_FILES): Readonly<Record<AiRunnerKind, readonly string[]>> {
  const local = nodePath.join(home, '.local', 'bin');
  const npmGlobal = nodePath.join(home, '.npm-global', 'bin');
  const at = (name: string, extra: readonly string[] = []) => Object.freeze([
    nodePath.join('/opt/homebrew/bin', name), nodePath.join('/usr/local/bin', name), nodePath.join(local, name), nodePath.join(npmGlobal, name), ...extra,
  ]);
  return Object.freeze({
    codex: at('codex', versionManagerPaths(home, 'codex', files)),
    claude: at('claude', versionManagerPaths(home, 'claude', files)),
    agy: at('agy'),
    ollama: at('ollama', ['/Applications/Ollama.app/Contents/Resources/ollama']),
  });
}

/**
 * The search path a CLI runs with: its own folder first, so a script finds the `node` it was installed with, then the
 * fixed PATH. The fixed PATH alone when others can change that folder or the `node` in it.
 */
export function cliSearchPath(file: string, files: CliFiles = NODE_FILES): string {
  const folder = nodePath.dirname(file);
  if (!nodePath.isAbsolute(file) || folder.includes(':') || !onlyMineToChange(folder, files)) return SCRUBBED_PATH;
  const node = nodePath.join(folder, 'node');
  if (files.stat(node) !== null && !onlyMineToChange(node, files)) return SCRUBBED_PATH;
  return [folder, ...SCRUBBED_PATH.split(':').filter(entry => entry !== folder)].join(':');
}

/** The environment a CLI runs with: the allowlist above from `source`, and the fixed PATH (`cliSearchPath` of `file`). */
export function scrubbedEnvironment(source: NodeJS.ProcessEnv = process.env, file?: string): Record<string, string> {
  const env: Record<string, string> = { PATH: file === undefined ? SCRUBBED_PATH : cliSearchPath(file) };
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

/** A model name safe inside a TOML string (the contract's own pattern; no quote or backslash). */
const CODEX_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/u;

/**
 * The overrides a codex run with `model` carries (the model as `-c model="..."`, so the run and its probe name it the
 * same way); null for a model name that is not safe to pass.
 */
export function codexRunOverrides(model?: string): readonly string[] | null {
  if (model === undefined) return CODEX_CONFIG_OVERRIDES;
  if (!CODEX_MODEL.test(model)) return null;
  return Object.freeze([...CODEX_CONFIG_OVERRIDES, '-c', `model="${model}"`]);
}

/** Renders the model-visible prompt, tool list included, as JSON, for the run with `model`. No model call. */
export function codexToolsProbeArgs(model?: string): readonly string[] {
  const overrides = codexRunOverrides(model);
  if (overrides === null) throw new Error('unsafe model name');
  return Object.freeze(['debug', 'prompt-input', ...overrides, 'ping']);
}

/** The probe for the default model (what detection checks before offering codex). */
export const CODEX_TOOLS_PROBE_ARGS: readonly string[] = codexToolsProbeArgs();

/** Namespaces codex puts its own tools in. Any other (an MCP server, an app) withholds codex. */
const CODEX_NAMESPACES: ReadonlySet<string> = new Set(['functions', 'clock', 'collaboration']);
/**
 * Tools that cannot reach the disk, the network or another program beyond the turn's own model:
 * - waiting, asking the (absent) person, the clock;
 * - the sub-agent helpers that only address agents already spawned (`spawn_agent` itself is judged on its schema:
 *   a sub-agent may pick its own model, whose tool list was never probed);
 * - the MCP resource readers, which have no server to read from (`mcp_servers={}`, apps off).
 */
const CODEX_INERT_TOOLS: ReadonlySet<string> = new Set([
  'wait', 'request_user_input', 'request_user_input_async', 'send_message_to_user_async', 'sleep', 'curr_time', 'clock__curr_time',
  'followup_task', 'interrupt_agent', 'list_agents', 'send_message', 'wait_agent', 'close_agent',
  'list_mcp_resource_templates', 'list_mcp_resources', 'read_mcp_resource',
]);
const CODE_MODE_CONTAINER = /^Run JavaScript code to orchestrate\/compose tool calls\b/u;
const CODE_MODE_SEALED = 'no file system, no network access';
const NESTED_TOOL = /^### `([^`\n]+)`$/gmu;
const READ_ONLY_NEVER = ['`sandbox_mode` is `read-only`', 'Approval policy is currently never'] as const;

/**
 * A `spawn_agent` whose schema closes its arguments and offers no `model` (or provider/profile) override: its sub-agents
 * run on the probed model with the same overrides. codex 0.174.0 offers `model`, so codex is withheld there.
 */
function spawnPinned(parameters: unknown): boolean {
  if (typeof parameters !== 'object' || parameters === null) return false;
  const { properties, additionalProperties } = parameters as { properties?: unknown; additionalProperties?: unknown };
  if (additionalProperties !== false || typeof properties !== 'object' || properties === null) return false;
  return !Object.keys(properties).some(key => /model|provider|profile|config/iu.test(key));
}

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
      const { type, name, description, parameters, tools: children } = tool as { type?: unknown; name?: unknown; description?: unknown; parameters?: unknown; tools?: unknown };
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
      if (name === 'spawn_agent' && namespace === 'collaboration') {
        if (!spawnPinned(parameters)) blocked.push(id);
        continue;
      }
      if (!passes(name)) blocked.push(id);
    }
    return true;
  };
  for (const list of toolLists) if (!visit(list, null)) return unparseable;
  return { offered: blocked.length === 0, tools, blocked };
}

export type CodexProbeHome = 'throwaway' | 'own';

export interface CatalogDeps {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** Size, mode and kind of the file at `path`, following links; null when absent. */
  readonly stat: (path: string) => Promise<{ readonly isFile: boolean; readonly mode: number } | null>;
  /** Runs `file` with `args`, no shell; resolves stdout, rejects on a non-zero exit, a signal or the timeout. */
  readonly probe: (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;
  /**
   * Runs codex at `path` with `args` (the tools probe), no shell, in a throwaway working directory, so no project file
   * shapes the answer; resolves stdout. `throwaway`: that folder is also an empty CODEX_HOME (no config at all, as
   * `--ignore-user-config` means). `own`: the person's codex home, as the run uses it (skills or plugins there could
   * add tools). Neither reads a codex file from this app.
   */
  readonly probeCodexTools: (path: string, args: readonly string[], home: CodexProbeHome) => Promise<string>;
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
        env: scrubbedEnvironment(process.env, file), cwd: homedir(), encoding: 'utf8',
      }, (error, stdout) => {
        if (error) reject(new Error('probe failed'));
        else resolve(String(stdout));
      });
    }),
    probeCodexTools: async (path, args, home) => {
      const folder = await nodeFs.mkdtemp(nodePath.join(tmpdir(), 'gimpshop-codex-probe-'));
      try {
        return await new Promise<string>((resolve, reject) => {
          execFile(path, [...args], {
            timeout: CODEX_TOOLS_PROBE_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: TOOLS_PROBE_OUTPUT_BUFFER, shell: false, windowsHide: true,
            env: home === 'throwaway' ? { ...scrubbedEnvironment(process.env, path), CODEX_HOME: folder } : scrubbedEnvironment(process.env, path), cwd: folder, encoding: 'utf8',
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
  /** `at-run`: listed, but each run must first pass `codexToolsCleared` (own-home probe, after consent). */
  readonly check?: 'at-run';
}

export interface AiCatalog {
  readonly clis: readonly { readonly id: DesktopAiCli; readonly version: string }[];
  readonly local: readonly { readonly id: string; readonly label: string }[];
  /** CLIs listed as needing a check inside each run (codex), not offered outright. */
  readonly needsCheck: readonly DesktopAiCli[];
  /** What `ai.run` may start, by id. Paths never cross IPC. */
  readonly runnable: ReadonlyMap<string, CatalogEntry>;
}

async function firstExecutable(deps: CatalogDeps, paths: readonly string[]): Promise<string | null> {
  for (const path of paths) if (isSafeExecutable(await deps.stat(path))) return path;
  return null;
}

async function firstWithVersion(deps: CatalogDeps, paths: readonly string[]): Promise<{ path: string; version: string } | null> {
  const path = await firstExecutable(deps, paths);
  if (path === null) return null;
  const version = await deps.probe(path, ['--version'], CATALOG_PROBE_TIMEOUT_MS).then(parseVersion, () => null);
  return version === null ? null : { path, version };
}

/** Numeric dotted parts of a version ("2.1.346 (Claude Code)" -> [2, 1, 346]). */
function versionParts(version: string): number[] {
  return (/^\d+(?:\.\d+)*/u.exec(version)?.[0] ?? '').split('.').filter(Boolean).map(Number);
}

function newerThan(a: string, b: string): boolean {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/**
 * Every safe candidate that answers `--version`, newest wins (earlier candidate on a tie). An old copy earlier on the
 * list (an outdated Homebrew claude) must not hide the one the person updates and runs. `ai.list`, `ai.run`, the
 * engine's planner (`engineSetup.ts`) and the Accounts list (`cliAccounts.ts`) all pick claude with this, so they
 * cannot use different copies.
 */
export async function newestExecutable(deps: {
  readonly isSafe: (path: string) => Promise<boolean>;
  readonly probe: CatalogDeps['probe'];
}, paths: readonly string[]): Promise<{ path: string; version: string } | null> {
  let best = null as { path: string; version: string } | null;
  for (const path of paths) {
    if (!await deps.isSafe(path)) continue;
    const version = await deps.probe(path, ['--version'], CATALOG_PROBE_TIMEOUT_MS).then(parseVersion, () => null);
    if (version === null) continue;
    if (best === null || newerThan(version, best.version)) best = { path, version };
  }
  return best;
}

/**
 * CLIs whose planner turn runs with every agent tool off (no shell, file reads, MCP or browser), so only the request
 * and its images leave. agy has no flag that turns its tools off (`--sandbox` only restricts its terminal), so it is
 * not offered until one is proven. codex is offered only on a clean tools probe as well (`judgeCodexTools`).
 */
const TOOLS_OFF_PROVEN: ReadonlySet<DesktopAiCli> = new Set<DesktopAiCli>(['codex', 'claude']);

/**
 * Empty-home tools-probe verdicts by codex path, version and model, for the life of the app (the empty home cannot
 * change without the binary changing). A failed probe is not remembered. Own-home verdicts are never stored.
 */
const CODEX_VERDICTS = new Map<string, boolean>();

/**
 * Whether codex with `model` has no agent tools in an empty codex home (no config, no sign-in used). Cached per
 * (path, version, model). The only codex probe detection runs, so it is safe before any consent.
 */
export async function codexEmptyHomeCleared(
  deps: CatalogDeps, path: string, version: string, model: string | undefined, verdicts: Map<string, boolean> = CODEX_VERDICTS,
): Promise<boolean> {
  if (codexRunOverrides(model) === null) return false;
  const key = `${path}\n${version}\n${model ?? ''}`;
  const known = verdicts.get(key);
  if (known !== undefined) return known;
  let stdout: string;
  try {
    stdout = await deps.probeCodexTools(path, codexToolsProbeArgs(model), 'throwaway');
  } catch {
    return false;
  }
  const offered = judgeCodexTools(stdout).offered;
  verdicts.set(key, offered);
  return offered;
}

/**
 * Whether a codex run with `model` (undefined = codex's default) has no agent tools: clean in an empty codex home
 * (cached) and, probed again on every call, in the person's own home (which the run uses). Call only inside a
 * consented `ai.run`, immediately before the run: the own-home probe may reach codex's provider with the person's
 * sign-in. A model name unsafe to pass, a failed probe or any unclean list answers false.
 */
export async function codexToolsCleared(
  deps: CatalogDeps, path: string, version: string, model: string | undefined, verdicts: Map<string, boolean> = CODEX_VERDICTS,
): Promise<boolean> {
  if (!(await codexEmptyHomeCleared(deps, path, version, model, verdicts))) return false;
  try {
    return judgeCodexTools(await deps.probeCodexTools(path, codexToolsProbeArgs(model), 'own')).offered;
  } catch {
    return false;
  }
}

/** Detects every runner in parallel; a runner that is absent, unsafe or does not answer is left out. */
export async function detectAiCatalog(deps: CatalogDeps = nodeCatalogDeps(), verdicts: Map<string, boolean> = CODEX_VERDICTS): Promise<AiCatalog> {
  const runnable = new Map<string, CatalogEntry>();
  if (deps.platform === 'win32') return { clis: [], local: [], needsCheck: [], runnable };
  const candidates = candidatePaths(deps.home);
  const clis = await Promise.all(DESKTOP_AI_CLIS.filter(id => TOOLS_OFF_PROVEN.has(id)).map(async (id) => {
    const found = id === 'claude' ? await newestExecutable({ isSafe: async path => isSafeExecutable(await deps.stat(path)), probe: deps.probe }, candidates[id]) : await firstWithVersion(deps, candidates[id]);
    if (found === null) return null;
    const { path, version } = found;
    // codex: the empty-home probe only. The own-home probe uses the person's sign-in, so it waits for a consented run.
    if (id === 'codex' && !(await codexEmptyHomeCleared(deps, path, version, undefined, verdicts))) return null;
    runnable.set(id, id === 'codex' ? { kind: id, id, path, version, check: 'at-run' } : { kind: id, id, path, version });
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
  const listed = clis.filter((cli): cli is { id: DesktopAiCli; version: string } => cli !== null);
  return {
    clis: listed,
    local,
    needsCheck: listed.filter(cli => runnable.get(cli.id)?.check === 'at-run').map(cli => cli.id),
    runnable,
  };
}
