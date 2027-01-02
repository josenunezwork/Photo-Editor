// The person's installed AI command-line tools (codex, claude, agy) and local model runners (ollama), found at
// fixed candidate locations only. A GUI app on macOS does not inherit the login shell's PATH, so the shell never
// searches PATH: it checks the Homebrew, npm-global and `~/.local/bin` locations derived from `homedir()`, then the
// default folders of nvm, fnm, Bun and pnpm and `~/.claude/local`. No shell file or variable names a folder. A file
// counts only when nobody but this person (or root) can change it or anything on the way to it (`canRunCli`).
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

import { execFile, execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readlinkSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import * as nodePath from 'node:path';

import { isNativeProgramStart, DESKTOP_AI_CLIS, DESKTOP_MAX_AI_LABEL_LENGTH, DESKTOP_MAX_AI_LOCAL, type DesktopAiCli } from '../../src/lib/platform/host/desktopBridgeContract';

export const CATALOG_PROBE_TIMEOUT_MS = 5000;
const PROBE_OUTPUT_BUFFER = 64 * 1024;
/** The tools probe renders the whole prompt (about 70 kB on codex 0.174.0). */
const TOOLS_PROBE_OUTPUT_BUFFER = 4 * 1024 * 1024;
export const CODEX_TOOLS_PROBE_TIMEOUT_MS = 15_000;
/** Directories every CLI may need to find its own interpreter (`node` for npm-installed codex). Never the inherited PATH. */
export const SCRUBBED_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
/** The only variables a CLI inherits. No provider key variable is on it: a CLI uses its own login. The last one says where claude keeps that (claudeFolder.ts). */
export const INHERITED_ENV_KEYS = Object.freeze(['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'CLAUDE_CONFIG_DIR'] as const);

export type AiRunnerKind = DesktopAiCli | 'ollama';

/** The file questions the per-user folders need. */
export interface CliFiles {
  /** This person's user id. */
  readonly uid: number;
  /** The names in `folder`; none when it cannot be read. */
  readonly list: (folder: string) => readonly string[];
  /** The entry itself, links not followed; null when absent. */
  readonly lstat: (path: string) => { readonly kind: 'file' | 'folder' | 'link' | 'other'; readonly mode: number; readonly uid: number; readonly gid: number } | null;
  readonly readlink: (path: string) => string | null;
  /** Whether a macOS access list lets anyone but this person change one of `paths`, or cannot be read. */
  readonly othersMayWrite: (paths: readonly string[]) => boolean;
}

const LS = '/bin/ls';
const ACCESS_ENTRY = /^ \d+: (.+?)(?: inherited)? (allow|deny) (.+)$/u;
const ACCESS_WRITE = /\b(?:write|append|add_file|add_subdirectory|delete|delete_child|writeattr|writeextattr|writesecurity|chown)\b/u;

/** Reads access lists with `ls -lde` (no shell, fixed path). Any doubt answers true. */
function accessListOpen(paths: readonly string[]): boolean {
  if (process.platform !== 'darwin') return false;
  // eslint-disable-next-line no-control-regex -- a line break in a name could hide or fake an entry line.
  if (paths.some(path => /[\u0000-\u001f\u007f]/u.test(path))) return true;
  try {
    const mine = `user:${userInfo().username}`;
    const text = execFileSync(LS, ['-lde', '--', ...paths], { encoding: 'utf8', env: {}, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    return text.split('\n').filter(line => /^ \d+: /u.test(line)).some((line) => {
      const entry = ACCESS_ENTRY.exec(line);
      return entry === null || (entry[2] === 'allow' && entry[1] !== mine && ACCESS_WRITE.test(entry[3]!));
    });
  } catch {
    return true;
  }
}

const NODE_FILES: CliFiles = Object.freeze({
  uid: process.getuid?.() ?? -1,
  list: (folder: string) => { try { return readdirSync(folder); } catch { return []; } },
  lstat: (path: string) => {
    try {
      const info = lstatSync(path);
      return { kind: info.isSymbolicLink() ? 'link' as const : info.isFile() ? 'file' as const : info.isDirectory() ? 'folder' as const : 'other' as const, mode: info.mode, uid: info.uid, gid: info.gid };
    } catch {
      return null;
    }
  },
  readlink: (path: string) => { try { return readlinkSync(path); } catch { return null; } },
  othersMayWrite: accessListOpen,
});

const MAX_LINKS = 32;
/** Homebrew's own trees. It normally leaves bin, lib, Cellar, Caskroom and opt writable by the `admin` group (gid 80). */
const HOMEBREW_PREFIXES = ['/opt/homebrew', '/usr/local'] as const;
const ADMIN_GROUP = 80;
const inHomebrew = (entry: string): boolean => HOMEBREW_PREFIXES.some(prefix => entry === prefix || entry.startsWith(`${prefix}/`));

/**
 * The real path `path` leads to, when only this person (or root) can change what it names; else null. Walks one name
 * at a time from `/`, through every link: each folder, link and file passed must be owned by one of them, and each
 * folder and file must be closed to group and others, by mode and by access list. A sticky folder (`/private/tmp`)
 * passes, since others cannot replace this person's entries in it; so does, with `allowHomebrew`, an entry inside a
 * Homebrew prefix that only the admin group can also write. Nobody else can then redirect `path`, so it may be run by its own name. `codexCliProcess.ts` has its own copy; `__fixtures__/ownPathCases.ts` tests both.
 */
export function resolveOwnPath(path: string, files: CliFiles = NODE_FILES, allowHomebrew = false): string | null {
  const walk = walkOwnPath(path, files, allowHomebrew);
  return walk.real === null || walk.open !== null || files.othersMayWrite(walk.passed) ? null : walk.real;
}

interface OwnPathWalk {
  /** Where the path leads, allowed or not; null when broken or not absolute. */
  readonly real: string | null;
  /** Every entry on the way whose owner and mode are allowed. Access lists are not read yet. */
  readonly passed: readonly string[];
  /** The first entry whose owner or mode is not allowed. Anything but null refuses the path. */
  readonly open: string | null;
}

function walkOwnPath(path: string, files: CliFiles, allowHomebrew: boolean): OwnPathWalk {
  const passed = new Set<string>();
  let open = null as string | null;
  const end = (real: string | null): OwnPathWalk => ({ real, passed: [...passed], open });
  if (!nodePath.isAbsolute(path)) return end(null);
  const left = path.split('/');
  let at = '/';
  let links = 0;
  const visit = (entry: string): 'file' | 'folder' | 'link' | 'other' | null => {
    const info = files.lstat(entry);
    if (info === null) return null;
    if (info.uid !== files.uid && info.uid !== 0) { open ??= entry; return info.kind; }
    const adminOnly = allowHomebrew && inHomebrew(entry) && info.gid === ADMIN_GROUP && (info.mode & 0o002) === 0;
    if (info.kind !== 'link' && (info.mode & 0o022) !== 0 && !adminOnly && (info.kind !== 'folder' || (info.mode & 0o1000) === 0)) { open ??= entry; return info.kind; }
    passed.add(entry);
    return info.kind;
  };
  if (visit(at) === null) return end(null);
  while (left.length > 0) {
    const name = left.shift()!;
    if (name === '' || name === '.') continue;
    if (name === '..') { at = nodePath.dirname(at); continue; }
    const next = nodePath.join(at, name);
    const kind = visit(next);
    if (kind === null) return end(null);
    if (kind !== 'link') { at = next; continue; }
    const target = files.readlink(next);
    links += 1;
    if (target === null || target === '' || links > MAX_LINKS) return end(null);
    left.unshift(...target.split('/'));
    if (nodePath.isAbsolute(target)) at = '/';
  }
  return end(at);
}

const OLLAMA_APP = '/Applications/Ollama.app/Contents/Resources/ollama';

/**
 * Whether the CLI at `path` may run, asked again just before every run: a regular file with an execute bit that only
 * this person or root can change or redirect. Inside a Homebrew prefix the admin group may write too: an admin can
 * already replace Homebrew's programs. A link that leaves the prefix is held to the full rule. The Ollama app keeps the file-mode rule: `/Applications` is always
 * open to the admin group.
 */
export function canRunCli(path: string, files: CliFiles = NODE_FILES): boolean {
  if (path === OLLAMA_APP) return true;
  // Most candidates do not exist: ask that before walking.
  if (files.lstat(path) === null) return false;
  const real = resolveOwnPath(path, files, true);
  const info = real === null ? null : files.lstat(real);
  // Who may write the file was settled above.
  return info !== null && info.kind === 'file' && (info.mode & 0o111) !== 0;
}

/**
 * The folder, link or file that makes `canRunCli` refuse the CLI at `path`: another account can change it. Null when the
 * CLI is absent, broken, no program or allowed, and when the access lists could not be read, since then nothing is known
 * to be open.
 */
export function refusedAt(path: string, files: CliFiles = NODE_FILES): string | null {
  if (path === OLLAMA_APP || files.lstat(path) === null) return null;
  const walk = walkOwnPath(path, files, true);
  const info = walk.real === null ? null : files.lstat(walk.real);
  if (info === null || info.kind !== 'file' || (info.mode & 0o111) === 0) return null;
  if (walk.open !== null) return walk.open;
  if (!files.othersMayWrite(walk.passed)) return null;
  // `/` comes first, so an unreadable list answers with it.
  const entry = walk.passed.find(passed => files.othersMayWrite([passed])) ?? null;
  return entry === '/' ? null : entry;
}

/** Kind and mode of the CLI at `path`, links followed; null when absent or `canRunCli` refuses it. */
export async function statCli(path: string): Promise<{ readonly isFile: boolean; readonly mode: number } | null> {
  if (!canRunCli(path)) return null;
  try {
    const info = await nodeFs.stat(path);
    // `canRunCli` accepted its writers (Homebrew's admin group), so `isSafeExecutable` must not refuse them again.
    return { isFile: info.isFile(), mode: path === OLLAMA_APP ? info.mode : info.mode & ~0o022 };
  } catch {
    return null;
  }
}

/** Whether the file `path` leads to is a compiled program, not a script that starts another one; false when it cannot be read. */
export async function isNativeProgram(path: string): Promise<boolean> {
  try {
    const file = await nodeFs.open(path, 'r');
    try {
      const start = new Uint8Array(4);
      return (await file.read(start, 0, 4, 0)).bytesRead === 4 && isNativeProgramStart(start);
    } finally { await file.close(); }
  } catch { return false; }
}

/** Copies of one CLI listed per version manager, newest Node first. */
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
 * npm's `codex` is a script that needs `node`, so the program inside its package comes first. `usable` is replaced only
 * to ask why a copy is refused (`refusedAt`), never to run one.
 */
export function versionManagerPaths(
  home: string, name: string, files: CliFiles = NODE_FILES, usable: (path: string) => boolean = path => canRunCli(path, files),
): readonly string[] {
  // The limit counts Node versions that hold the CLI, so newer ones without it do not hide an older one with it.
  const inVersions = (folder: string, prefix: string): string[] => {
    const found: string[][] = [];
    const versions = files.list(folder).filter(entry => NODE_VERSION.test(entry)).sort((a, b) => (newerThan(a.slice(1), b.slice(1)) ? -1 : 1));
    for (const version of versions) {
      const root = nodePath.join(folder, version, prefix);
      const paths = [
        ...(name === 'codex' ? [nodePath.join(root, 'lib', 'node_modules', '@openai', 'codex', 'node_modules', '@openai', CODEX_NATIVE.pkg, 'vendor', CODEX_NATIVE.triple, 'bin', name)] : []),
        nodePath.join(root, 'bin', name),
      ].filter(usable);
      if (paths.length > 0) found.push(paths);
      if (found.length === MAX_NODE_VERSIONS) break;
    }
    return found.flat();
  };
  const fnm = [['.local', 'share', 'fnm'], ['.fnm'], ['Library', 'Application Support', 'fnm']];
  const single = [nodePath.join(home, '.bun', 'bin', name), nodePath.join(home, 'Library', 'pnpm', 'bin', name), nodePath.join(home, 'Library', 'pnpm', name)];
  if (name === 'claude') single.push(nodePath.join(home, '.claude', 'local', name));
  return [
    ...inVersions(nodePath.join(home, '.nvm', 'versions', 'node'), ''),
    ...fnm.flatMap(base => inVersions(nodePath.join(home, ...base, 'node-versions'), 'installation')),
    ...single.filter(usable),
  ];
}

/** The folders every CLI is looked for in, in order of preference: Homebrew's two, then this person's own two. */
export function fixedCliFolders(home: string): readonly string[] {
  return ['/opt/homebrew/bin', '/usr/local/bin', nodePath.join(home, '.local', 'bin'), nodePath.join(home, '.npm-global', 'bin')];
}

/** Executable locations per runner, in order of preference: the fixed folders, then the version managers' folders. */
export function candidatePaths(home: string = homedir(), files: CliFiles = NODE_FILES): Readonly<Record<AiRunnerKind, readonly string[]>> {
  const folders = fixedCliFolders(home);
  // A copy in the person's own folders that fails the full rule is not listed, so no caller can pick it.
  const allowed = (path: string): boolean => files.lstat(path) === null || canRunCli(path, files);
  const at = (name: string, extra: readonly string[] = []) => Object.freeze([
    ...folders.map(folder => nodePath.join(folder, name)).filter(path => !path.startsWith(`${home}/`) || allowed(path)), ...extra,
  ]);
  return Object.freeze({
    codex: at('codex', versionManagerPaths(home, 'codex', files)),
    claude: at('claude', versionManagerPaths(home, 'claude', files)),
    agy: at('agy'),
    ollama: at('ollama', [OLLAMA_APP]),
  });
}

/**
 * The search path a CLI runs with: its own folder first, so a script finds the `node` it was installed with, then the
 * fixed PATH. The fixed PATH alone when others can change that folder or the `node` in it.
 */
export function cliSearchPath(file: string, files: CliFiles = NODE_FILES): string {
  const folder = resolveOwnPath(nodePath.dirname(file), files);
  if (folder === null || folder.includes(':')) return SCRUBBED_PATH;
  // A link that leads nowhere counts: someone else might create its target.
  const node = nodePath.join(folder, 'node');
  if (files.lstat(node) !== null && resolveOwnPath(node, files) === null) return SCRUBBED_PATH;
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
  // Else the folder of the run and the day go along.
  '-c', 'include_environment_context=false',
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
  /** Size, mode and kind of the file at `path`, following links; null when absent or not allowed to run (`canRunCli`). */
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
    stat: statCli,
    probe: (file, args, timeoutMs) => new Promise((resolve, reject) => {
      if (!canRunCli(file)) { reject(new Error('probe failed')); return; }
      execFile(file, [...args], {
        timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: PROBE_OUTPUT_BUFFER, shell: false, windowsHide: true,
        env: scrubbedEnvironment(process.env, file), cwd: homedir(), encoding: 'utf8',
      }, (error, stdout) => {
        if (error) reject(new Error('probe failed'));
        else resolve(String(stdout));
      });
    }),
    probeCodexTools: async (path, args, home) => {
      if (!canRunCli(path)) throw new Error('probe failed');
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

export function newerThan(a: string, b: string): boolean {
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
