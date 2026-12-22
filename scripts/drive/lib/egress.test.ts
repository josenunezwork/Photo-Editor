// @vitest-environment node
import { EventEmitter } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import { connect, type LookupFunction } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { EgressLog, blockedHostsLine, egressArgs, startEgressProxy, watchEgress, withoutUrlQueries, type EgressProxy, type WatchedContext } from './egress';

const open: { proxy: EgressProxy | null; server: Server | null } = { proxy: null, server: null };
afterEach(async () => {
  await open.proxy?.close();
  open.server?.closeAllConnections();
  await new Promise<void>((resolve) => (open.server ? open.server.close(() => resolve()) : resolve()));
  open.proxy = null;
  open.server = null;
});

/** Stands in for the outside: every allowed name resolves here, and `hits` shows what got through. */
async function outside(): Promise<{ port: number; hits: string[]; lookup: LookupFunction }> {
  const hits: string[] = [];
  const server = createServer((incoming, response) => { hits.push(`${incoming.headers.host ?? ''}${incoming.url ?? ''}`); response.end('outside'); });
  open.server = server;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const lookup: LookupFunction = (_host, options, done) => {
    if (options.all) done(null, [{ address: '127.0.0.1', family: 4 }]);
    else done(null, '127.0.0.1', 4);
  };
  return { port: (server.address() as { port: number }).port, hits, lookup };
}

/** A plain http request the way Chromium sends one to its proxy: the absolute URL on the request line. */
function viaProxy(port: number, url: string): Promise<string> {
  return new Promise((resolve) => {
    const sent = request({ host: '127.0.0.1', port, path: url, headers: { host: new URL(url).host } }, (reply) => {
      let body = '';
      reply.on('data', (chunk: Buffer) => { body += chunk.toString(); });
      reply.on('end', () => resolve(body));
    });
    sent.on('error', () => resolve('dropped'));
    sent.end();
  });
}

/** An https request or a WebSocket, from a page or any worker: CONNECT, then bytes through the tunnel. */
function tunnel(port: number, authority: string, inner = ''): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
    let text = '';
    let sent = false;
    socket.on('data', (chunk: Buffer) => {
      text += chunk.toString();
      if (!sent && text.includes(' 200 ')) { sent = true; socket.write(inner); }
    });
    socket.on('error', () => undefined);
    socket.on('close', () => resolve(text));
  });
}

describe('the egress proxy', () => {
  it('refuses plain, encrypted and WebSocket connections before anything is dialled, and records them', async () => {
    const far = await outside();
    const log = new EgressLog();
    const proxy = open.proxy = await startEgressProxy(log, far.lookup);
    expect(await viaProxy(proxy.port, `http://plain.example:${far.port.toString()}/model.bin?key=secret`)).toBe('dropped');
    expect(await tunnel(proxy.port, 'worker.example:443')).toMatch(/^HTTP\/1\.1 403/);
    expect(await tunnel(proxy.port, 'socket.example:80')).toMatch(/^HTTP\/1\.1 403/);
    expect(far.hits).toEqual([]);
    expect(log.blocked()).toEqual([`plain.example:${far.port.toString()}/model.bin`, 'worker.example', 'socket.example']);
  });

  it('carries an allowed host, plain and tunnelled, and still refuses its neighbours', async () => {
    const far = await outside();
    const log = new EgressLog(['models.example']);
    const proxy = open.proxy = await startEgressProxy(log, far.lookup);
    const host = `models.example:${far.port.toString()}`;
    expect(await viaProxy(proxy.port, `http://${host}/a`)).toBe('outside');
    expect(await tunnel(proxy.port, host, `GET /b HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)).toMatch(/200 OK[\s\S]*outside/);
    expect(await tunnel(proxy.port, 'cdn.models.example:443')).toMatch(/ 403 /);
    expect(far.hits).toEqual([`${host}/a`, `${host}/b`]);
    expect(log.blocked()).toEqual(['cdn.models.example']);
  });

  it('is the only way out of the browser, with loopback direct', () => {
    const args = egressArgs(4321);
    expect(args).toContain('--proxy-server=http://127.0.0.1:4321');
    // Later rules win in Chromium: the built-in list must be dropped before the loopback forms are added.
    expect(args).toContain('--proxy-bypass-list=<-loopback>;localhost;*.localhost;127.0.0.1;[::1]');
    expect(args.find((arg) => arg.startsWith('--host-resolver-rules='))).toMatch(/=MAP \* ~NOTFOUND , EXCLUDE localhost /);
  });
});

describe('EgressLog', () => {
  it('records page requests and sockets by host and path, and leaves loopback alone', () => {
    const context = Object.assign(new EventEmitter(), { pages: () => [first] });
    const first = new EventEmitter();
    const popup = new EventEmitter();
    const log = new EgressLog();
    watchEgress(context as unknown as WatchedContext, log);
    context.emit('page', popup);
    for (const url of ['http://127.0.0.1:48732/run', 'http://engine.localhost/x', 'data:,x', 'https://user:pw@out.example/a/b?token=secret#frag']) context.emit('request', { url: () => url, resourceType: () => 'fetch', serviceWorker: () => null, frame: () => ({ url: () => 'http://127.0.0.1:5173/?photo=private' }) });
    first.emit('websocket', { url: () => 'wss://live.example/socket?t=secret' });
    popup.emit('websocket', { url: () => 'ws://127.0.0.1:5173/?token=hmr' });
    context.emit('request', { url: () => 'https://gone.example/x', resourceType: () => 'image', serviceWorker: () => null, frame: () => { throw new Error('Frame is not available'); } });
    expect(log.blocked()).toEqual(['out.example/a/b', 'live.example/socket', 'gone.example/x']);
    expect(log.blockedDetails()).toEqual([
      { address: 'out.example/a/b', type: 'fetch', askedBy: '127.0.0.1:5173' },
      { address: 'live.example/socket', type: 'websocket', askedBy: null },
      { address: 'gone.example/x', type: 'image', askedBy: null },
    ]);
  });

  it('names a host once when both the page and the proxy saw it', () => {
    const log = new EgressLog();
    log.seen('https://out.example/model.bin');
    log.refuse('https://out.example:443');
    expect(log.blocked()).toEqual(['out.example/model.bin']);
  });

  it("does not fail a run on Chrome's own traffic, but does when the page asks for the same host", () => {
    const log = new EgressLog();
    log.refuse('https://accounts.google.com:443');
    expect(log.blocked()).toEqual([]);
    expect(log.browserOwn()).toEqual(['accounts.google.com']);
    log.seen('https://accounts.google.com/o/oauth2');
    expect(log.blocked()).toEqual(['accounts.google.com/o/oauth2']);
    expect(log.browserOwn()).toEqual([]);
  });

  const chromeAsk = { url: 'https://www.gstatic.com/ohttp_gateway/keys?key=secret', by: 'browser', type: 'request', initiator: null } as const;

  it('fails a run on a refused host nothing explains, and not once the net log shows only Chrome asked', () => {
    const log = new EgressLog();
    log.refuse('https://www.gstatic.com:443');
    expect(log.blockedDetails()).toEqual([{ address: 'www.gstatic.com', type: 'connection', askedBy: null }]);
    log.explain([chromeAsk]);
    expect(log.blocked()).toEqual([]);
    expect(log.browserOwn()).toEqual(['www.gstatic.com/ohttp_gateway/keys']);
  });

  it("shortens the encoded form data in Chrome's own paths", () => {
    const log = new EgressLog();
    log.refuse('https://content-autofill.googleapis.com:443');
    log.explain([{ ...chromeAsk, url: `https://content-autofill.googleapis.com/v1/pages/${'Q'.repeat(80)}` }]);
    expect(log.browserOwn()).toEqual(['content-autofill.googleapis.com/v1/pages/...']);
  });

  it.each([
    ['a request', 'https://www.gstatic.com/lib.js?key=secret', 'request', 'www.gstatic.com/lib.js'],
    ['a preconnect', 'https://www.gstatic.com', 'preconnect', 'www.gstatic.com'],
  ] as const)('still fails a run when the page makes %s to a host Chrome also asks for', (_what, url, type, address) => {
    const log = new EgressLog();
    log.refuse('https://www.gstatic.com:443');
    log.explain([chromeAsk, { url, by: 'page', type, initiator: 'http://127.0.0.1:5173' }]);
    expect(log.blockedDetails()).toEqual([{ address, type, askedBy: '127.0.0.1:5173' }]);
    expect(log.browserOwn()).toEqual([]);
  });

  it("fails a run when a page Playwright did not see asks for one of Chrome's own hosts", () => {
    const log = new EgressLog();
    log.refuse('https://www.google.com:443');
    log.explain([{ url: 'https://www.google.com/collect', by: 'page', type: 'request', initiator: 'http://127.0.0.1:5173' }]);
    expect(log.blocked()).toEqual(['www.google.com/collect']);
  });

  it('sums up blocked hosts in one line and strips queries from page text', () => {
    expect(blockedHostsLine([])).toBe('blocked hosts: none');
    expect(blockedHostsLine(['a.example/x', 'a.example/y', 'b.example'])).toMatch(/^blocked hosts: a\.example, b\.example \(3 /);
    expect(withoutUrlQueries("fetch at 'https://a.example/x?key=secret' failed")).toBe("fetch at 'https://a.example/x' failed");
  });
});
