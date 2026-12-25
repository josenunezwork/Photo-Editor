// The network guard of `app:drive`. Chromium is launched with every non-loopback connection pointed at a
// proxy in this process, and the proxy refuses any host not on the run's allow list. It sits below the page,
// so workers, service workers, WebSockets and beacons cannot go round it (Playwright's request routing misses
// some of those), and a dead proxy means no connection rather than a direct one.
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect, type LookupFunction, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import { isDriveLoopbackHost, isLocalRequestUrl } from './guards';
import type { NetLogAsk } from './netLog';

/**
 * Hosts Chrome itself contacts, for connections the net log ties to no request (push messaging) and for a run
 * whose net log was not read. Do not add a host that pages also load from: the net log tells those apart.
 */
const BROWSER_OWN_HOSTS: ReadonlySet<string> = new Set([
  'accounts.google.com', 'android.clients.google.com', 'clients2.google.com', 'clients4.google.com',
  'content-autofill.googleapis.com', 'edgedl.me.gvt1.com', 'mtalk.google.com', 'optimizationguide-pa.googleapis.com',
  'redirector.gvt1.com', 'safebrowsing.googleapis.com', 'safebrowsingohttpgateway.googleapis.com',
  'update.googleapis.com', 'www.google.com',
]);

interface Target { readonly hostname: string; readonly text: string }

/** Who asked for an address: `type` is Playwright's resource type or the net log's; `askedBy` is host and path. */
export interface BlockedDetail { readonly address: string; readonly type: string; readonly askedBy: string | null }
interface PageTarget extends Target { readonly type: string; readonly askedBy: string | null }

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
  private readonly page: PageTarget[] = [];
  private readonly browser: Target[] = [];
  private readonly refused: Target[] = [];

  constructor(allowHosts: readonly string[] = []) {
    this.allowHosts = [...new Set(allowHosts)];
  }

  allows(hostname: string): boolean {
    return this.allowHosts.includes(hostname);
  }

  /** A request the page, a worker or a WebSocket was seen making. */
  seen(url: string, type = 'request', askedBy: string | null = null): void {
    const target = isLocalRequestUrl(url) ? null : targetOf(url);
    if (target) this.page.push({ ...target, type, askedBy: askedBy === null ? null : targetOf(askedBy)?.text ?? null });
  }

  /** Adds what Chromium's net log says: page requests Playwright missed, and the ones Chrome made itself. */
  explain(asks: readonly NetLogAsk[]): void {
    for (const ask of asks) {
      if (ask.by === 'page') this.seen(ask.url, ask.type, ask.initiator);
      else {
        const target = targetOf(ask.url);
        // Chrome's autofill lookups encode the page's forms in the path.
        if (target) this.browser.push({ ...target, text: target.text.replace(/[^/]{41,}/gu, '...') });
      }
    }
  }

  /** A connection the proxy refused. For https it knows the host only. */
  refuse(url: string): void {
    const target = targetOf(url);
    if (target) this.refused.push(target);
  }

  /** Blocked attempts as host + path, each once. A proxy entry is dropped when the page entry says more. */
  blocked(): string[] {
    return this.blockedDetails().map((detail) => detail.address);
  }

  /** `blocked()` with what each request was and who made it, as far as the run could tell. */
  blockedDetails(): BlockedDetail[] {
    const page = this.page.filter((target) => !this.allows(target.hostname));
    const hosts = new Set(page.map((target) => target.hostname));
    const rest = this.refused.filter((target) => !hosts.has(target.hostname) && !this.isBrowserOwn(target.hostname));
    const details = new Map<string, BlockedDetail>();
    for (const { text, type, askedBy } of [...page, ...rest.map((target) => ({ ...target, type: 'connection', askedBy: null }))]) {
      if (!details.has(text)) details.set(text, { address: text, type, askedBy });
    }
    return [...details.values()];
  }

  /** Requests to allowed hosts, as host + path. */
  allowed(): string[] {
    return [...new Set(this.page.filter((target) => this.allows(target.hostname)).map((target) => target.text))];
  }

  /** Refused addresses only Chrome asked for, which do not fail the run: host + path when the net log has it. */
  browserOwn(): string[] {
    const page = new Set(this.page.map((target) => target.hostname));
    const hosts = new Set(this.refused.map((target) => target.hostname).filter((host) => this.isBrowserOwn(host) && !page.has(host)));
    return [...new Set([...hosts].flatMap((host) => {
      const logged = this.browser.filter((target) => target.hostname === host).map((target) => target.text);
      return logged.length > 0 ? logged : [host];
    }))];
  }

  private isBrowserOwn(hostname: string): boolean {
    return BROWSER_OWN_HOSTS.has(hostname) || this.browser.some((target) => target.hostname === hostname);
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
 * With `onlyHost` (host:port) nothing else on this machine is reached either: a running image engine is one that spends.
 */
export function egressArgs(port: number, onlyHost?: string): string[] {
  return [
    `--proxy-server=http://127.0.0.1:${port.toString()}`,
    `--proxy-bypass-list=<-loopback>;${onlyHost ?? 'localhost;*.localhost;127.0.0.1;[::1]'}`,
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1 , EXCLUDE ::1 , EXCLUDE [::1]',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  ];
}

interface WatchedPage { on(event: 'websocket', listener: (socket: { url(): string }) => void): unknown }
interface WatchedRequest {
  url(): string;
  resourceType(): string;
  serviceWorker(): { url(): string } | null;
  frame(): { url(): string };
}
/** The service worker or frame behind a request; null once the frame is gone (Playwright throws then). */
function askerOf(request: WatchedRequest): string | null {
  try {
    return (request.serviceWorker() ?? request.frame()).url();
  } catch {
    return null;
  }
}
export interface WatchedContext {
  pages(): readonly WatchedPage[];
  on(event: 'request', listener: (request: WatchedRequest) => void): unknown;
  on(event: 'page', listener: (page: WatchedPage) => void): unknown;
}

/** Records what the pages ask for, with paths. Recording only: the proxy does the blocking. */
export function watchEgress(context: WatchedContext, log: EgressLog): void {
  const watchPage = (page: WatchedPage): void => { page.on('websocket', (socket) => log.seen(socket.url(), 'websocket')); };
  context.on('request', (request) => {
    if (!isLocalRequestUrl(request.url())) log.seen(request.url(), request.resourceType(), askerOf(request));
  });
  context.on('page', watchPage);
  for (const page of context.pages()) watchPage(page);
}
