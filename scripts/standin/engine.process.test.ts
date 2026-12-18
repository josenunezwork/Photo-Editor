import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { REPLAY_ENGINE_ID } from '../generalImageWorker/replayService';
import { STANDIN_IMAGE_SERVICE_NAME, StandinPortBusyError, startStandinEngine, type StandinEngine } from './backend';
import { readStandinJournal, standinReportedMicros, standinSentPhotos, taskIdsOf } from './journal';
import { loadStandinScenario, parseStandinScenario, type StandinScenario } from './scenario';

const ORIGIN = 'http://127.0.0.1:5199';
/** The page's engine origin is a build constant; the client is pointed at it and the fetch stub forwards to the stand-in. */
const PAGE_ENGINE_ORIGIN = 'http://127.0.0.1:48732';
const ROOT = join(import.meta.dirname ?? __dirname, '..', '..');
const VITE_NODE = join(ROOT, 'node_modules', 'vite-node', 'vite-node.mjs');

const engines: StandinEngine[] = [];
const servers: Server[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(engines.splice(0).map(engine => engine.close()));
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => server.close(resolve))));
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (address && typeof address !== 'string' ? resolve(address.port) : reject(new Error('No port'))));
    });
  });
}

async function start(scenario: StandinScenario = loadStandinScenario('default')): Promise<StandinEngine> {
  for (let attempt = 0; ; attempt += 1) {
    const port = await freePort();
    if (port === 48732 || port === 5173) continue;
    try {
      const engine = await startStandinEngine({ scenario, origin: ORIGIN, port, journalPath: null });
      engines.push(engine);
      return engine;
    } catch (error) {
      if (!(error instanceof StandinPortBusyError) || attempt > 8) throw error;
    }
  }
}

/** A raw loopback request with full control of Host, Origin and Authorization. */
function call(port: number, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest({ host: '127.0.0.1', port, path, method: text === undefined ? 'GET' : 'POST',
      headers: { host: `127.0.0.1:${String(port)}`, ...(text === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }, response => {
      let data = '';
      response.setEncoding('utf8').on('data', (chunk: string) => { data += chunk; }).on('end', () => {
        resolve({ status: response.statusCode ?? 0, body: data ? JSON.parse(data) as Record<string, unknown> : {} });
      });
    });
    req.on('error', reject);
    req.end(text);
  });
}

/** The page's own client, its requests forwarded to the stand-in's port with the page's Origin, as a browser would send. */
function pageClient(engine: StandinEngine) {
  const transport = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const target = new URL(url);
    if (target.origin !== PAGE_ENGINE_ORIGIN) throw new Error('Unexpected destination');
    return transport(`http://127.0.0.1:${String(engine.port)}${target.pathname}${target.search}`, { ...init, headers: { ...init?.headers, Origin: ORIGIN } });
  });
  // The link the stand-in prints is `<page origin>/#engine=<token>`; the page turns it into this pairing address.
  const token = new URL(engine.link).hash.replace('#engine=', '');
  return createGeneralImageWorkerClient(`${PAGE_ENGINE_ORIGIN}#${token}`);
}

const photo = (() => {
  const width = 96;
  const height = 96;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inside = x >= 24 && x < 72 && y >= 20 && y < 80;
      rgba.set(inside ? [60, 110, 170, 255] : [240, 240, 240, 255], (y * width + x) * 4);
    }
  }
  return { width, height, rgba };
})();

describe('the page client against the stand-in engine', () => {
  it('pairs by the token, plans and reviews to a keepable draft, and the ledger equals the journal', async () => {
    await runFlow(await start(), false);
  });

  it('delivers a draft that needs a look, keepable on arrival, with the same money on both sides', async () => {
    await runFlow(await start(parseStandinScenario({ name: 'look', about: 'The first send needs a look.', turnCostMicros: 11_000, imageCostMicros: 37_000, sends: ['needs-look'], otherwise: 'fine' })), true);
  });

  async function runFlow(engine: StandinEngine, needsLook: boolean) {
    const client = pageClient(engine);
    const status = await client.status(new AbortController().signal);
    expect(status.workerId).toBe(REPLAY_ENGINE_ID);
    // The page reads the image service as the stand-in ("Goes to: …, stand-in"); the planner keeps a real provider id,
    // the only kind the page's routing parser accepts.
    expect(status.imageService).toMatchObject({ provider: STANDIN_IMAGE_SERVICE_NAME, model: STANDIN_IMAGE_SERVICE_NAME });
    expect(status.modelRouting.plannerProvider).toBe('openai');
    const host = createLargeDocumentHost(photo.width, photo.height, photo.rgba);
    const capture = (await host.port.capture(new AbortController().signal))!;
    const controller = createGeneralImageTaskController(client, host.port);
    const assignmentId = `standin-asg-${needsLook ? 'look' : 'fine'}`;
    const before = useEditorStore.getState().history.undoStack.length;
    try {
      await controller.start({
        goal: 'Make the photo a little warmer.', assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
        sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
        assignmentId, assignmentAllowanceMicros: 0, assignmentModelAllowanceMicros: 400_000, assignmentTotalAllowanceMicros: 400_000,
      });
      const snap = controller.getSnapshot();
      // A fine send's review passes, so its draft waits ready to keep; a needs-look one may arrive as partial.
      expect(needsLook ? ['ready', 'complete', 'partial'] : ['ready'], snap.summary || snap.error || '').toContain(snap.phase);
      const entries = engine.journal.entries();
      expect(standinSentPhotos(entries)).toHaveLength(1);
      expect(entries.some(entry => entry.mode === 'review')).toBe(true);
      if (needsLook) expect(snap.layerProgramVerdict?.doubts.length ?? 0).toBeGreaterThan(0);
      expect((await controller.keep('human')).status).toBe('published');
      expect(useEditorStore.getState().history.undoStack.length).toBe(before + 1);
      const ledger = (await client.spendLedger!(assignmentId, new AbortController().signal)).assignment!;
      expect(ledger.settledMicros).toBeGreaterThan(0);
      expect(ledger.heldMicros + ledger.unconfirmedMicros).toBe(0);
      expect(standinReportedMicros(entries, taskIdsOf(ledger))).toBe(ledger.settledMicros);
      expect(engine.service.spendLedgerSnapshot!(assignmentId).settledMicros).toBe(ledger.settledMicros);
    } finally {
      controller.dispose?.();
    }
  }
});

describe('the real pairing, origin and token checks still refuse', () => {
  it('refuses a wrong origin, a wrong host, and a missing or wrong token, and the backend is never reached', async () => {
    const engine = await start();
    const token = engine.service.token;
    const auth = { authorization: `Bearer ${token}` };
    expect(await call(engine.port, '/v1/status', { origin: ORIGIN, ...auth })).toMatchObject({ status: 200, body: { workerId: REPLAY_ENGINE_ID } });

    expect(await call(engine.port, '/v1/discover', { origin: 'http://127.0.0.1:5200' })).toMatchObject({ status: 403, body: { code: 'origin-refused' } });
    expect((await call(engine.port, '/v1/status', { origin: 'http://127.0.0.1:5200', ...auth })).status).toBe(403);
    expect((await call(engine.port, '/v1/status', { origin: 'https://example.invalid', ...auth })).status).toBe(403);
    expect((await call(engine.port, '/v1/status', { origin: ORIGIN, ...auth, host: `localhost:${String(engine.port)}` })).status).toBe(403);
    expect(await call(engine.port, '/v1/status', { origin: ORIGIN })).toMatchObject({ status: 403, body: { code: 'forbidden' } });
    expect((await call(engine.port, '/v1/status', { origin: ORIGIN, authorization: `Bearer ${'0'.repeat(64)}` })).status).toBe(403);
    expect((await call(engine.port, '/v1/turn', { origin: ORIGIN }, { taskId: 'unpaired' })).status).toBe(403);
    expect((await call(engine.port, '/v1/spend/ledger', { origin: ORIGIN })).status).toBe(403);
    expect(engine.journal.entries()).toEqual([]);
  });

  it('demands proof before pairing and pairs only with the service token', async () => {
    const engine = await start();
    const discovered = await call(engine.port, '/v1/discover', { origin: ORIGIN });
    expect(discovered).toMatchObject({ status: 200, body: { version: 'engine-connect-v1', proofRequired: true } });
    const challenge = discovered.body.challenge as string;
    expect(await call(engine.port, '/v1/connect', { origin: ORIGIN }, { challenge })).toMatchObject({ status: 403, body: { code: 'pairing-proof-required' } });
    const wrong = await call(engine.port, '/v1/discover', { origin: ORIGIN });
    expect((await call(engine.port, '/v1/connect', { origin: ORIGIN, authorization: `Bearer ${'1'.repeat(64)}` }, { challenge: wrong.body.challenge })).status).toBe(403);
    const fresh = await call(engine.port, '/v1/discover', { origin: ORIGIN });
    const paired = await call(engine.port, '/v1/connect', { origin: ORIGIN, authorization: `Bearer ${engine.service.token}` }, { challenge: fresh.body.challenge });
    expect(paired.status).toBe(200);
    const pairedToken = Object.values(paired.body).find(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) as string | undefined;
    expect(pairedToken).toBeDefined();
    expect(pairedToken).not.toBe(engine.service.token);
    expect((await call(engine.port, '/v1/status', { origin: ORIGIN, authorization: `Bearer ${pairedToken!}` })).status).toBe(200);
  });

  it('draws a fresh token on every start', async () => {
    const [first, second] = [await start(), await start()];
    expect(first.service.token).not.toBe(second.service.token);
    expect(first.link.startsWith(`${ORIGIN}/#engine=`)).toBe(true);
  });

  it('refuses a port something already listens on, before touching it', async () => {
    const port = await freePort();
    const holder = createServer(socket => socket.destroy());
    servers.push(holder);
    await new Promise<void>(resolve => holder.listen(port, '127.0.0.1', resolve));
    await expect(startStandinEngine({ scenario: loadStandinScenario('default'), origin: ORIGIN, port, journalPath: null })).rejects.toBeInstanceOf(StandinPortBusyError);
  });
});

describe('the command line', () => {
  function run(args: string[]): { done: Promise<{ code: number | null; stdout: string; stderr: string }>; stop: () => void; stdout: () => string } {
    const child = spawn(process.execPath, [VITE_NODE, join(ROOT, 'scripts', 'standin', 'engine.ts'), ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const done = new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => child.once('exit', code => resolve({ code, stdout, stderr })));
    return { done, stop: () => { child.kill('SIGTERM'); }, stdout: () => stdout };
  }

  it('prints the pairing link, serves the replay status, journals to its file, and stops on SIGTERM', async () => {
    const port = await freePort();
    const journal = join(mkdtempSync(join(tmpdir(), 'standin-')), 'journal.jsonl');
    const child = run(['--port', String(port), '--origin', ORIGIN, '--journal', journal, '--scenario', 'refusal']);
    try {
      const deadline = Date.now() + 45_000;
      while (!/Open the editor connected to it: \S+\n/.test(child.stdout())) {
        if (Date.now() > deadline) throw new Error('The stand-in did not print its link.');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const link = /Open the editor connected to it: (\S+)\n/.exec(child.stdout())![1]!;
      expect(link.startsWith(`${ORIGIN}/#engine=`)).toBe(true);
      const token = link.slice(`${ORIGIN}/#engine=`.length);
      expect(token).toMatch(/^[a-f0-9]{64}$/);
      expect(child.stdout()).toContain('Stand-in engine');
      expect(await call(port, '/v1/status', { origin: ORIGIN, authorization: `Bearer ${token}` })).toMatchObject({ status: 200, body: { workerId: REPLAY_ENGINE_ID } });
      expect(existsSync(journal)).toBe(true);
      expect(readStandinJournal(journal)).toEqual([]);
    } finally {
      child.stop();
    }
    expect((await child.done).code).toBe(0);
  }, 60_000);

  it('exits 1 without listening when the port is busy, the origin is wrong, or an option is unknown', async () => {
    const port = await freePort();
    const holder = createServer(socket => socket.destroy());
    servers.push(holder);
    await new Promise<void>(resolve => holder.listen(port, '127.0.0.1', resolve));
    const [busy, origin, option] = await Promise.all([
      run(['--port', String(port), '--origin', ORIGIN]).done,
      run(['--port', String(await freePort()), '--origin', 'http://example.invalid:5199']).done,
      run(['--colour', 'red']).done,
    ]);
    expect(busy).toMatchObject({ code: 1, stdout: '' });
    expect(busy.stderr).toContain('already in use');
    expect(origin.code).toBe(1);
    expect(origin.stderr).toContain('origin');
    expect(option.code).toBe(1);
    expect(option.stderr).toContain('Unknown option --colour');
  }, 60_000);
});
