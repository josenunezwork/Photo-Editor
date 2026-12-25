// `--serve dev`: a Vite dev server on a free loopback port for one run. It is started in its own process
// group so stopping it signals that group only (never a name-based kill), on success, failure or Ctrl-C.
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

const START_TIMEOUT_MS = 120_000;
const STOP_GRACE_MS = 5_000;

/** A port the OS says is free on 127.0.0.1 right now. The server still passes --strictPort. */
export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('No free port.'))));
    });
  });
}

/** The command line for the dev server. `npx vite` so a machine's own vite shim (if any) applies. */
export function devServerCommand(port: number): { command: string; args: string[] } {
  return { command: 'npx', args: ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--clearScreen', 'false'] };
}

export interface DevServer {
  readonly url: string;
  readonly pid: number;
  stop(): Promise<void>;
}

function alive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

/** Signals the child's whole process group (it was spawned detached, so the group is its own). */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

export async function startDevServer(repoRoot: string, log: (line: string) => void = () => undefined, env: Readonly<Record<string, string>> = {}, fixedPort?: number): Promise<DevServer> {
  const port = fixedPort ?? await freeLoopbackPort();
  const { command, args } = devServerCommand(port);
  const child = spawn(command, args, { cwd: repoRoot, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROWSER: 'none', ...env } });
  let output = '';
  const keep = (chunk: Buffer): void => {
    output = (output + chunk.toString()).slice(-4000);
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const url = `http://127.0.0.1:${port.toString()}/`;
  const stop = async (): Promise<void> => {
    if (!alive(child)) return;
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    signalGroup(child, 'SIGTERM');
    const timer = setTimeout(() => signalGroup(child, 'SIGKILL'), STOP_GRACE_MS);
    await exited;
    clearTimeout(timer);
  };
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!alive(child)) throw new Error(`The dev server exited early:\n${output.trim()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        log(`dev server ready at ${url} (pid ${String(child.pid)})`);
        return { url, pid: child.pid!, stop };
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  await stop();
  throw new Error(`The dev server did not answer within ${START_TIMEOUT_MS.toString()} ms:\n${output.trim()}`);
}
