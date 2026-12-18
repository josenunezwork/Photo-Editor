/**
 * Starts and stops what the scripted group run owns: the stand-in engine (in this process) and an engine build of the
 * Vite dev server (a child process group), each on a loopback port nothing else answers on.
 *
 * The preferred ports (5173 and 48732, the page's and the engine's usual ones) are taken only when free; otherwise the
 * OS picks. Nothing that already listens is ever stopped or signalled: a busy port is simply not used. The dev server is
 * told the engine's port through `VITE_GENERAL_IMAGE_WORKER_PORT`, which the dev page accepts for any loopback port (the
 * dev server sends no content policy). `stop` ends both and then checks that both ports have gone quiet.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { devServerCommand, freeLoopbackPort } from '../drive/lib/server';
import { startStandinEngine, type StandinEngine } from './backend';
import { identifyStandinPicture } from './identify';
import { loadStandinScenario } from './scenario';
import { flowFiles, type FlowOptions } from './steps';

const HOST = '127.0.0.1';
export const FLOW_REPO_ROOT = join(import.meta.dirname ?? __dirname, '..', '..');
const PAGE_START_TIMEOUT_MS = 180_000;
const STOP_GRACE_MS = 5_000;

export interface PageServer {
  readonly url: string;
  readonly pid: number;
  stop(): Promise<void>;
}

/** Starts the page on exactly `port` with `env` added; resolves once it answers. */
export type StartPageServer = (port: number, env: Readonly<Record<string, string>>, log: (line: string) => void) => Promise<PageServer>;

/** True when something accepts a connection on the loopback port. */
export function portAnswers(port: number): Promise<boolean> {
  return new Promise(resolvePromise => {
    const socket = connect({ host: HOST, port });
    const finish = (answered: boolean) => { socket.destroy(); resolvePromise(answered); };
    socket.setTimeout(1000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function canBind(port: number): Promise<boolean> {
  return new Promise(resolvePromise => {
    const server = createServer();
    server.once('error', () => resolvePromise(false));
    server.listen(port, HOST, () => server.close(() => resolvePromise(true)));
  });
}

/** `preferred` when nothing answers there and it can be bound; else a port the OS says is free, never one in `avoid`. */
export async function pickLoopbackPort(preferred: number, avoid: readonly number[] = []): Promise<number> {
  if (!avoid.includes(preferred) && !await portAnswers(preferred) && await canBind(preferred)) return preferred;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const port = await freeLoopbackPort();
    if (!avoid.includes(port)) return port;
  }
  throw new Error('No free loopback port.');
}

function alive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

/** Signals the child's own process group only (it was spawned detached): never a name-based kill. */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try { process.kill(-child.pid, signal); } catch { /* Already gone. */ }
}

/**
 * Dev servers this process started and has not yet seen exit. A detached group does not get the terminal's Ctrl-C, so
 * if this process ends any other way (a signal before `stop`, a crash) the exit hook ends each group it still owns.
 */
const ownedPages = new Set<ChildProcess>();
process.on('exit', () => { for (const child of ownedPages) signalGroup(child, 'SIGTERM'); });

/** The engine build of the dev server (`npx vite`, so the machine's slot shim applies), on exactly `port`. */
export const startViteDevServer: StartPageServer = async (port, env, log) => {
  const { command, args } = devServerCommand(port);
  const child = spawn(command, args, { cwd: FLOW_REPO_ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROWSER: 'none', ...env } });
  ownedPages.add(child);
  child.once('exit', () => ownedPages.delete(child));
  let output = '';
  const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-4000); };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const url = `http://127.0.0.1:${port.toString()}/`;
  const stop = async () => {
    if (!alive(child)) return;
    const exited = new Promise<void>(resolvePromise => child.once('exit', () => resolvePromise()));
    signalGroup(child, 'SIGTERM');
    const timer = setTimeout(() => signalGroup(child, 'SIGKILL'), STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
  };
  const deadline = Date.now() + PAGE_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!alive(child)) throw new Error(`The dev server exited early:\n${output.trim()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        log(`dev server (engine build) ready at ${url} (pid ${String(child.pid)})`);
        return { url, pid: child.pid!, stop };
      }
    } catch {
      // Not listening yet.
    }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 300));
  }
  await stop();
  throw new Error(`The dev server did not answer within ${PAGE_START_TIMEOUT_MS.toString()} ms:\n${output.trim()}`);
};

export interface StandinFlow {
  readonly engine: StandinEngine;
  readonly page: PageServer;
  /** The page origin with a trailing slash, e.g. `http://127.0.0.1:5173/`. */
  readonly pageUrl: string;
  readonly pagePort: number;
  readonly enginePort: number;
  readonly files: ReturnType<typeof flowFiles>;
  /** Stops the page and the engine (each once), then reports whether both ports are quiet. */
  stop(): Promise<Readonly<{ pagePortFree: boolean; enginePortFree: boolean }>>;
}

export async function startStandinFlow(
  options: Pick<FlowOptions, 'scenario' | 'pagePort' | 'enginePort' | 'out'>,
  startPage: StartPageServer = startViteDevServer,
  log: (line: string) => void = () => undefined,
): Promise<StandinFlow> {
  const scenario = loadStandinScenario(options.scenario);
  const files = flowFiles(options.out);
  mkdirSync(options.out, { recursive: true });
  const pagePort = await pickLoopbackPort(options.pagePort);
  const enginePort = await pickLoopbackPort(options.enginePort, [pagePort]);
  const origin = `http://127.0.0.1:${pagePort.toString()}`;
  const engine = await startStandinEngine({ scenario, origin, port: enginePort, journalPath: files.journal, identify: identifyStandinPicture });
  log(`stand-in engine (scenario ${scenario.name}) on ${HOST}:${enginePort.toString()} for ${origin}`);
  let page: PageServer;
  try {
    writeFileSync(files.link, `${engine.link}\n`, { encoding: 'utf8', mode: 0o600 });
    chmodSync(files.link, 0o600);
    page = await startPage(pagePort, { VITE_AGENTIC_BUILD: 'true', VITE_GENERAL_IMAGE_WORKER_PORT: String(enginePort) }, log);
  } catch (error) {
    await engine.close().catch(() => undefined);
    throw error;
  }
  try {
    writeFileSync(files.session, `${JSON.stringify({
      scenario: scenario.name, pageUrl: page.url, pagePort, enginePort, pagePid: page.pid, runPid: process.pid,
      journal: files.journal, pageRecord: files.page, startedAt: new Date().toISOString(),
    }, null, 2)}\n`, 'utf8');
  } catch (error) {
    // Nothing started here may outlive a failed start.
    await page.stop().catch(() => undefined);
    await engine.close().catch(() => undefined);
    throw error;
  }
  let stopped: Promise<Readonly<{ pagePortFree: boolean; enginePortFree: boolean }>> | null = null;
  const stop = () => stopped ??= (async () => {
    await page.stop().catch(() => undefined);
    await engine.close().catch(() => undefined);
    return { pagePortFree: !await portAnswers(pagePort), enginePortFree: !await portAnswers(enginePort) };
  })();
  return { engine, page, pageUrl: page.url, pagePort, enginePort, files, stop };
}
