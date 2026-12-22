// The network guard of `app:drive`. Chromium is launched with every non-loopback connection pointed at a
// proxy in this process, and the proxy refuses any host not on the run's allow list. It sits below the page,
// so workers, service workers, WebSockets and beacons cannot go round it (Playwright's request routing misses
// some of those), and a dead proxy means no connection rather than a direct one.
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect, type LookupFunction, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import { isDriveLoopbackHost, isLocalRequestUrl } from './guards';

/**
 * Hosts Chrome itself contacts (sign-in state, updates, safe browsing). They are refused like any other, but
 * do not fail a run unless the page is seen asking for them: a take cannot stop Chrome from trying.
 */
const BROWSER_OWN_HOSTS: ReadonlySet<string> = new Set([
  'accounts.google.com', 'android.clients.google.com', 'clients2.google.com', 'clients4.google.com',
  'content-autofill.googleapis.com', 'edgedl.me.gvt1.com', 'mtalk.google.com', 'optimizationguide-pa.googleapis.com',
  'redirector.gvt1.com', 'safebrowsing.googleapis.com', 'safebrowsingohttpgateway.googleapis.com',
  'update.googleapis.com', 'www.google.com',
]);

interface Target { readonly hostname: string; readonly text: string }

/** Host and path only: a query string or user info can carry a key. */
function targetOf(raw: string): Target | null {
  try {
    const url = new URL(raw);
    const port = url.port === '' || url.port === '80' || url.port === '443' ? '' : `:${url.port}`;
    return { hostname: url.hostname, text: `${url.hostname}${port}${url.pathname === '/' ? '' : url.pathname}`.slice(0, 300) };
  } catch {
    return null;
  }
}

/** What tried to leave the machine during one run, and the hosts it may reach. */
export class EgressLog {
  readonly allowHosts: readonly string[];
  private readonly page: Target[] = [];
  private readonly refused: Target[] = [];

  constructor(allowHosts: readonly string[] = []) {
    this.allowHosts = [...new Set(allowHosts)];
  }

  allows(hostname: string): boolean {
    return this.allowHosts.includes(hostname);
  }

  /** A request the page, a worker or a WebSocket was seen making. */
  seen(url: string): void {
    const target = isLocalRequestUrl(url) ? null : targetOf(url);
    if (target) this.page.push(target);
  }

  /** A connection the proxy refused. For https it knows the host only. */
  refuse(url: string): void {
    const target = targetOf(url);
    if (target) this.refused.push(target);
  }

  /** Blocked attempts as host + path, each once. A proxy entry is dropped when the page entry says more. */
  blocked(): string[] {
    const page = this.page.filter((target) => !this.allows(target.hostname));
    const hosts = new Set(page.map((target) => target.hostname));
    const rest = this.refused.filter((target) => !hosts.has(target.hostname) && !BROWSER_OWN_HOSTS.has(target.hostname));
    return [...new Set([...page, ...rest].map((target) => target.text))];
  }

  /** Requests to allowed hosts, as host + path. */
  allowed(): string[] {
    return [...new Set(this.page.filter((target) => this.allows(target.hostname)).map((target) => target.text))];
  }

  /** Chrome's own refused hosts, which do not fail the run. */
  browserOwn(): string[] {
    const page = new Set(this.page.map((target) => target.hostname));
    return [...new Set(this.refused.map((target) => target.hostname).filter((host) => BROWSER_OWN_HOSTS.has(host) && !page.has(host)))];
  }
}

/** One line for the end of a run. */
export function blockedHostsLine(blocked: readonly string[]): string {
  if (blocked.length === 0) return 'blocked hosts: none';
  const hosts = [...new Set(blocked.map((text) => text.split('/')[0]!))];
  return `blocked hosts: ${hosts.join(', ')} (${blocked.length.toString()} address(es); --allow-host <host> lets one through)`;
}

/** Text the page wrote (console, errors) with the query of every URL in it removed. */
export function withoutUrlQueries(text: string): string {
  return text.replace(/\b((?:https?|wss?):\/\/[^\s'"?#]*)[?#][^\s'"]*/giu, '$1');
}

export interface EgressProxy {
  readonly port: number;
  close(): Promise<void>;
}

/** Starts the proxy on a free loopback port. `lookup` is for tests: it stands in for DNS on allowed hosts. */
export async function startEgressProxy(log: EgressLog, lookup?: LookupFunction): Promise<EgressProxy> {
  const sockets = new Set<Duplex>();
  const track = (socket: Duplex): void => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  };
  const mayReach = (hostname: string): boolean => log.allows(hostname) && !isDriveLoopbackHost(hostname);

  const server = createServer((incoming: IncomingMessage, response: ServerResponse) => {
    const target = URL.canParse(incoming.url ?? '') ? new URL(incoming.url!) : null;
    // Dropped, not answered: a 403 would reach the page as if the outside server had replied.
    if (!target || target.protocol !== 'http:' || !mayReach(target.hostname)) {
      if (target) log.refuse(target.href);
      incoming.socket.destroy();
      return;
    }
    const headers = { ...incoming.headers };
    delete headers['proxy-connection'];
    const outgoing = httpRequest(target, { method: incoming.method, headers, ...(lookup ? { lookup } : {}) }, (reply) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(response);
    });
    outgoing.on('error', () => response.destroy());
    response.on('close', () => outgoing.destroy());
    incoming.pipe(outgoing);
  });
  server.on('connection', track);
  // https and every WebSocket arrive as CONNECT host:port.
  server.on('connect', (incoming: IncomingMessage, client: Socket, head: Buffer) => {
    const raw = `https://${incoming.url ?? ''}`;
    const target = URL.canParse(raw) ? new URL(raw) : null;
    if (!target || !mayReach(target.hostname)) {
      if (target) log.refuse(raw);
      client.end('HTTP/1.1 403 Blocked by app:drive\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const upstream = connect({ host: target.hostname, port: Number(target.port || 443), ...(lookup ? { lookup } : {}) });
    track(upstream);
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.once('close', () => client.destroy());
    client.once('close', () => upstream.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('The network guard did not get a port.');
  return {
    port: address.port,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    }),
  };
}

/**
 * Chromium flags that leave the proxy as the only way out. `<-loopback>` first drops Chrome's built-in bypass
 * list, which also covers link-local addresses; later rules win, so the four loopback forms then go direct.
 * The resolver rule fails any name looked up outside the proxy, and the WebRTC policy closes its direct UDP.
 */
export function egressArgs(port: number): string[] {
  return [
    `--proxy-server=http://127.0.0.1:${port.toString()}`,
    '--proxy-bypass-list=<-loopback>;localhost;*.localhost;127.0.0.1;[::1]',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1 , EXCLUDE ::1 , EXCLUDE [::1]',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  ];
}

interface WatchedPage { on(event: 'websocket', listener: (socket: { url(): string }) => void): unknown }
export interface WatchedContext {
  pages(): readonly WatchedPage[];
  on(event: 'request', listener: (request: { url(): string }) => void): unknown;
  on(event: 'page', listener: (page: WatchedPage) => void): unknown;
}

/** Records what the pages ask for, with paths. Recording only: the proxy does the blocking. */
export function watchEgress(context: WatchedContext, log: EgressLog): void {
  const watchPage = (page: WatchedPage): void => { page.on('websocket', (socket) => log.seen(socket.url())); };
  context.on('request', (request) => log.seen(request.url()));
  context.on('page', watchPage);
  for (const page of context.pages()) watchPage(page);
}
