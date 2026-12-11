// Starts, watches and stops the local image engine for the desktop app. It never runs a shell, never
// reads a key, and never signals a process it cannot prove it started.
//
// - Settings: `<userData>/desktop.json` `{ engineRepo, nodePath, autoStart }`. Missing or invalid is
//   `not-configured`. A GUI app has no shell PATH, so `nodePath` is required and absolute.
// - Start: `nodePath <engineRepo>/scripts/engine-launch.mjs --origin gimpshop://app`, its own process
//   group, piped stdio, PATH = repo tools, then node's folder, then a short system PATH.
// - The engine prints its pairing line once; the token is kept in memory only. Every 64-hex run in
//   the engine's output is replaced by `<token>` before it reaches `<userData>/logs/engine.log`.
// - `<userData>/engine.pid` holds `{ pid, pgid, startedAt }` (`startedAt` = `ps -o lstart=`). Before
//   any signal the start time is checked again; a mismatch means the PID was reused and nothing is sent.
// - Stop is SIGTERM to the group and nothing more: the engine settles its spending ledger for up to
//   120 s (README "Spending Ledger Limits"), so SIGKILL is never sent. The state is `draining` until the
//   process exits; a live recorded PID found at launch is also `draining`, then a start.

import * as fs from 'node:fs';
import * as nodePath from 'node:path';

import { DESKTOP_APP_ORIGIN, type DesktopEngineState } from '../../src/lib/platform/host/desktopBridgeContract';

export const ENGINE_HOST = '127.0.0.1';
export const ENGINE_PORT = 48732;
/** The engine's ledger drain (`WORKER_SHUTDOWN_SETTLEMENT_DRAIN_MS`) plus a margin for its own exit. */
export const ENGINE_DRAIN_WAIT_MS = 135_000;
export const ENGINE_LOG_MAX_BYTES = 1024 * 1024;
const SYSTEM_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const PAIRING_LINE = /^Open the editor connected to it: gimpshop:\/\/app\/#engine=([0-9a-f]{64})$/u;
const HEX_RUN = /[0-9a-fA-F]{64,}/gu;
const TOKEN_HEX_LENGTH = 64;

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
export type EngineFailure = 'engine-tools-missing' | 'spawn-failed' | 'exited' | 'pid-file';

export interface EngineConfig { readonly engineRepo: string; readonly nodePath: string; readonly autoStart: boolean }
export interface EngineStatus { readonly state: DesktopEngineState; readonly failure?: EngineFailure }
interface PidRecord { readonly pid: number; readonly pgid: number; readonly startedAt: string }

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

export interface SupervisorDeps {
  readonly userDataPath: string;
  readonly spawn: (command: string, args: readonly string[], options: SpawnOptionsLike) => ChildLike;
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

  let state: DesktopEngineState = readEngineConfig(deps.userDataPath) === null ? 'not-configured' : 'stopped';
  let failure = undefined as EngineFailure | undefined;
  let token = null as string | null;
  let child = null as ChildLike | null;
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
      const { pid, pgid, startedAt } = raw;
      if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(pgid) || (pid as number) <= 1 || (pgid as number) <= 1 || typeof startedAt !== 'string' || startedAt === '') return null;
      return { pid: pid as number, pgid: pgid as number, startedAt };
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
    const config = readEngineConfig(deps.userDataPath);
    if (config === null) { setState('not-configured'); return status(); }
    if (!fs.existsSync(config.nodePath) || !fs.existsSync(nodePath.join(config.engineRepo, 'node_modules', '.bin', 'vite-node'))) {
      setState('failed', 'engine-tools-missing');
      return status();
    }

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
    const pid = spawned.pid;
    if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 1) {
      setState('failed', 'spawn-failed');
      return status();
    }
    child = spawned;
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
    record = { pid, pgid: pid, startedAt };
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
        startAfterDrain = autoStart && readEngineConfig(deps.userDataPath) !== null;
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
  };
}
