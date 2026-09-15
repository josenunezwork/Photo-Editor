// @ts-check
import { fork } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveE2EPorts } from './playwright.ports.mjs';

const helperPath = fileURLToPath(import.meta.url);
const root = dirname(helperPath);
// The same band both configs read, so a slot's baseURL always names the process
// started for it. The forked children inherit E2E_PORT_BASE through process.env,
// so the identity check in runServer() resolves the identical array.
const e2ePorts = resolveE2EPorts();
// Closed server kinds keep hosted configuration out of ordinary and Agent slots.
const defaultEnvironment = {
  GIMPSHOP_LOCAL_AI: '0', GIMPSHOP_AGENT_RUNS: '1', GIMPSHOP_MCP: '0',
  VITE_AGENTIC_BUILD: 'false',
};
const serverKinds = {
  agent: {
    label: 'Agent', ports: e2ePorts.agent,
    cacheRoot: resolve(root, 'node_modules/.cache/agent-browser'),
    env: { GIMPSHOP_LOCAL_AI: '1', GIMPSHOP_AGENT_RUNS: '1', GIMPSHOP_MCP: '1' },
  },
  plain: {
    label: 'Default plain', ports: e2ePorts.plain,
    cacheRoot: resolve(root, 'node_modules/.cache/default-browser-plain'),
    env: {
      ...defaultEnvironment, VITE_HOSTED_ACCESS_ENABLED: 'false',
      VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_TURNSTILE_SITE_KEY: '',
      VITE_SUPPORT_EMAIL: '', VITE_PRIVACY_URL: '', VITE_TERMS_URL: '',
    },
  },
  hosted: {
    label: 'Default hosted', ports: e2ePorts.hosted,
    cacheRoot: resolve(root, 'node_modules/.cache/default-browser-hosted'),
    env: {
      ...defaultEnvironment,
      VITE_HOSTED_ACCESS_ENABLED: 'true',
      VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'hosted-browser-test-public-key',
      VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      VITE_SUPPORT_EMAIL: 'support@example.com',
      VITE_PRIVACY_URL: 'https://example.com/privacy',
      VITE_TERMS_URL: 'https://example.com/terms',
    },
  },
};
// Preserve the former webServer startup ceiling. This also bounds a stuck close.
const lifecycleTimeout = 120_000;

/** One Vite/MCP process per resolved Playwright slot, without changing projects.
 * @param {import('@playwright/test').FullConfig} config
 */
export default async function startAgentServers(config) {
  return startBrowserServers(config, ['agent'], 'Agent');
}

/** Paired plain/hosted processes for every default-suite slot.
 * @param {import('@playwright/test').FullConfig} config
 */
export function startDefaultServers(config) {
  // BR2's four-worker trial exceeded 16 GB sampled tree RSS. Do not admit it
  // through a CLI override; the Agent suite keeps its independently reviewed cap.
  if (config.workers > 3) {
    throw new Error('Default browser isolation supports 1–3 workers; four workers exceeded the 16 GB memory ceiling.');
  }
  // Playwright applies CLI outputDir after reloading each worker's config, which
  // would flatten our worker leaves. Keep the Agent entry's existing policy.
  if (config.workers > 1 && process.argv.some(arg => arg === '--output' || arg.startsWith('--output='))) {
    throw new Error('Parallel default browser runs cannot override the per-worker output directory.');
  }
  return startBrowserServers(config, ['plain', 'hosted'], 'Default');
}

/** Shared BR1 lifecycle; only resource identities and child environments vary.
 * @param {import('@playwright/test').FullConfig} config
 * @param {Array<keyof typeof serverKinds>} kinds
 * @param {string} label
 */
async function startBrowserServers(config, kinds, label) {
  const count = config.workers;
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new Error(label === 'Agent'
      ? `Agent browser isolation supports 1–4 workers (ports ${e2ePorts.agent.join('/')}).`
      : `Default browser isolation supports 1–3 workers (plain ${e2ePorts.plain.join('/')}, hosted ${e2ePorts.hosted.join('/')}).`);
  }
  const headedOrDebug = Boolean(process.env.PWDEBUG)
    || config.projects.some(project => project.use.headless === false);
  if (count > 1 && (process.env.CI || headedOrDebug)) {
    throw new Error(`CI and headed ${label} browser runs require one worker.`);
  }
  if (config.fullyParallel || config.projects.some(project => project.retries !== 0)) {
    throw new Error(`${label} browser isolation requires ordered files and zero retries.`);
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
          exitErrors.push(new Error(`${label} server ${child.pid} exceeded its shutdown deadline.`));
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
    if (exitErrors.length) throw new AggregateError(exitErrors, `${label} browser server failed.`);
  }
  try {
    for (const kind of kinds) await mkdir(serverKinds[kind].cacheRoot, { recursive: true });
    const slots = Array.from({ length: count }, (_, index) => kinds.map(kind => ({ kind, index }))).flat();
    for (const { kind, index } of slots) {
      const { ports, cacheRoot, env, label: serverLabel } = serverKinds[kind];
      const port = ports[index];
      const cacheDir = await mkdtemp(resolve(cacheRoot, `${port}-`));
      caches.push(cacheDir);
      const child = fork(helperPath, [`--${kind}-browser-server`, String(port), cacheDir], {
        cwd: root,
        env: {
          BROWSER: 'none', FORCE_COLOR: '1', DEBUG_COLORS: '1', ...process.env,
          ...env,
        },
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      });
      let readyDone = false;
      /** @type {(error: Error) => void} */
      let failReady = () => {};
      /** @type {Promise<void>} */
      const closed = new Promise(resolveClosed => {
        child.once('close', (code, signal) => {
          const error = new Error(`${serverLabel} server ${port} closed (${signal ?? code}).`);
          if (!stopping || code !== 0) exitErrors.push(error);
          // Also clears a pending startup timer during partial-start cleanup.
          failReady(error);
          resolveClosed();
        });
        child.on('error', error => { exitErrors.push(error); failReady(error); });
      });
      /** @type {Promise<void>} */
      const ready = new Promise((resolveReady, rejectReady) => {
        const deadline = setTimeout(() => rejectReady(new Error(`${serverLabel} server ${port} did not start within ${lifecycleTimeout} ms.`)), lifecycleTimeout);
        failReady = error => { clearTimeout(deadline); rejectReady(error); };
        child.on('message', message => {
          if (message && typeof message === 'object' && 'ready' in message && message.ready === true && !readyDone) {
            if (!('pid' in message) || message.pid !== child.pid || !('port' in message) || message.port !== port || !('cacheDir' in message) || message.cacheDir !== cacheDir) {
              failReady(new Error(`${serverLabel} server ${port} reported a different resource identity.`));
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

/** @param {keyof typeof serverKinds} kind */
async function runServer(kind) {
  const { ports, cacheRoot, label: serverLabel } = serverKinds[kind];
  const port = Number(process.argv[3]);
  const cacheDir = process.argv[4];
  if (!Number.isInteger(port) || !ports.includes(port) || !process.send || !cacheDir || dirname(cacheDir) !== cacheRoot || !basename(cacheDir).startsWith(`${port}-`)) {
    throw new Error(`${serverLabel} browser servers must be started by the Playwright setup helper.`);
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
      if (kind !== 'agent' && (
        server.config.env.VITE_HOSTED_ACCESS_ENABLED !== String(kind === 'hosted')
        || server.config.env.VITE_AGENTIC_BUILD !== 'false'
        || server.config.define?.__LOCAL_AI_COMPANION__ !== 'false'
        || server.config.define?.__LOCAL_MCP_INBOX__ !== 'false'
      )) {
        throw new Error(`${serverLabel} server ${port} resolved a different hosted or companion mode.`);
      }
      if (!stopping) {
        await server.listen();
        const response = await fetch(`http://127.0.0.1:${port}`, {
          signal: AbortSignal.any([startupAbort.signal, AbortSignal.timeout(lifecycleTimeout)]),
        });
        await response.arrayBuffer();
        if (!response.ok) throw new Error(`${serverLabel} server ${port} readiness returned HTTP ${response.status}.`);
        if (!stopping) {
          const identity = { pid: process.pid, port, cacheDir };
          console.log(`[${serverLabel} server] ${JSON.stringify(identity)}`);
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

const childKind = Object.keys(serverKinds).find(kind => process.argv[2] === `--${kind}-browser-server`);
if (childKind === 'agent' || childKind === 'plain' || childKind === 'hosted') {
  runServer(childKind).catch(error => {
    console.error(error);
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  });
}
