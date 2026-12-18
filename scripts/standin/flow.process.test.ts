// @vitest-environment node
/**
 * What the scripted run owns, without a dev server or a browser: the flow starts the stand-in on a free port for the
 * page origin it chose, keeps the pairing link out of every file but its own owner-only one, and the page's own client
 * pairs with it and sends a stand-in picture that the journal names by its pixels. `stop` leaves both ports quiet.
 * The page server here is a plain loopback listener in place of Vite; `run.ts --check` covers the real one by hand.
 */
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { freeLoopbackPort } from '../drive/lib/server';
import { REPLAY_ENGINE_ID } from '../generalImageWorker/replayService';
import { pickLoopbackPort, portAnswers, startStandinFlow, type StandinFlow, type StartPageServer } from './flow';
import { standinSentPhotos } from './journal';
import { drawStandInPicture } from './pictures';
import { FLOW_REQUEST } from './steps';

const PAGE_ENGINE_ORIGIN = 'http://127.0.0.1:48732';
const flows: StandinFlow[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(flows.splice(0).map(flow => flow.stop()));
});

/** A loopback listener standing in for the dev server; records the env the flow passed. */
function fakePage(seen: { env?: Readonly<Record<string, string>> }): StartPageServer {
  return async (port, env) => {
    seen.env = env;
    const server: Server = createServer((_, response) => { response.end('page'); });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve()); });
    return { url: `http://127.0.0.1:${port.toString()}/`, pid: process.pid, stop: () => new Promise<void>(resolve => server.close(() => resolve())) };
  };
}

/** Tests never prefer the usual ports, which a person's own dev server or engine may hold. */
async function freePreferred(): Promise<number> {
  for (;;) {
    const port = await freeLoopbackPort();
    if (port !== 5173 && port !== 48732) return port;
  }
}

async function start(seen: { env?: Readonly<Record<string, string>> } = {}): Promise<StandinFlow> {
  const out = mkdtempSync(join(tmpdir(), 'standin-flow-'));
  const flow = await startStandinFlow({ scenario: 'default', pagePort: await freePreferred(), enginePort: await freePreferred(), out }, fakePage(seen));
  flows.push(flow);
  return flow;
}

describe('the scripted run flow', () => {
  it('starts the stand-in for the page origin it chose and tells the page the engine port', async () => {
    const seen: { env?: Readonly<Record<string, string>> } = {};
    const flow = await start(seen);
    expect(flow.pagePort).not.toBe(flow.enginePort);
    expect(flow.engine.origin).toBe(`http://127.0.0.1:${flow.pagePort.toString()}`);
    expect(seen.env).toEqual({ VITE_AGENTIC_BUILD: 'true', VITE_GENERAL_IMAGE_WORKER_PORT: String(flow.enginePort) });
    expect(await portAnswers(flow.pagePort)).toBe(true);
    expect(await portAnswers(flow.enginePort)).toBe(true);
  });

  it('writes the pairing link only to its owner-only file', async () => {
    const flow = await start();
    const token = new URL(flow.engine.link).hash.replace('#engine=', '');
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(readFileSync(flow.files.link, 'utf8').trim()).toBe(flow.engine.link);
    expect(statSync(flow.files.link).mode & 0o777).toBe(0o600);
    const session = readFileSync(flow.files.session, 'utf8');
    expect(session).not.toContain(token);
    expect(JSON.parse(session)).toMatchObject({ scenario: 'default', pagePort: flow.pagePort, enginePort: flow.enginePort, journal: flow.files.journal });
  });

  it('pairs with the page client, and the journal names the stand-in picture it was sent from its pixels', async () => {
    const flow = await start();
    const transport = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const target = new URL(url);
      if (target.origin !== PAGE_ENGINE_ORIGIN) throw new Error('Unexpected destination');
      return transport(`http://127.0.0.1:${flow.enginePort.toString()}${target.pathname}${target.search}`, { ...init, headers: { ...init?.headers, Origin: flow.engine.origin } });
    });
    const client = createGeneralImageWorkerClient(`${PAGE_ENGINE_ORIGIN}#${new URL(flow.engine.link).hash.replace('#engine=', '')}`);
    expect((await client.status(new AbortController().signal)).workerId).toBe(REPLAY_ENGINE_ID);
    const picture = drawStandInPicture(7, 'too-small', 96);
    const host = createLargeDocumentHost(picture.width, picture.height, new Uint8Array(picture.rgba));
    const capture = (await host.port.capture(new AbortController().signal))!;
    const controller = createGeneralImageTaskController(client, host.port);
    try {
      await controller.start({
        goal: FLOW_REQUEST, assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
        sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
        assignmentId: 'flow-asg', assignmentAllowanceMicros: 0, assignmentModelAllowanceMicros: 400_000, assignmentTotalAllowanceMicros: 400_000,
      });
      // The stand-in's review answers as a review, so a fine send's draft waits ready to keep, with no review failure.
      expect(controller.getSnapshot().phase).toBe('ready');
      // Keep publishes the engine's result: the engine fix the group offer repeats.
      expect((await controller.keep('human')).status).toBe('published');
    } finally {
      controller.dispose?.();
    }
    const sent = standinSentPhotos(flow.engine.journal.entries());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.pictureIndex).toBe(7);
    expect(readFileSync(flow.files.journal, 'utf8')).toContain('"pictureIndex":7');
  });

  it('stops both, once, and leaves both ports quiet', async () => {
    const flow = await start();
    const first = flow.stop();
    expect(flow.stop()).toBe(first);
    expect(await first).toEqual({ pagePortFree: true, enginePortFree: true });
    expect(await portAnswers(flow.pagePort)).toBe(false);
    expect(await portAnswers(flow.enginePort)).toBe(false);
  });

  it('does not take a preferred port something already answers on', async () => {
    const busy = createServer(() => undefined);
    await new Promise<void>(resolve => busy.listen(0, '127.0.0.1', () => resolve()));
    try {
      const taken = (busy.address() as { port: number }).port;
      expect(await pickLoopbackPort(taken)).not.toBe(taken);
      expect(await portAnswers(taken)).toBe(true);
    } finally {
      await new Promise(resolve => busy.close(resolve));
    }
  });
});
