import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { DESKTOP_APP_ORIGIN, ENGINE_PICTURES_PATH } from '../../src/lib/platform/host/desktopBridgeContract';
import { askEnginePictures } from './enginePictures';

const TOKEN = 'cd'.repeat(32);
let server = null as Server | null;
afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });

/** An engine that answers with `status` and `body`; null never answers. */
async function engine(status: number, body: string | null) {
  const seen: unknown[] = [];
  server = createServer((request, response) => {
    seen.push([request.method, request.url, request.headers.origin, request.headers.authorization]);
    if (body !== null) { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(body); }
  });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { seen, port, ask: () => askEnginePictures(TOKEN, { port, timeoutMs: 200 }) };
}

it('asks the engine with the link’s token, as the app, and passes on its answer', async () => {
  const f = await engine(200, JSON.stringify({ pictures: { uses: ['gemini'], holds: ['gemini', 'openai'] } }));
  expect(await f.ask()).toEqual({ uses: ['gemini'], holds: ['gemini', 'openai'] });
  expect(f.seen).toEqual([['GET', ENGINE_PICTURES_PATH, DESKTOP_APP_ORIGIN, `Bearer ${TOKEN}`]]);
});

it('says checking while the engine has not decided or does not answer in time', async () => {
  expect(await (await engine(200, '{"pictures":"checking"}')).ask()).toBe('checking');
  server?.close();
  const silent = await engine(200, null);
  expect(await silent.ask()).toBe('checking');
  server?.closeAllConnections(); server?.close();
  expect(await silent.ask()).toBe('checking');
});

it.each([[404, '{"code":"not-found"}'], [200, 'not json'], [200, '{"pictures":["gemini"]}'], [200, '{"pictures":{"uses":["other"],"holds":["other"]}}'], [200, '{"pictures":"unknown"}'], [200, `"${'x'.repeat(5000)}"`]])(
  'never guesses from an answer it cannot read: %i %s', async (status, body) => {
    expect(await (await engine(status, body)).ask()).toBe('unknown');
  });
