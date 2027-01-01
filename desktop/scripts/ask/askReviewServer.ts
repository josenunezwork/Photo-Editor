/**
 * The page of `review`, served by the command itself. It listens on 127.0.0.1 alone, at a port that was free, and every request must carry a random
 * word in its address; a request that names another host or comes from another page is refused, too. It gives out only what askReview.ts holds: a
 * photo or a result by its number, never by a path. Its one way to write is an answer to a photo. It ends with the command.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Box, Size } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import type { Doubt } from './askDoubts';
import type { State } from './askHands';
import { reviewPage } from './askReviewPage';

/** The longest that a person can write beside a no. */
export const MOST_WORDS = 400;

/** What the page shows in its line of one photo. */
export interface Listed { readonly name: string; readonly state: State; readonly why: string; readonly isAnswered: boolean; readonly results: number }
/** A picture and where its thing lies in it, in shares; null where that is not known. */
export interface Shown extends Size { readonly name: string; readonly thing: Box | null }
export interface Item { readonly photo: Shown; readonly results: readonly Shown[]; readonly doubts: readonly Doubt[]; /** Places on the outline of the thing, one after the other round it, in shares of the photo. */ readonly rim: readonly { readonly x: number; readonly y: number }[]; /** The result lies as the photo does, so a place in one is the same place in the other. */ readonly isSame: boolean }
export interface PictureFile { readonly bytes: Uint8Array; readonly type: string }
/** All that the server can ask for: by the number of a photo in the list, never by a name or a path. */
export interface Review {
  readonly title: string;
  /** What is said of all of them together and waits for an answer. */
  readonly ofSet: () => readonly string[];
  /** Of the photos that were asked for and cannot be compared, for their photo or a picture of them cannot be opened: why. */
  readonly unread: ReadonlyMap<string, string>;
  list(): readonly Listed[];
  item(n: number): Promise<Item | null>;
  photo(n: number): PictureFile | null;
  result(n: number, k: number): PictureFile | null;
  answer(n: number, isYes: boolean, words: string): Promise<boolean>;
}

const HOST = '127.0.0.1', MOST_BYTES = 8192, NUMBER = /^(?:0|[1-9]\d{0,5})$/u;
/** Nothing from the net: no script but the page's own, no picture, style or request but to this server. */
const policy = (once: string): string => `default-src 'none'; img-src 'self' data:; style-src 'nonce-${once}'; script-src 'nonce-${once}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
/** No connection is kept open, so none has to be waited for at the end. */
const HEADERS = { Connection: 'close', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin' } as const;
const isSameWord = (given: string, word: string): boolean => { const a = Buffer.from(given), b = Buffer.from(word); return a.length === b.length && timingSafeEqual(a, b); };

/** Null where it is too long or no JSON. */
async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  // What is too long is read to its end and thrown away, so that it still gets its answer; what has no end is cut off.
  for await (const part of request as AsyncIterable<Buffer>) { size += part.length; if (size <= MOST_BYTES) parts.push(part); else if (size > MOST_BYTES * 100) return null; }
  try { return size > MOST_BYTES ? null : JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown; } catch { return null; }
}

/** `onOpen` hears the address once the page can be opened. Resolves when the person ends it in the page, or `signal` ends the command. */
export async function serveReview(review: Review, signal: AbortSignal, onOpen: (address: string) => void): Promise<void> {
  const word = randomBytes(24).toString('base64url');
  let own = '', end: () => void = () => undefined;
  const isEnded = new Promise<void>((resolve) => { end = resolve; });
  const send = (response: ServerResponse, status: number, type: string, body: string | Uint8Array, more: Readonly<Record<string, string>> = {}): void => { response.writeHead(status, { ...HEADERS, 'Content-Type': type, ...more }); response.end(body); };
  const json = (response: ServerResponse, value: unknown): void => { send(response, 200, 'application/json', JSON.stringify(value)); }, no = (response: ServerResponse, status = 404): void => { send(response, status, 'text/plain', ''); };
  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const [, given = '', what = '', ...rest] = (request.url ?? '').split('/'), { headers, method } = request;
    // Another name for this Mac is how a page on the net would come in.
    if (headers.host !== own || !isSameWord(given, word)) { no(response); return; }
    if (headers['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(String(headers['sec-fetch-site']))) { no(response, 403); return; }
    if (method === 'POST') {
      if (headers.origin !== `http://${own}` || headers['content-type'] !== 'application/json' || rest.length) { no(response, 403); return; }
      const body = await bodyOf(request);
      if (what === 'end') { json(response, { isEnded: true }); end(); return; }
      if (what !== 'say' || !isRecord(body) || typeof body.n !== 'number' || typeof body.isYes !== 'boolean' || typeof body.words !== 'string') { no(response, 400); return; }
      if (!await review.answer(body.n, body.isYes, body.words.replaceAll(/\s+/gu, ' ').trim().slice(0, MOST_WORDS))) { no(response); return; }
      json(response, review.list());
      return;
    }
    if (method !== 'GET') { no(response, 405); return; }
    if (what === '' && !rest.length) { const once = randomBytes(16).toString('base64'); send(response, 200, 'text/html; charset=utf-8', reviewPage(once), { 'Content-Security-Policy': policy(once) }); return; }
    if (what === 'list' && !rest.length) { json(response, { title: review.title, ofSet: review.ofSet(), all: review.list() }); return; }
    const [n, k] = rest.map((one) => (NUMBER.test(one) ? Number(one) : -1));
    if (n === undefined || n < 0 || rest.length > (what === 'result' ? 2 : 1)) { no(response); return; }
    if (what === 'item') { const item = await review.item(n); if (item) json(response, item); else no(response); return; }
    const file = what === 'photo' ? review.photo(n) : what === 'result' && k !== undefined && k >= 0 ? review.result(n, k) : null;
    if (file) send(response, 200, file.type, file.bytes); else no(response);
  };
  const server = createServer((request, response) => { answer(request, response).catch(() => { if (!response.headersSent) no(response, 500); else response.end(); }); });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, HOST, resolve); });
  own = `${HOST}:${(server.address() as AddressInfo).port.toString()}`;
  try {
    if (signal.aborted) return;
    signal.addEventListener('abort', end, { once: true });
    onOpen(`http://${own}/${word}/`);
    await isEnded;
  } finally {
    signal.removeEventListener('abort', end);
    await new Promise<void>((resolve) => { server.close(() => { resolve(); }); server.closeIdleConnections(); setTimeout(() => { server.closeAllConnections(); }, 200).unref(); });
  }
}
