// The `engine` section: the bridge's door to the engine supervisor. `engine.start` and `engine.stop`
// answer a person's click only (ADR 0255 rule 3); the token crosses only as `engine.pairing` or the
// first load's `#engine=` fragment, and is never logged. A packaged app carries the engine in
// `Contents/Resources/engine/` and starts it as an Electron utility process; `desktop.json` (repo mode)
// is a developer override.
//
// `engine.setup`, `engine.configure` and `engine.startSandbox` (engineSetup.ts): what the bundled engine will
// use, the person's choices for thinking and pictures with the key switches behind them (default off; a change
// applies at the next start, and the shell never restarts the engine by itself: the page does, from the same click),
// and a one-click start of an installed colima profile or Docker Desktop. A sandbox started while the engine
// runs is used after the next engine start. At quit, after the engine has
// drained, colima is stopped only if this app started it.

import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { homedir } from 'node:os';

import { safeStorage, utilityProcess } from 'electron';

import { DESKTOP_APP_ORIGIN, type DesktopKeyProvider, type DesktopPicturesInUse } from '../../../src/lib/platform/host/desktopBridgeContract';
import { createCliAccounts, nodeCliAccountsDeps } from '../cliAccounts';
import {
  configureEngine,
  createSandboxControl,
  engineSetup,
  nodeSetupFs,
  prepareBundledStart,
  type EngineSetupDeps,
} from '../engineSetup';
import { askEnginePictures, type EngineChannel } from '../enginePictures';
import { writeFileAtomic } from '../folderGrants';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';
import {
  createEngineSupervisor,
  ENGINE_DRAIN_WAIT_MS,
  ENGINE_HOST,
  ENGINE_PORT,
  runBundledEngineSmoke,
  type ChildLike,
  type EngineSupervisor,
  type ForkedChildLike,
  type ForkLike,
} from '../engineSupervisor';
import { createKeyStore } from './keys';

/** How long the section's `start` waits for the pairing line before the window loads without it. */
const FIRST_LOAD_WAIT_MS = 18_000;

function isListening(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function startTimeOf(pid: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { timeout: 5000 }, (error, stdout) => {
      const text = String(stdout).trim();
      resolve(error === null && text !== '' ? text : null);
    });
  });
}

/**
 * `utilityProcess.fork` as the supervisor's `fork`: resolves once the child has a pid (its `spawn`
 * event), rejects if it exits first. Exit carries only a code; an exit before the supervisor listens
 * is replayed to it.
 */
const forkUtility: ForkLike = (entry, args, options) => new Promise<ForkedChildLike>((resolve, reject) => {
  const child = utilityProcess.fork(entry, [...args], { stdio: 'pipe', serviceName: options.serviceName, env: { ...options.env } });
  const events = new EventEmitter();
  let exitCode = undefined as number | undefined;
  let spawned = false;
  const adapter: ForkedChildLike = {
    get pid() { return child.pid; },
    stdout: child.stdout,
    stderr: child.stderr,
    on(event: 'exit' | 'error', listener: (...values: never[]) => void) {
      events.on(event, listener as (...values: unknown[]) => void);
      if (event === 'exit' && exitCode !== undefined) {
        const code = exitCode;
        queueMicrotask(() => (listener as (code: number | null, signal: string | null) => void)(code, null));
      }
      return adapter;
    },
    kill: () => child.kill(),
    channel: child,
  } as ForkedChildLike;
  child.once('spawn', () => { spawned = true; resolve(adapter); });
  child.on('exit', (code) => {
    exitCode = code;
    if (!spawned) reject(new Error('the engine exited before it started'));
    else events.emit('exit', code, null);
  });
  child.on('error', () => { events.emit('error', new Error('engine utility process error')); });
});

/** execFile, no shell: resolves stdout, rejects on a non-zero exit, a signal or the timeout. */
function execTool(file: string, args: readonly string[], options: { readonly timeoutMs: number; readonly env: Readonly<Record<string, string>> }): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], { timeout: options.timeoutMs, killSignal: 'SIGKILL', shell: false, env: { ...options.env }, cwd: '/', encoding: 'utf8', maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) reject(new Error('command failed'));
      else resolve(String(stdout));
    });
  });
}

function nodeSetupDeps(context: SectionContext): EngineSetupDeps {
  // Sign-in state for the automatic planner pick; only `list` is used (no Terminal sign-in from here).
  const accounts = createCliAccounts(nodeCliAccountsDeps(context.userDataPath));
  return {
    ...nodeSetupFs(),
    home: homedir(),
    userDataPath: context.userDataPath,
    resourcesPath: process.resourcesPath,
    writeAtomic: writeFileAtomic,
    exec: execTool,
    keys: createKeyStore(context.userDataPath, safeStorage),
    cliSignIns: () => accounts.list(),
  };
}

export function createSection(context: SectionContext, injected?: { readonly setup?: EngineSetupDeps; readonly isListening?: typeof isListening }): DesktopSection {
  const setupDeps = injected?.setup ?? nodeSetupDeps(context);
  const sandbox = createSandboxControl(setupDeps);
  // Providers only, never a key: what the last start handed the engine.
  let startedWith = [] as readonly DesktopKeyProvider[];
  // The bundled engine this app started last; a developer's own engine has no such channel.
  let channel = null as EngineChannel | null;
  // The running engine's last answer about pictures, for while it finishes its last work and answers no more.
  let lastPictures = null as DesktopPicturesInUse | null;
  const supervisor: EngineSupervisor = createEngineSupervisor({
    userDataPath: context.userDataPath,
    resourcesPath: setupDeps.resourcesPath,
    fork: async (entry, args, options) => { const child = await forkUtility(entry, args, options); channel = child.channel ?? null; return child; },
    prepareBundled: async () => {
      const prepared = await prepareBundledStart(setupDeps);
      startedWith = prepared?.keys ?? [];
      return prepared === null ? null : { env: prepared.env };
    },
    spawn: (command, args, options) => spawn(command, [...args], { ...options, stdio: [...options.stdio] }) as unknown as ChildLike,
    isListening: injected?.isListening ?? isListening,
    kill: (pid, signal) => { process.kill(pid, signal); },
    startTimeOf,
    onChange: status => {
      if (status.state === 'starting') lastPictures = null;
      context.emit('engine.changed', { state: status.state });
    },
  });

  const reply = () => ({ state: supervisor.status().state });
  const isUp = () => ['running', 'starting', 'draining'].includes(supervisor.status().state);
  /** Only ever the engine's own answer; before its first one, that it is being checked. */
  const picturesNow = async (): Promise<DesktopPicturesInUse | null> => {
    const token = supervisor.pairing();
    if (token !== null) {
      const answer = await askEnginePictures(supervisor.launch()?.mode === 'bundled' ? channel : null);
      if (supervisor.pairing() === token) { lastPictures = answer; return answer; }
    }
    return isUp() ? lastPictures ?? 'checking' : null;
  };
  const setupReply = async () => {
    const { reply: setup } = await engineSetup(setupDeps);
    const picturesInUse = await picturesNow();
    return { ...setup, keysInUse: isUp() ? startedWith : [], picturesInUse };
  };

  return {
    handlers: {
      'engine.status': () => reply(),
      'engine.start': async () => { await supervisor.start(); return reply(); },
      'engine.stop': async () => { await supervisor.stop(); return reply(); },
      'engine.setup': () => setupReply(),
      'engine.configure': async (request) => {
        if (await configureEngine(setupDeps, request) !== 'saved') throw new DesktopSectionError('bad-request');
        return setupReply();
      },
      'engine.startSandbox': async () => {
        await sandbox.start();
        return setupReply();
      },
      'engine.pairing': () => {
        const token = supervisor.pairing();
        if (token === null) throw new DesktopSectionError('unavailable');
        return { token };
      },
    },
    async start() {
      if (context.isSmoke) return;
      const config = supervisor.readConfig();
      await supervisor.restore(config?.autoStart === true);
      const deadline = Date.now() + FIRST_LOAD_WAIT_MS;
      while (supervisor.status().state === 'starting' && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    },
    initialHash() {
      const token = supervisor.pairing();
      return token === null ? undefined : `#engine=${token}`;
    },
    async stop() {
      // SIGTERM only, then hold the app open while the engine settles its ledger: closing its stdout
      // pipe early could end a draining engine that is still writing.
      await supervisor.stop();
      const drained = await supervisor.waitForExit(ENGINE_DRAIN_WAIT_MS);
      // colima goes only after the engine has drained, and only if this app started it.
      if (drained) await sandbox.stopIfStarted();
    },
    smoke: () => smokeEngine(context, supervisor),
  };
}

// --- Smoke -----------------------------------------------------------------------------------

interface ScriptableWindow { readonly webContents: { executeJavaScript(code: string, gesture?: boolean): Promise<unknown> } }

function isScriptable(value: unknown): value is ScriptableWindow {
  const contents = (value as { webContents?: { executeJavaScript?: unknown } } | null)?.webContents;
  return typeof contents?.executeJavaScript === 'function';
}

/** Mirrors the engine's `send()` and OPTIONS headers (scripts/generalImageWorker/service.ts) for the exact desktop origin. */
function stubReply(request: IncomingMessage, response: ServerResponse, seen: { origin: string | null; preflight: boolean; pna: boolean }): void {
  const origin = typeof request.headers.origin === 'string' ? request.headers.origin : null;
  if (request.method === 'OPTIONS') {
    seen.preflight = true;
    if (request.headers['access-control-request-private-network'] !== undefined) seen.pna = true;
    if (origin === DESKTOP_APP_ORIGIN) {
      response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type, accept', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' });
    } else {
      response.writeHead(403);
    }
    response.end();
    return;
  }
  seen.origin = origin;
  response.writeHead(origin === DESKTOP_APP_ORIGIN ? 200 : 403, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    ...(origin === DESKTOP_APP_ORIGIN ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
  });
  response.end(JSON.stringify({ smoke: 'engine-cors' }));
}

/**
 * Nothing is started in smoke: `not-configured` without a bundle, `stopped` in a packaged build. A
 * packaged build also runs the bundled engine's own `--smoke` (`bundled-engine-smoke`; the package
 * script requires it). The agentic build's CSP allows only `http://127.0.0.1:48732`, so the CORS stub
 * must stand on the engine's own port to be reachable at all. When that port is taken the CORS checks
 * are skipped and said so.
 */
async function smokeEngine(context: SectionContext, supervisor: EngineSupervisor): Promise<Record<string, boolean>> {
  const state = supervisor.status().state;
  const checks: Record<string, boolean> = { 'nothing-started-in-smoke': state === 'not-configured' || state === 'stopped' };
  const launch = supervisor.launch();
  if (launch?.mode === 'bundled') {
    checks['bundled-engine-smoke'] = await runBundledEngineSmoke({ entry: launch.entry, userDataPath: context.userDataPath, fork: forkUtility });
  }
  const window = context.getWindow();
  if (!isScriptable(window)) return { ...checks, 'renderer-scriptable': false };
  if (await isListening(ENGINE_HOST, ENGINE_PORT)) {
    process.stderr.write('desktop: engine smoke: 127.0.0.1:48732 is in use; CORS checks skipped\n');
    return checks;
  }
  const seen = { origin: null as string | null, preflight: false, pna: false };
  const server = createServer((request, response) => stubReply(request, response, seen));
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(ENGINE_PORT, ENGINE_HOST, () => resolve()); });
  try {
    const result = await window.webContents.executeJavaScript(`(async () => {
      try {
        const response = await fetch('http://${ENGINE_HOST}:${ENGINE_PORT}/v1/discover', { headers: { authorization: 'Bearer smoke' }, cache: 'no-store' });
        const body = await response.json();
        return response.ok && body.smoke === 'engine-cors';
      } catch { return false; }
    })()`, true);
    checks['cors-origin-seen'] = seen.origin === DESKTOP_APP_ORIGIN;
    checks['cors-reply-readable'] = result === true;
    process.stderr.write(`desktop: engine smoke: preflight=${seen.preflight} private-network-preflight=${seen.pna}\n`);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  return checks;
}
