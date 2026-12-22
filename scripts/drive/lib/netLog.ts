// Reads Chromium's net log (`--log-net-log`) to tell what a page asked for from what Chrome asked for itself.
// Playwright does not report shared workers, preconnects or Chrome's own requests, and the proxy sees only a
// host. The log names every request with its initiator: an origin for a page, frame or worker, none for Chrome.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

import { isLocalRequestUrl } from './guards';

/** How Chromium writes an absent initiator. An opaque one (a sandboxed frame) reads "null" and is a page's. */
const NO_INITIATOR = 'not an origin';

export interface NetLogAsk {
  /** As logged, query included: reduce it to host and path before recording it. */
  readonly url: string;
  readonly by: 'browser' | 'page';
  readonly type: 'request' | 'navigation' | 'preconnect';
  /** Origin that asked; null when the log gives none. */
  readonly initiator: string | null;
}

interface RawEvent { readonly type?: number; readonly params?: Readonly<Record<string, unknown>> }

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** One request start, or one preconnect a local page caused; null for anything else. */
function askOf(name: string, params: Readonly<Record<string, unknown>>): NetLogAsk | null {
  if (name === 'URL_REQUEST_START_JOB') {
    const url = text(params.url);
    if (!/^(?:https?|wss?):/u.test(url) || isLocalRequestUrl(url)) return null;
    const initiator = text(params.initiator);
    const navigation = params.request_type !== 'other';
    // A navigation can lack an initiator when a script drove it, so it is never put down to Chrome.
    const by = initiator === NO_INITIATOR && !navigation ? 'browser' : 'page';
    return { url, by, type: navigation ? 'navigation' : 'request', initiator: initiator === NO_INITIATOR || initiator === '' ? null : initiator };
  }
  if (name === 'TCP_CLIENT_SOCKET_POOL_REQUESTED_SOCKETS') {
    // "https://host <http://127.0.0.1 same_site>": the target, then the site of the page that asked.
    const group = /(https?:\/\/\S+) <(https?:\/\/[^\s>]+)/u.exec(text(params.group_id));
    if (!group || isLocalRequestUrl(group[1]!) || !isLocalRequestUrl(group[2]!)) return null;
    return { url: group[1]!, by: 'page', type: 'preconnect', initiator: group[2]! };
  }
  return null;
}

/** Outside requests in a net log's lines. Chromium writes one event a line, so a log cut short still reads. */
export async function parseNetLog(lines: AsyncIterable<string> | Iterable<string>): Promise<NetLogAsk[]> {
  let names: ReadonlyMap<number, string> | null = null;
  const asks: NetLogAsk[] = [];
  for await (const line of lines) {
    if (!names) {
      const { constants } = JSON.parse(`${line.replace(/,\s*$/u, '')}}`) as { constants: { logEventTypes: Record<string, number> } };
      names = new Map(Object.entries(constants.logEventTypes).map(([name, id]) => [id, name]));
      continue;
    }
    if (!line.startsWith('{')) continue;
    let event: RawEvent;
    try {
      event = JSON.parse(line.replace(/[\],\s]+$/u, '')) as RawEvent;
    } catch {
      continue;
    }
    const ask = event.params && askOf(names.get(event.type ?? -1) ?? '', event.params);
    if (ask) asks.push(ask);
  }
  if (!names) throw new Error('the net log is empty');
  return asks;
}

export async function readNetLog(file: string): Promise<NetLogAsk[]> {
  return parseNetLog(createInterface({ input: createReadStream(file), crlfDelay: Infinity }));
}
