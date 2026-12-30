import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { PAID_RESULT_DOUBT_MEASUREMENT } from '@/lib/automation/generalImage/paidResultDoubt';
import type { GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';

export type PostedImageRequests = Map<string, Set<string>>;

export const GENERAL_IMAGE_RUN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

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

// Read before awaiting the reply: raster work may run outside this dispatch's AsyncLocalStorage context.
export const paidDoubtsShown = (): boolean => context.getStore()?.showDoubts === true;
export const comesWithDoubt = ({ measurements }: Pick<GeneralImageServiceResult, 'measurements'>): boolean => Boolean(measurements[PAID_RESULT_DOUBT_MEASUREMENT]);

export function withPostedImageRequests<T>(posted: PostedImageRequests, refuseRepeat: boolean, dispatch: () => Promise<T>, run = '', showDoubts = paidDoubtsShown()): Promise<T> {
  return context.run({ posted, refuseRepeat, run, showDoubts }, dispatch);
}

const DELIVERY_ONLY_FORM_FIELDS: ReadonlySet<string> = new Set(['stream', 'partial_images']);

// Hash the FormData parts rather than encoded bytes because the multipart boundary is random on every serialization.
async function bodyHash(recipient: string, body: string | FormData): Promise<string> {
  const hash = createHash('sha256').update(recipient);
  for (const [name, value] of typeof body === 'string' ? [['body', body] as const] : body.entries()) {
    if (typeof body !== 'string' && DELIVERY_ONLY_FORM_FIELDS.has(name)) continue;
    const bytes = typeof value === 'string' ? Buffer.from(value) : Buffer.from(await value.arrayBuffer());
    hash.update(`\n${JSON.stringify(name)} ${bytes.byteLength}\n`).update(bytes);
  }
  return hash.digest('hex');
}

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
