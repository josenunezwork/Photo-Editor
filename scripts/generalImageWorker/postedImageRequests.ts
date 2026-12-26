import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { PAID_RESULT_DOUBT_MEASUREMENT } from '@/lib/automation/generalImage/paidResultDoubt';
import type { GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';

/**
 * The paid requests one task has posted, grouped by the caller's run id (`''` when an older caller omits one), each as a
 * SHA-256 of what decides its picture in the final body. It lives with the task, clears when `advanceIntent` starts a new
 * turn, and is dropped with the task; the picture and the words are never kept.
 */
export type PostedImageRequests = Map<string, Set<string>>;

/** Allowed run id token on the wire (`Accept: application/json; run=<id>`): safe HTTP token, bounded length. */
export const GENERAL_IMAGE_RUN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Reads `repeats=refused`, `run=<id>` and `doubts=shown` from the `application/json` entry of an Accept header. */
export function parseImageRepeatAccept(accept: string | undefined): Readonly<{ refuseRepeat: boolean; run: string; showDoubts?: true }> {
  if (!accept) return { refuseRepeat: false, run: '' };
  let refuseRepeat = false;
  let run = '';
  let showDoubts = false;
  for (const part of accept.split(',')) {
    const [media, ...params] = part.split(';');
    if (media?.trim().toLowerCase() !== 'application/json') continue;
    for (const param of params) {
      const eq = param.indexOf('=');
      if (eq < 0) continue;
      const name = param.slice(0, eq).trim().toLowerCase();
      const value = param.slice(eq + 1).trim();
      if (name === 'repeats' && value === 'refused') refuseRepeat = true;
      else if (name === 'doubts' && value === 'shown') showDoubts = true;
      else if (name === 'run' && !run && GENERAL_IMAGE_RUN_ID_PATTERN.test(value)) run = value;
    }
  }
  return { refuseRepeat, run, ...(showDoubts ? { showDoubts } : {}) };
}

const context = new AsyncLocalStorage<Readonly<{ posted: PostedImageRequests; refuseRepeat: boolean; run: string; showDoubts: boolean }>>();

/**
 * Whether the page that asked shows a doubted picture beside its doubt (`doubts=shown`, `PaidCarrierComposition.showDoubts`);
 * false for every other caller. Read it before the reply is awaited: raster work may run outside the dispatch's own context.
 */
export const paidDoubtsShown = (): boolean => context.getStore()?.showDoubts === true;
/** Whether this picture comes with a doubt for its page to show. */
export const comesWithDoubt = ({ measurements }: Pick<GeneralImageServiceResult, 'measurements'>): boolean => Boolean(measurements[PAID_RESULT_DOUBT_MEASUREMENT]);

/**
 * Runs one image-service dispatch that remembers what it posts in `run`. With `refuseRepeat` (an automatic second try,
 * never a person's own Try Again) a request for a picture already posted in that run is refused before it is sent. An
 * ordinary call or automatic retry is always sent and never clears any run's memory: a new run begins only when the caller
 * advances the turn (`advanceIntent`) or names a new `run` (Try Again). A nested dispatch shows doubts as the outer one does.
 */
export function withPostedImageRequests<T>(posted: PostedImageRequests, refuseRepeat: boolean, dispatch: () => Promise<T>, run = '', showDoubts = paidDoubtsShown()): Promise<T> {
  return context.run({ posted, refuseRepeat, run, showDoubts }, dispatch);
}

/**
 * OpenAI form fields that say how the reply is delivered, not what it shows, so two requests that differ only here buy the
 * same picture: `stream` sends the reply as events, `partial_images` adds previews of the same final picture. Every other
 * field is hashed. Gemini's body is hashed whole: nothing in it changes only the delivery from one call to the next.
 */
const DELIVERY_ONLY_FORM_FIELDS: ReadonlySet<string> = new Set(['stream', 'partial_images']);

/** The form's parts rather than its encoded bytes: the multipart boundary is random. */
async function bodyHash(recipient: string, body: string | FormData): Promise<string> {
  const hash = createHash('sha256').update(recipient);
  for (const [name, value] of typeof body === 'string' ? [['body', body] as const] : body.entries()) {
    if (typeof body !== 'string' && DELIVERY_ONLY_FORM_FIELDS.has(name)) continue;
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(await value.arrayBuffer());
    hash.update(`\n${JSON.stringify(name)} ${bytes.byteLength}\n`).update(bytes);
  }
  return hash.digest('hex');
}

/**
 * An adapter calls this with its final body, after every fallback and before it records its disclosure, and calls the
 * returned function right before the provider fetch. A no-op outside withPostedImageRequests.
 */
export async function admitImageRequest(recipient: string, body: string | FormData): Promise<() => void> {
  const dispatch = context.getStore();
  if (!dispatch) return () => undefined;
  const { posted, refuseRepeat, run } = dispatch;
  const hash = await bodyHash(recipient, body);
  if (refuseRepeat && posted.get(run)?.has(hash)) throw new ImageServiceFailure('input', 'notSent', undefined, undefined, 'repeated-request');
  return () => {
    let seen = posted.get(run);
    if (!seen) {
      seen = new Set();
      posted.set(run, seen);
    }
    seen.add(hash);
  };
}
