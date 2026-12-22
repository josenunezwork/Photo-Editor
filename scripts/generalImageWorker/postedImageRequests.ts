import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { ImageServiceFailure } from './imageServiceFailure';

/**
 * The last paid request each edit of one task posted, as a SHA-256 of the final body. It lives with the task and is dropped
 * with it; the picture and the words are never kept.
 */
export type PostedImageRequests = Map<string, string>;

const context = new AsyncLocalStorage<Readonly<{ posted: PostedImageRequests; edit: string; refuseRepeat: boolean }>>();

/**
 * Runs one image-service dispatch that remembers what it posts under `edit`. With `refuseRepeat` (an automatic second try,
 * never a person's own Try Again) a body equal to the last one posted for that edit is refused before it is sent.
 */
export function withPostedImageRequests<T>(posted: PostedImageRequests, edit: string, refuseRepeat: boolean, dispatch: () => Promise<T>): Promise<T> {
  return context.run({ posted, edit, refuseRepeat }, dispatch);
}

/** The form's parts rather than its encoded bytes: the multipart boundary is random. */
async function bodyHash(recipient: string, body: string | FormData): Promise<string> {
  const hash = createHash('sha256').update(recipient);
  for (const [name, value] of typeof body === 'string' ? [['body', body] as const] : body.entries()) {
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
  const { posted, edit, refuseRepeat } = dispatch;
  const hash = await bodyHash(recipient, body);
  if (refuseRepeat && posted.get(edit) === hash) throw new ImageServiceFailure('input', 'notSent', undefined, undefined, 'repeated-request');
  return () => { posted.set(edit, hash); };
}
