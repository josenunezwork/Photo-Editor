// The person's installed AI command-line tools (codex, claude, agy) and local model runners (ollama), found at
// fixed candidate locations only. A GUI app on macOS does not inherit the login shell's PATH, so the shell never
// searches PATH: it checks the Homebrew, npm-global and `~/.local/bin` locations derived from `homedir()`.
//
// - Detection is a `stat` of each candidate (a regular file, executable, not group- or world-writable) and one
//   `<cli> --version` with an argument array, no shell, a 5 s timeout and the scrubbed environment `ai.ts` uses.
// - Nothing under a CLI's config or credential folders (`~/.codex`, `~/.claude`, `~/.gemini`, ...) is opened.
// - Local models come from `ollama list` (the local runner's own catalogue), same limits.

import { execFile } from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';

import { DESKTOP_AI_CLIS, DESKTOP_MAX_AI_LABEL_LENGTH, DESKTOP_MAX_AI_LOCAL, type DesktopAiCli } from '../../src/lib/platform/host/desktopBridgeContract';

export const CATALOG_PROBE_TIMEOUT_MS = 5000;
const PROBE_OUTPUT_BUFFER = 64 * 1024;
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

export interface CatalogDeps {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** Size, mode and kind of the file at `path`, following links; null when absent. */
  readonly stat: (path: string) => Promise<{ readonly isFile: boolean; readonly mode: number } | null>;
  /** Runs `file` with `args`, no shell; resolves stdout, rejects on a non-zero exit, a signal or the timeout. */
  readonly probe: (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;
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
 * not offered until one is proven.
 */
const TOOLS_OFF_PROVEN: ReadonlySet<DesktopAiCli> = new Set<DesktopAiCli>(['codex', 'claude']);

/** Detects every runner in parallel; a runner that is absent, unsafe or does not answer is left out. */
export async function detectAiCatalog(deps: CatalogDeps = nodeCatalogDeps()): Promise<AiCatalog> {
  const runnable = new Map<string, CatalogEntry>();
  if (deps.platform === 'win32') return { clis: [], local: [], runnable };
  const candidates = candidatePaths(deps.home);
  const clis = await Promise.all(DESKTOP_AI_CLIS.filter(id => TOOLS_OFF_PROVEN.has(id)).map(async (id) => {
    const path = await firstExecutable(deps, candidates[id]);
    if (path === null) return null;
    const version = await deps.probe(path, ['--version'], CATALOG_PROBE_TIMEOUT_MS).then(parseVersion, () => null);
    if (version === null) return null;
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
