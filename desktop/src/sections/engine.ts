// The `engine` section: the bridge's door to the engine supervisor. `engine.start` and `engine.stop`
// answer a person's click only (ADR 0255 rule 3); the token crosses only as `engine.pairing` or the
// first load's `#engine=` fragment, and is never logged.

import { execFile, spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect } from 'node:net';

import { DESKTOP_APP_ORIGIN } from '../../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';
import {
  createEngineSupervisor,
  ENGINE_DRAIN_WAIT_MS,
  ENGINE_HOST,
  ENGINE_PORT,
  type ChildLike,
  type EngineSupervisor,
} from '../engineSupervisor';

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

export function createSection(context: SectionContext): DesktopSection {
  const supervisor: EngineSupervisor = createEngineSupervisor({
    userDataPath: context.userDataPath,
    spawn: (command, args, options) => spawn(command, [...args], { ...options, stdio: [...options.stdio] }) as unknown as ChildLike,
    isListening,
    kill: (pid, signal) => { process.kill(pid, signal); },
    startTimeOf,
    onChange: status => context.emit('engine.changed', { state: status.state }),
  });

  const reply = () => ({ state: supervisor.status().state });

  return {
    handlers: {
      'engine.status': () => reply(),
      'engine.start': async () => { await supervisor.start(); return reply(); },
      'engine.stop': async () => { await supervisor.stop(); return reply(); },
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
      await supervisor.waitForExit(ENGINE_DRAIN_WAIT_MS);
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
 * The agentic build's CSP allows only `http://127.0.0.1:48732`, so the stub must stand on the engine's
 * own port to be reachable at all. When that port is taken the CORS checks are skipped and said so.
 */
async function smokeEngine(context: SectionContext, supervisor: EngineSupervisor): Promise<Record<string, boolean>> {
  const checks: Record<string, boolean> = { 'not-configured-in-smoke': supervisor.status().state === 'not-configured' };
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
