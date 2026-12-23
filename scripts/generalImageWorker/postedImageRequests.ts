import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { ImageServiceFailure } from './imageServiceFailure';

/**
 * The paid requests one task has posted, each as a SHA-256 of what decides its picture in the final body. It lives with the
 * task and is dropped with it; the picture and the words are never kept.
 */
export type PostedImageRequests = Set<string>;

const context = new AsyncLocalStorage<Readonly<{ posted: PostedImageRequests; refuseRepeat: boolean }>>();

/**
 * Runs one image-service dispatch that remembers what it posts. With `refuseRepeat` (an automatic second try, never a
 * person's own Try Again) a request for a picture the task has already asked for is refused before it is sent. An ordinary
 * call that repeats one starts the memory over: the person asked for it anew, so its own second try may repeat too.
 */
export function withPostedImageRequests<T>(posted: PostedImageRequests, refuseRepeat: boolean, dispatch: () => Promise<T>): Promise<T> {
  return context.run({ posted, refuseRepeat }, dispatch);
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
  const { posted, refuseRepeat } = dispatch;
  const hash = await bodyHash(recipient, body);
  if (refuseRepeat && posted.has(hash)) throw new ImageServiceFailure('input', 'notSent', undefined, undefined, 'repeated-request');
  return () => {
    if (posted.has(hash)) posted.clear();
    posted.add(hash);
  };
}
