// Starts, watches and stops the local image engine for the desktop app. It never runs a shell, never
// reads a key, and never signals a process it cannot prove it started.
//
// - Settings: `<userData>/desktop.json` `{ engineRepo, nodePath, autoStart }` (a developer override: repo
//   mode). A GUI app has no shell PATH, so `nodePath` is required and absolute. When it is missing or
//   invalid and the app carries `<resources>/engine/scripts/generalImageWorker/engine.mjs`, the engine is
//   the bundled one (bundled mode); with neither the state is `not-configured`.
// - Start: `nodePath <engineRepo>/scripts/engine-launch.mjs --origin gimpshop://app`, its own process
//   group, piped stdio, PATH = repo tools, then node's folder, then a short system PATH.
// - Bundled start: `utilityProcess.fork(<bundle>, ['--origin', 'gimpshop://app'])` (an injected `fork`)
//   with an allowlisted environment: no provider key is inherited, and the engine's saved settings are
//   `<userData>/engine-settings.json`, never the owner's `~/.config/gimpshop/engine.json`.
// - The engine prints its pairing line once; the token is kept in memory only. Every 64-hex run in
//   the engine's output is replaced by `<token>` before it reaches `<userData>/logs/engine.log`.
// - `<userData>/engine.pid` holds `{ pid, pgid, startedAt }` (`startedAt` = `ps -o lstart=`). Before
//   any signal the start time is checked again; a mismatch means the PID was reused and nothing is sent.
// - Stop is SIGTERM to the group and nothing more: the engine settles its spending ledger for up to
//   120 s (README "Spending Ledger Limits"), so SIGKILL is never sent. The state is `draining` until the
//   process exits; a live recorded PID found at launch is also `draining`, then a start. A bundled engine
//   has no process group: stop is one `kill()` (SIGTERM to its pid), sent once.
// - Before each bundled start, an injected `prepareBundled` (engineSetup.ts) writes the engine's settings file
//   and may add `OPENAI_API_KEY` / `GEMINI_API_KEY` (only those names) for providers the person allowed. It
//   answering null (no planner) means no fork and `failed`. The environment is never logged.

import * as fs from 'node:fs';
import * as nodePath from 'node:path';

import { DESKTOP_APP_ORIGIN, type DesktopEngineState } from '../../src/lib/platform/host/desktopBridgeContract';
import type { EngineChannel } from './enginePictures';
import { APP_SHORT_NAME } from './brand';

export const ENGINE_HOST = '127.0.0.1';
export const ENGINE_PORT = 48732;
/** The engine's ledger drain (`WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS`) plus a margin for its own exit. */
export const ENGINE_DRAIN_WAIT_MS = 135_000;
export const ENGINE_LOG_MAX_BYTES = 1024 * 1024;
const SYSTEM_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const PAIRING_LINE = /^Open the editor connected to it: gimpshop:\/\/app\/#engine=([0-9a-f]{64})$/u;
const HEX_RUN = /[0-9a-fA-F]{64,}/gu;
const TOKEN_HEX_LENGTH = 64;
/** The bundled engine, relative to the app's resources folder (electron-builder `extraResources`). */
export const BUNDLED_ENGINE_ENTRY = ['engine', 'scripts', 'generalImageWorker', 'engine.mjs'] as const;
export const ENGINE_SERVICE_NAME = `${APP_SHORT_NAME} Image Engine`;
/** The only variables a bundled engine inherits; PATH and GIMPSHOP_ENGINE_SETTINGS are set, never inherited. */
export const BUNDLED_ENV_KEYS = ['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'CLAUDE_CONFIG_DIR'] as const;
/** How long the bundled `--smoke` may take before it counts as failed. */
export const BUNDLED_SMOKE_TIMEOUT_MS = 60_000;
const SMOKE_PASS = /^PASS: engine smoke/u;

/** Hex characters at the end of `text`, counted backward: an end-anchored regex rescans from every start (quadratic). */
function trailingHexLength(text: string): number {
  let i = text.length;
  while (i > 0 && isHexCode(text.charCodeAt(i - 1))) i -= 1;
  return text.length - i;
}

/** Hex characters at the start of `text`. */
function leadingHexLength(text: string): number {
  let i = 0;
  while (i < text.length && isHexCode(text.charCodeAt(i))) i += 1;
  return i;
}

function isHexCode(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

const HOLDOUT = /held-?out|hold-?out/iu;

/** Why the last start failed, for the log and the tests; the bridge carries only the state. */
export type EngineFailure = 'engine-tools-missing' | 'spawn-failed' | 'exited' | 'pid-file' | 'no-planner' | 'settings';
/** The only variables `prepareBundled` may add to the bundled engine's environment. */
export const BUNDLED_KEY_ENV_NAMES = ['OPENAI_API_KEY', 'GEMINI_API_KEY'] as const;

export interface EngineConfig { readonly engineRepo: string; readonly nodePath: string; readonly autoStart: boolean }
/** How the engine starts: the desktop.json checkout (repo) or the copy inside the app (bundled). */
export type EngineLaunch = ({ readonly mode: 'repo' } & EngineConfig) | { readonly mode: 'bundled'; readonly entry: string };
export interface EngineStatus { readonly state: DesktopEngineState; readonly failure?: EngineFailure }
/** `<userData>/engine.pid`. `mode` is written only for a bundled engine; main's records have none and read as repo. */
interface PidRecord { readonly pid: number; readonly pgid: number; readonly startedAt: string; readonly mode?: 'bundled' }

export interface ReadableLike { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown }
export interface ChildLike {
  readonly pid?: number;
  readonly stdout: ReadableLike | null;
  readonly stderr: ReadableLike | null;
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}
export interface SpawnOptionsLike {
  readonly cwd: string;
  readonly detached: true;
  readonly stdio: readonly ['ignore', 'pipe', 'pipe'];
  readonly env: Readonly<Record<string, string>>;
}

/** `utilityProcess.fork` options, as the section passes them. */
export interface ForkOptionsLike {
  readonly stdio: 'pipe';
  readonly serviceName: string;
  readonly env: Readonly<Record<string, string>>;
}
/** A forked utility process: `kill()` is SIGTERM to its own pid. Resolves once it has a pid (or throws). */
export interface ForkedChildLike extends ChildLike { kill(): boolean; readonly channel?: EngineChannel }
export type ForkLike = (entry: string, args: readonly string[], options: ForkOptionsLike) => Promise<ForkedChildLike>;

export interface SupervisorDeps {
  readonly userDataPath: string;
  readonly spawn: (command: string, args: readonly string[], options: SpawnOptionsLike) => ChildLike;
  /** Starts the bundled engine (`utilityProcess.fork`); absent outside Electron. */
  readonly fork?: ForkLike;
  /** The app's resources folder (`process.resourcesPath`); the bundled engine is looked for there. */
  readonly resourcesPath?: string;
  /** True when something accepts connections on host:port. */
  readonly isListening: (host: string, port: number) => Promise<boolean>;
  /** `process.kill`; `signal` 0 only probes. Throws when the process does not exist. */
  readonly kill: (pid: number, signal: 'SIGTERM' | 0) => void;
  /** `ps -o lstart= -p <pid>`, trimmed, or null when the process does not exist. */
  readonly startTimeOf: (pid: number) => Promise<string | null>;
  readonly onChange: (status: EngineStatus) => void;
  /** The environment the child inherits (minus PATH and Electron's own variables). */
  readonly baseEnv?: Readonly<Record<string, string | undefined>>;
  readonly pollMs?: number;
  /**
   * Runs before each bundled fork: writes the engine's settings and returns extra environment (key variables of
   * allowed providers only). Null: there is no planner, so nothing is forked. Absent: the plain allowlisted env.
   */
  readonly prepareBundled?: () => Promise<{ readonly env: Readonly<Record<string, string>> } | null>;
}

export interface EngineSupervisor {
  status(): EngineStatus;
  start(): Promise<EngineStatus>;
  stop(): Promise<EngineStatus>;
  /** The pairing token while running, else null. Memory only. */
  pairing(): string | null;
  /** At launch: a live engine recorded by an earlier session is `draining`; `autoStart` starts after it. */
  restore(autoStart: boolean): Promise<EngineStatus>;
  /** Resolves once no engine of ours is running, or after `timeoutMs`. */
  waitForExit(timeoutMs: number): Promise<boolean>;
  readConfig(): EngineConfig | null;
  /** How a start would launch the engine now, or null when there is nothing to start. */
  launch(): EngineLaunch | null;
}

/** Replaces every run of 64 or more hex digits with `<token>`. */
export function redactTokens(text: string): string {
  return text.replace(HEX_RUN, '<token>');
}

/** The token from the engine's exact pairing line for the desktop origin, else null. */
export function parsePairingLine(line: string): string | null {
  return PAIRING_LINE.exec(line)?.[1] ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads and checks `<userData>/desktop.json`; null when missing or invalid. */
export function readEngineConfig(userDataPath: string, exists: (path: string) => boolean = fs.existsSync): EngineConfig | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(nodePath.join(userDataPath, 'desktop.json'), 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  const { engineRepo, nodePath: node, autoStart } = raw;
  if (typeof engineRepo !== 'string' || typeof node !== 'string') return null;
  if (autoStart !== undefined && typeof autoStart !== 'boolean') return null;
  if (!nodePath.isAbsolute(engineRepo) || !nodePath.isAbsolute(node)) return null;
  if (HOLDOUT.test(engineRepo) || HOLDOUT.test(node)) return null;
  const repo = nodePath.resolve(engineRepo);
  if (!exists(nodePath.join(repo, 'scripts', 'engine-launch.mjs'))) return null;
  return { engineRepo: repo, nodePath: nodePath.resolve(node), autoStart: autoStart === true };
}

/** The bundled engine's entry under `resourcesPath`. */
export function bundledEngineEntry(resourcesPath: string): string {
  return nodePath.join(resourcesPath, ...BUNDLED_ENGINE_ENTRY);
}

/** desktop.json wins; else the bundled engine when the app carries one; else null (`not-configured`). */
export function resolveEngineLaunch(userDataPath: string, resourcesPath: string | undefined, exists: (path: string) => boolean = fs.existsSync): EngineLaunch | null {
  const config = readEngineConfig(userDataPath, exists);
  if (config !== null) return { mode: 'repo', ...config };
  if (resourcesPath === undefined || resourcesPath === '' || HOLDOUT.test(resourcesPath)) return null;
  const entry = bundledEngineEntry(resourcesPath);
  return exists(entry) ? { mode: 'bundled', entry } : null;
}

/** The bundled engine's whole environment: the allowlist, a system PATH and the app's own settings file. */
export function bundledEngineEnv(base: Readonly<Record<string, string | undefined>>, userDataPath: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of BUNDLED_ENV_KEYS) {
    const value = base[key];
    if (value !== undefined) env[key] = value;
  }
  env.PATH = SYSTEM_PATH.join(':');
  env.GIMPSHOP_ENGINE_SETTINGS = nodePath.join(userDataPath, 'engine-settings.json');
  return env;
}

/** PATH for the engine: repo tools, node's own folder, then a short system PATH. Never the shell's. */
export function enginePath(config: EngineConfig): string {
  return [nodePath.join(config.engineRepo, 'node_modules', '.bin'), nodePath.dirname(config.nodePath), ...SYSTEM_PATH].join(':');
}

function engineEnv(config: EngineConfig, base: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || key === 'PATH' || key.startsWith('ELECTRON_')) continue;
    env[key] = value;
  }
  env.PATH = enginePath(config);
  return env;
}

export function createEngineSupervisor(deps: SupervisorDeps): EngineSupervisor {
  const pidFile = nodePath.join(deps.userDataPath, 'engine.pid');
  const logDir = nodePath.join(deps.userDataPath, 'logs');
  const logFile = nodePath.join(logDir, 'engine.log');
  const pollMs = deps.pollMs ?? 500;

  const launchOf = (): EngineLaunch | null => resolveEngineLaunch(deps.userDataPath, deps.resourcesPath);
  let state: DesktopEngineState = launchOf() === null ? 'not-configured' : 'stopped';
  let failure = undefined as EngineFailure | undefined;
  let token = null as string | null;
  let child = null as ChildLike | null;
  /** The forked bundled engine, for its `kill()`; null in repo mode. */
  let forked = null as ForkedChildLike | null;
  /** True once a bundled engine was sent its one SIGTERM. */
  let termSent = false;
  /** A bundled start is under way (no child yet); a stop meanwhile is applied once it has a pid. */
  let forkPending = false;
  let stopAfterFork = false;
  let record = null as PidRecord | null;
  let stopRequested = false;
  let startAfterDrain = false;
  let exitWaiters: Array<() => void> = [];
  let polling = false;

  const status = (): EngineStatus => (failure === undefined ? { state } : { state, failure });
  const setState = (next: DesktopEngineState, why?: EngineFailure): void => {
    const changed = next !== state || why !== failure;
    state = next;
    failure = next === 'failed' ? why : undefined;
    if (next !== 'running') token = null;
    if (changed) {
      log(`state ${next}${failure === undefined ? '' : ` (${failure})`}`);
      deps.onChange(status());
    }
  };

  function log(text: string): void {
    try {
      fs.mkdirSync(logDir, { recursive: true });
      try {
        if (fs.statSync(logFile).size > ENGINE_LOG_MAX_BYTES) fs.renameSync(logFile, `${logFile}.1`);
      } catch {
        // No log yet.
      }
      const lines = redactTokens(text).split(/\r?\n/u).filter(line => line.length > 0);
      if (lines.length > 0) fs.appendFileSync(logFile, lines.map(line => `${new Date().toISOString()} ${line}\n`).join(''));
    } catch {
      // A log that cannot be written never stops the engine.
    }
  }

  function readPidRecord(): PidRecord | null {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
      if (!isRecord(raw)) return null;
      const { pid, pgid, startedAt, mode } = raw;
      if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(pgid) || (pid as number) <= 1 || (pgid as number) <= 1 || typeof startedAt !== 'string' || startedAt === '') return null;
      return mode === 'bundled' ? { pid: pid as number, pgid: pgid as number, startedAt, mode } : { pid: pid as number, pgid: pgid as number, startedAt };
    } catch {
      return null;
    }
  }
  const removePidFile = (): void => { try { fs.rmSync(pidFile, { force: true }); } catch { /* already gone */ } };

  /** True only when the recorded process is alive and is the very process we started. */
  async function isOurs(entry: PidRecord): Promise<boolean> {
    const startedAt = await deps.startTimeOf(entry.pid);
    return startedAt !== null && startedAt === entry.startedAt;
  }

  function settleExit(): void {
    child = null;
    forked = null;
    termSent = false;
    record = null;
    removePidFile();
    const waiters = exitWaiters;
    exitWaiters = [];
    for (const resolve of waiters) resolve();
  }

  function onExited(code: number | null, signal: string | null): void {
    log(`engine exited (code ${code ?? 'none'}, signal ${signal ?? 'none'})`);
    const wanted = stopRequested;
    stopRequested = false;
    settleExit();
    if (wanted || state === 'draining') setState('stopped');
    else setState('failed', 'exited');
    if (startAfterDrain) {
      startAfterDrain = false;
      void start();
    }
  }

  /** Watches a recorded engine from an earlier app session (no child handle) until it exits. */
  function pollRecorded(entry: PidRecord): void {
    if (polling) return;
    polling = true;
    const tick = async (): Promise<void> => {
      if (!(await isOurs(entry))) {
        polling = false;
        onExited(null, null);
        return;
      }
      setTimeout(() => { void tick(); }, pollMs);
    };
    setTimeout(() => { void tick(); }, pollMs);
  }

  function readLines(stream: ReadableLike | null, name: string): void {
    if (stream === null) return;
    let buffered = '';
    // True after a flush that ended inside a hex run of 64+: the run's continuation is part of the redacted token.
    let continuesToken = false;
    stream.on('data', (chunk) => {
      let text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (continuesToken) {
        const lead = leadingHexLength(text);
        if (lead < text.length) continuesToken = false;
        text = text.slice(lead);
        if (lead > 0 && buffered === '') buffered = '<token>';
      }
      buffered += text;
      let newline = buffered.indexOf('\n');
      while (newline >= 0) {
        const line = buffered.slice(0, newline).replace(/\r$/u, '');
        buffered = buffered.slice(newline + 1);
        const found = name === 'stdout' ? parsePairingLine(line) : null;
        log(`${name}: ${line}`);
        if (found !== null && state === 'starting') {
          token = found;
          state = 'running';
          failure = undefined;
          log('state running');
          deps.onChange(status());
        }
        newline = buffered.indexOf('\n');
      }
      // A line longer than 64 KB is logged in pieces; it can never be the pairing line. A piece never ends
      // inside a token: a trailing hex run shorter than a token waits for the rest of the line, and a
      // longer one (already redacted) has its continuation dropped from the next chunks.
      if (buffered.length > 64 * 1024) {
        const tail = trailingHexLength(buffered);
        if (tail < TOKEN_HEX_LENGTH) {
          log(`${name}: ${buffered.slice(0, buffered.length - tail)}`);
          buffered = buffered.slice(buffered.length - tail);
        } else {
          log(`${name}: ${buffered}`);
          buffered = '';
          continuesToken = true;
        }
      }
    });
  }

  async function start(): Promise<EngineStatus> {
    if (state === 'starting' || state === 'running') return status();
    if (state === 'draining') { startAfterDrain = true; return status(); }
    const launch = launchOf();
    if (launch === null) { setState('not-configured'); return status(); }
    if (launch.mode === 'repo' && (!fs.existsSync(launch.nodePath) || !fs.existsSync(nodePath.join(launch.engineRepo, 'node_modules', '.bin', 'vite-node')))) {
      setState('failed', 'engine-tools-missing');
      return status();
    }
    if (launch.mode === 'repo') return launchEngine(launch);
    // From here until the fork has a pid there is no child to stop; a stop meanwhile is applied after.
    forkPending = true;
    stopAfterFork = false;
    let started: EngineStatus;
    try {
      started = await launchEngine(launch);
    } finally {
      forkPending = false;
    }
    if (!stopAfterFork) return started;
    stopAfterFork = false;
    return stop();
  }

  async function launchEngine(launch: EngineLaunch): Promise<EngineStatus> {
    // An engine we started in an earlier session may still be settling its ledger.
    const recorded = readPidRecord();
    if (recorded !== null) {
      if (await isOurs(recorded)) {
        record = recorded;
        startAfterDrain = true;
        setState('draining');
        pollRecorded(recorded);
        return status();
      }
      removePidFile();
    }
    if (await deps.isListening(ENGINE_HOST, ENGINE_PORT)) { setState('port-busy'); return status(); }

    if (launch.mode === 'bundled') return startBundled(launch.entry);
    const config: EngineConfig = { engineRepo: launch.engineRepo, nodePath: launch.nodePath, autoStart: launch.autoStart };

    let spawned: ChildLike;
    try {
      spawned = deps.spawn(config.nodePath, [nodePath.join(config.engineRepo, 'scripts', 'engine-launch.mjs'), '--origin', DESKTOP_APP_ORIGIN], {
        cwd: config.engineRepo,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: engineEnv(config, deps.baseEnv ?? process.env),
      });
    } catch {
      setState('failed', 'spawn-failed');
      return status();
    }
    return watchChild(spawned, null);
  }

  /** Forks the bundled engine as a utility process; it ends with the app (no group, no detach). */
  async function startBundled(entry: string): Promise<EngineStatus> {
    if (deps.fork === undefined) { setState('failed', 'spawn-failed'); return status(); }
    // `starting` before the fork resolves, so a second click cannot fork twice.
    setState('starting');
    const env = bundledEngineEnv(deps.baseEnv ?? process.env, deps.userDataPath);
    if (deps.prepareBundled !== undefined) {
      let prepared: { readonly env: Readonly<Record<string, string>> } | null;
      try {
        prepared = await deps.prepareBundled();
      } catch {
        setState('failed', 'settings');
        return status();
      }
      if (prepared === null) { setState('failed', 'no-planner'); return status(); }
      for (const name of BUNDLED_KEY_ENV_NAMES) {
        const value = prepared.env[name];
        if (typeof value === 'string' && value !== '') env[name] = value;
      }
    }
    let spawned: ForkedChildLike;
    try {
      spawned = await deps.fork(entry, ['--origin', DESKTOP_APP_ORIGIN], {
        stdio: 'pipe',
        serviceName: ENGINE_SERVICE_NAME,
        env,
      });
    } catch {
      setState('failed', 'spawn-failed');
      return status();
    }
    return watchChild(spawned, spawned);
  }

  /** Shared by both modes: pid check, pairing-line reader, exit handling and the PID file. */
  async function watchChild(spawned: ChildLike, fork: ForkedChildLike | null): Promise<EngineStatus> {
    const pid = spawned.pid;
    if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 1) {
      setState('failed', 'spawn-failed');
      return status();
    }
    child = spawned;
    forked = fork;
    termSent = false;
    stopRequested = false;
    setState('starting');
    readLines(spawned.stdout, 'stdout');
    readLines(spawned.stderr, 'stderr');
    spawned.on('error', () => { if (child === spawned) { log('engine process error'); } });
    spawned.on('exit', (code, signal) => { if (child === spawned) onExited(code, signal); });

    const startedAt = await deps.startTimeOf(pid);
    if (child !== spawned) return status();
    if (startedAt === null) {
      // It is already gone, or ps could not see it; without a start time it can never be signalled.
      log('no start time for the engine process');
      return status();
    }
    record = fork === null ? { pid, pgid: pid, startedAt } : { pid, pgid: pid, startedAt, mode: 'bundled' };
    try {
      fs.mkdirSync(deps.userDataPath, { recursive: true });
      fs.writeFileSync(pidFile, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    } catch {
      log('could not write the PID file');
    }
    return status();
  }

  async function stop(): Promise<EngineStatus> {
    startAfterDrain = false;
    if (forkPending) { stopAfterFork = true; return status(); }
    const entry = record ?? readPidRecord();
    if (entry === null) {
      // A child whose start time could not be read is never signalled; its exit still settles the state.
      if (child !== null) { log('engine has no recorded start time; no signal sent'); return status(); }
      if (state !== 'not-configured' && state !== 'failed' && state !== 'port-busy') setState('stopped');
      return status();
    }
    if (!(await isOurs(entry))) {
      // The PID was reused, or the process is gone: never signal it.
      log('recorded engine is not ours; no signal sent');
      if (child === null) { record = null; removePidFile(); setState('stopped'); }
      return status();
    }
    if (entry.mode === 'bundled') {
      // One SIGTERM to the engine's own pid, never a second signal: a repeat stop (a click, then quit)
      // only waits for the drain already under way.
      if (termSent) return status();
      termSent = true;
      stopRequested = true;
      try {
        if (forked !== null) forked.kill(); else deps.kill(entry.pid, 'SIGTERM');
        log('sent SIGTERM to the engine');
      } catch {
        log('SIGTERM was not delivered');
      }
      if (state !== 'stopped') setState('draining');
      if (child === null) pollRecorded(entry);
      return status();
    }
    stopRequested = true;
    try {
      deps.kill(-entry.pgid, 'SIGTERM');
    } catch {
      log('SIGTERM was not delivered');
    }
    if (state !== 'stopped') setState('draining');
    if (child === null) pollRecorded(entry);
    return status();
  }

  async function restore(autoStart: boolean): Promise<EngineStatus> {
    const recorded = readPidRecord();
    if (recorded !== null && child === null && record === null) {
      if (await isOurs(recorded)) {
        record = recorded;
        startAfterDrain = autoStart && launchOf() !== null;
        setState('draining');
        pollRecorded(recorded);
        return status();
      }
      removePidFile();
    }
    return autoStart ? start() : status();
  }

  function waitForExit(timeoutMs: number): Promise<boolean> {
    if (child === null && !polling) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      exitWaiters.push(() => { clearTimeout(timer); resolve(true); });
    });
  }

  return {
    status,
    start,
    stop,
    restore,
    pairing: () => (state === 'running' ? token : null),
    waitForExit,
    readConfig: () => readEngineConfig(deps.userDataPath),
    launch: launchOf,
  };
}

export interface BundledSmokeDeps {
  readonly entry: string;
  readonly userDataPath: string;
  readonly fork: ForkLike;
  readonly baseEnv?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
}

/**
 * Forks the bundled engine with `--smoke` (provider-free replay on a private loopback port), waits for
 * its PASS line, then sends one `kill()` and waits for the exit. True only for PASS within the cap.
 */
export async function runBundledEngineSmoke(deps: BundledSmokeDeps): Promise<boolean> {
  let smokeChild: ForkedChildLike;
  try {
    smokeChild = await deps.fork(deps.entry, ['--smoke'], { stdio: 'pipe', serviceName: ENGINE_SERVICE_NAME, env: bundledEngineEnv(deps.baseEnv ?? process.env, deps.userDataPath) });
  } catch {
    return false;
  }
  let exited = false;
  const exit = new Promise<void>((resolve) => { smokeChild.on('exit', () => { exited = true; resolve(); }); });
  const passed = new Promise<boolean>((resolve) => {
    let buffered = '';
    smokeChild.stdout?.on('data', (chunk) => {
      buffered += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (buffered.split(/\r?\n/u).some(line => SMOKE_PASS.test(line))) resolve(true);
      if (buffered.length > 64 * 1024) buffered = buffered.slice(-1024);
    });
    void exit.then(() => resolve(false));
  });
  let timer = undefined as ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), deps.timeoutMs ?? BUNDLED_SMOKE_TIMEOUT_MS); });
  const ok = await Promise.race([passed, timeout]);
  clearTimeout(timer);
  if (!exited) {
    try { smokeChild.kill(); } catch { /* already gone */ }
    // The smoke closes its own listener; it has no ledger to drain, so the wait is short.
    await Promise.race([exit, new Promise(resolve => setTimeout(resolve, 10_000))]);
  }
  return ok && exited;
}
