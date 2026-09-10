// @ts-check
import { fork } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const helperPath = fileURLToPath(import.meta.url);
const root = dirname(helperPath);
const cacheRoot = resolve(root, 'node_modules/.cache/agent-browser');
// Preserve the former webServer startup ceiling. This also bounds a stuck close.
const lifecycleTimeout = 120_000;

/** One Vite/MCP process per resolved Playwright slot, without changing projects.
 * @param {import('@playwright/test').FullConfig} config
 */
export default async function startAgentServers(config) {
  const count = config.workers;
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new Error('Agent browser isolation supports 1–4 workers (ports 4193–4196).');
  }
  const headedOrDebug = Boolean(process.env.PWDEBUG)
    || config.projects.some(project => project.use.headless === false);
  if (count > 1 && (process.env.CI || headedOrDebug)) {
    throw new Error('CI and headed Agent browser runs require one worker.');
  }
  if (config.fullyParallel || config.projects.some(project => project.retries !== 0)) {
    throw new Error('Agent browser isolation requires ordered files and zero retries.');
  }
  /** @type {Array<{ child: import('node:child_process').ChildProcess, closed: Promise<void>, ready: Promise<void> }>} */
  const servers = [];
  /** @type {string[]} */
  const caches = [];
  /** @type {Error[]} */
  const exitErrors = [];
  let stopping = false;
  async function stop() {
    stopping = true;
    try {
      await Promise.all(servers.map(async ({ child, closed }) => {
        // IPC works on Windows too; signals are only the bounded last resort.
        const deadline = setTimeout(() => {
          exitErrors.push(new Error(`Agent server ${child.pid} exceeded its shutdown deadline.`));
          child.kill('SIGKILL');
        }, lifecycleTimeout);
        try {
          if (child.connected) child.send('stop', error => { if (error) child.kill(); });
          await closed;
        } finally {
          clearTimeout(deadline);
        }
      }));
    } finally {
      // The parent knows every allocated path, including failed/force-killed
      // children. Never remove a cache before its owning process has closed.
      await Promise.all(caches.map(cache => rm(cache, { recursive: true, force: true })));
    }
    if (exitErrors.length) throw new AggregateError(exitErrors, 'Agent browser server failed.');
  }
  try {
    await mkdir(cacheRoot, { recursive: true });
    for (let index = 0; index < count; index++) {
      const port = 4193 + index;
      const cacheDir = await mkdtemp(resolve(cacheRoot, `${port}-`));
      caches.push(cacheDir);
      const child = fork(helperPath, ['--agent-browser-server', String(port), cacheDir], {
        cwd: root,
        env: {
          BROWSER: 'none', FORCE_COLOR: '1', DEBUG_COLORS: '1', ...process.env,
          GIMPSHOP_LOCAL_AI: '1', GIMPSHOP_AGENT_RUNS: '1', GIMPSHOP_MCP: '1',
        },
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      });
      let readyDone = false;
      /** @type {(error: Error) => void} */
      let failReady = () => {};
      /** @type {Promise<void>} */
      const closed = new Promise(resolveClosed => {
        child.once('close', (code, signal) => {
          const error = new Error(`Agent server ${port} closed (${signal ?? code}).`);
          if (!stopping || code !== 0) exitErrors.push(error);
          // Also clears a pending startup timer during partial-start cleanup.
          failReady(error);
          resolveClosed();
        });
        child.on('error', error => { exitErrors.push(error); failReady(error); });
      });
      /** @type {Promise<void>} */
      const ready = new Promise((resolveReady, rejectReady) => {
        const deadline = setTimeout(() => rejectReady(new Error(`Agent server ${port} did not start within ${lifecycleTimeout} ms.`)), lifecycleTimeout);
        failReady = error => { clearTimeout(deadline); rejectReady(error); };
        child.on('message', message => {
          if (message && typeof message === 'object' && 'ready' in message && message.ready === true && !readyDone) {
            if (!('pid' in message) || message.pid !== child.pid || !('port' in message) || message.port !== port || !('cacheDir' in message) || message.cacheDir !== cacheDir) {
              failReady(new Error(`Agent server ${port} reported a different resource identity.`));
              return;
            }
            readyDone = true;
            clearTimeout(deadline);
            resolveReady();
          }
        });
      });
      // Attach rejection handling immediately, even while later caches allocate.
      void ready.catch(() => {});
      servers.push({ child, closed, ready });
    }
    await Promise.all(servers.map(server => server.ready));
    return stop;
  } catch (error) {
    await stop().catch(cleanupError => console.error(cleanupError));
    throw error;
  }
}

async function runServer() {
  const port = Number(process.argv[3]);
  const cacheDir = process.argv[4];
  if (!Number.isInteger(port) || port < 4193 || port > 4196 || !process.send || !cacheDir || dirname(cacheDir) !== cacheRoot || !basename(cacheDir).startsWith(`${port}-`)) {
    throw new Error('Agent browser servers must be started by the Playwright setup helper.');
  }
  let stopping = false;
  let resolveStop = () => {};
  const startupAbort = new AbortController();
  /** @type {Promise<void>} */
  const stopped = new Promise(resolveStopped => { resolveStop = resolveStopped; });
  const requestStop = () => { stopping = true; startupAbort.abort(); resolveStop(); };
  process.on('message', message => { if (message === 'stop') requestStop(); });
  process.once('disconnect', requestStop);
  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);
  /** @type {import('vite').ViteDevServer | undefined} */
  let server;
  try {
    const { createServer } = await import('vite');
    if (!stopping) {
      server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), cacheDir, server: { host: '127.0.0.1', port, strictPort: true } });
      if (!stopping) {
        await server.listen();
        const response = await fetch(`http://127.0.0.1:${port}`, {
          signal: AbortSignal.any([startupAbort.signal, AbortSignal.timeout(lifecycleTimeout)]),
        });
        await response.arrayBuffer();
        if (!response.ok) throw new Error(`Agent server ${port} readiness returned HTTP ${response.status}.`);
        if (!stopping) {
          const identity = { pid: process.pid, port, cacheDir };
          console.log(`[Agent server] ${JSON.stringify(identity)}`);
          process.send({ ready: true, ...identity });
          await stopped;
        }
      }
    }
  } catch (error) {
    if (!stopping) throw error;
  } finally {
    try {
      await server?.close();
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
      if (process.connected) process.disconnect();
    }
  }
}

if (process.argv[2] === '--agent-browser-server') {
  runServer().catch(error => {
    console.error(error);
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  });
}
