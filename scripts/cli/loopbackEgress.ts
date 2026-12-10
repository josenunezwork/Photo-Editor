// Keeps a headless Chromium on one loopback origin without request interception. `context.route('**/*')` pauses
// every request over CDP, and a paused POST carries its whole body as base64 JSON: the catalogue editor's
// rendered-pixel uploads (tens of MB per photo) tripled in cost. Here every origin except the allowed one goes
// to a local proxy that drops the connection, so requests elsewhere fail and nothing is paused.
import { createServer, type Socket } from 'node:net';

export interface EgressSink {
  /** The loopback port the browser's proxy points at. */
  readonly port: number;
  /** Connections the sink dropped: each is a request that tried to leave the allowed origin. */
  readonly dropped: () => number;
  close(): Promise<void>;
}

/** A proxy on 127.0.0.1 that accepts and immediately destroys every connection, so nothing is ever forwarded. */
export async function startEgressSink(): Promise<EgressSink> {
  let dropped = 0;
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    dropped += 1;
    sockets.add(socket);
    socket.on('error', () => undefined).on('close', () => sockets.delete(socket));
    socket.destroy();
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('Egress sink did not get a TCP port.');
  }
  return {
    port: address.port,
    dropped: () => dropped,
    close: () => new Promise<void>(resolveClose => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolveClose());
    }),
  };
}

/**
 * Playwright `proxy` launch option that lets the browser reach only `origin` (an http://127.0.0.1:<port> URL).
 * `<-loopback>` removes Chromium's implicit loopback bypass so other local ports go to the sink too; it comes
 * first because later bypass rules win, and its presence stops Playwright appending another one after ours.
 * `anyLoopbackHost` also accepts `localhost` and `[::1]` origins; the bypass then names that exact host and port,
 * so the same port under another host name still goes to the sink.
 */
export function loopbackOnlyProxy(
  origin: string,
  sinkPort: number,
  options: { readonly anyLoopbackHost?: boolean } = {},
): { readonly server: string; readonly bypass: string } {
  const url = new URL(origin);
  const hosts = options.anyLoopbackHost === true ? ['127.0.0.1', 'localhost', '[::1]'] : ['127.0.0.1'];
  if (url.protocol !== 'http:' || !hosts.includes(url.hostname) || url.port === '') {
    throw new Error(`Refusing to allow a browser origin other than http://${hosts.join('|')}:<port>: ${url.origin}`);
  }
  if (!Number.isInteger(sinkPort) || sinkPort <= 0 || sinkPort > 65535 || String(sinkPort) === url.port) {
    throw new Error('Egress sink port must be a TCP port other than the allowed origin.');
  }
  return { server: `http://127.0.0.1:${sinkPort.toString()}`, bypass: `<-loopback>, ${url.hostname}:${url.port}` };
}
