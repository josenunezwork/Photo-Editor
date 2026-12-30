/**
 * The page's side of a job in steps: its questions go to the local engine, which alone holds the keys. A picture question is
 * sent once and then only asked for by its key, so that neither a cut connection nor a reload pays for it again.
 */
import { NoAnswer, NotSent, type ChainPorts, type Painted, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { isRecord } from '@/lib/guards';
import { engineLink } from '@/lib/shell/engineOffer';

export interface ChainCan { readonly ask: boolean; readonly paint: boolean; /** Pictures would go through the person's own Antigravity; else by the engine's key for Google. */ readonly by?: 'agy'; readonly say: string; /** Questions it takes at once; an engine that does not say takes four. */ readonly asks?: number }

const EVERY_MS = 1500, ASK_MS = 300_000, SEND_MS = 120_000, GET_MS = 60_000;
/** So long nothing may be heard of the engine before the page gives up waiting. The engine goes on. */
const SILENT_MS = 60_000;
/** The question may still be on its way into the engine's books when its connection was cut. */
const MOST_UNKNOWN = 3;
const NOT_RUNNING = 'The engine is not running, so no model can be asked. Start it and try again.';

/** The name of a picture question, here and in the engine's journal (`keyOf` in chainPaint.ts, byte for byte). Without `keep`: the model never sees that. */
export function paintKey({ attempt, hole, others = [], part, shape, whole, words }: PaintAsk): Promise<string> {
  const head = new TextEncoder().encode(JSON.stringify(['chain-paint-1', part.width, part.height, words, shape, attempt, ...(whole ? ['whole', others.map(({ height, width }) => [width, height])] : [])]));
  const all = new Uint8Array(others.reduce((sum, { data }) => sum + data.length, head.length + part.data.length + hole.length));
  all.set(head);
  all.set(part.data, head.length);
  all.set(hole.map((is) => (is ? 1 : 0)), head.length + part.data.length);
  let at = head.length + part.data.length + hole.length;
  for (const { data } of others) { all.set(data, at); at += data.length; }
  return sha256Bytes(all);
}
/** One bit per pixel, the lowest first. */
export function packedHole(hole: Uint8Array): Uint8Array {
  const bits = new Uint8Array(Math.ceil(hole.length / 8));
  hole.forEach((is, p) => { if (is) bits[p >> 3]! |= 1 << (p & 7); });
  return bits;
}
export function unpackedHole(bits: Uint8Array, pixels: number): Uint8Array | null {
  return bits.length === Math.ceil(pixels / 8) ? Uint8Array.from({ length: pixels }, (_, p) => (bits[p >> 3]! >> (p & 7)) & 1) : null;
}

/** Nothing was sent, and it cost nothing. */
const free = (say: string): NoAnswer => Object.assign(new NoAnswer(say), { usd: 0 });
async function gateway() {
  // Looked up for every question: the engine may have been started anew since, with another link.
  const link = await engineLink();
  if (link === null) throw free(NOT_RUNNING);
  return (await import('./client')).createGeneralImageWorkerTransport(link).request;
}
/** Null: the engine did not answer at all. */
const statusOf = (error: unknown): number | null => (isRecord(error) && typeof error.status === 'number' ? error.status : null);
/** The engine's refusal as the conductor knows it. What came back but could not be used is an ordinary error: another try may do. */
function told(error: unknown): Error {
  const { cut, guess, lost, passing, refusal, say, unusable, usd } = isRecord(error) ? error : {}, status = statusOf(error);
  const words = typeof say === 'string' && say ? say : status === 429 ? 'The engine is busy. Try again in a moment.' : status === 404 ? 'This engine is too old for jobs in steps. Restart it.' : 'The engine did not take the question.';
  return Object.assign(status === 429 ? new NotSent(words) : unusable === true || status === 400 ? new Error(words) : new NoAnswer(words), { ...(typeof usd === 'number' ? { usd } : {}), ...(lost === true ? { isLost: true } : {}), /* The answer was too long; or the same question may be answered the next time. */ ...(cut === true ? { isCut: true } : {}), ...(passing === true ? { isPassing: true } : {}), ...(refusal === true ? { isRefusal: true } : {}), ...(guess === true ? { isGuess: true } : {}) });
}
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const stop = (): void => { clearTimeout(timer); fail(signal.reason as Error); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  });
}
const viewOf = ({ data }: Pixels): Uint8Array<ArrayBuffer> => new Uint8Array(data.buffer, data.byteOffset, data.length);

export async function chainCan(signal: AbortSignal = new AbortController().signal): Promise<ChainCan> {
  try {
    const got = await (await gateway())('chain/can', null, signal, GET_MS);
    if (isRecord(got) && typeof got.ask === 'boolean' && typeof got.paint === 'boolean' && typeof got.say === 'string') return { ask: got.ask, paint: got.paint, ...(got.by === 'agy' ? { by: got.by } : {}), say: got.say, ...(typeof got.asks === 'number' && got.asks >= 1 ? { asks: Math.floor(got.asks) } : {}) };
    return { ask: false, paint: false, say: 'The engine gave no answer that can be read. Restart it.' };
  } catch (error) {
    signal.throwIfAborted();
    return { ask: false, paint: false, say: statusOf(error) === null ? NOT_RUNNING : told(error).message };
  }
}

export const engineAsk: ChainPorts['ask'] = async ({ for: what, model, page, pictures, words }, signal) => {
  signal.throwIfAborted();
  const request = await gateway(), [{ encodePixelsToBlob }, { bytesToBase64 }] = await Promise.all([import('@/lib/export/exportFormats'), import('./pixels')]), jpegs: { jpeg: string }[] = [];
  for (const one of pictures) {
    const blob = await encodePixelsToBlob({ width: one.width, height: one.height, data: viewOf(one) }, { format: 'jpeg', quality: 0.9 }, false, signal);
    jpegs.push({ jpeg: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) });
  }
  let got: unknown;
  try { got = await request('chain/ask', { for: what, model, page, words, pictures: jpegs }, signal, ASK_MS); } catch (error) {
    signal.throwIfAborted();
    throw statusOf(error) === null ? Object.assign(new NoAnswer('The connection to the engine broke before the answer was there.', { cause: error }), { isPassing: true }) : told(error);
  }
  if (!isRecord(got) || typeof got.text !== 'string' || typeof got.usd !== 'number' || typeof got.ms !== 'number') throw new NoAnswer('The engine gave no answer that can be read.');
  return { text: got.text, usd: got.usd, ms: got.ms };
};

async function painted(got: Readonly<Record<string, unknown>>, { asDrawn, part }: PaintAsk): Promise<Painted> {
  const { guess, isNew, patch, placed, shift, usd } = got, cost = typeof usd === 'number' ? { usd } : {};
  try {
    if (typeof patch !== 'string' || typeof shift !== 'number' || typeof usd !== 'number' || typeof isNew !== 'boolean' || (placed !== 'known' && placed !== 'unknown' && placed !== 'other')) throw new Error('fields');
    const { data, height, width } = await (await import('@/lib/image/pngDecoder')).decodePngPixels(Uint8Array.from(atob(patch), (one) => one.charCodeAt(0)));
    if (!asDrawn && (width !== part.width || height !== part.height)) throw new Error('size');
    return { patch: { width, height, data: new Uint8ClampedArray(data) }, placed, shift, usd, isNew, ...(guess === true ? { isGuess: true } : {}) };
  } catch (error) { throw Object.assign(new Error('The picture the engine gave back cannot be read.', { cause: error }), cost); }
}

export const enginePaint: NonNullable<ChainPorts['paint']> = async (ask, signal) => {
  const isStopped = (): void => { if (signal.aborted) throw free('Stopped before it was sent.'); };
  isStopped();
  const request = await gateway(), [{ encodeRgba8PngFastBytes }, { bytesToBase64 }] = await Promise.all([import('@/lib/export/pngWriter'), import('./pixels')]);
  const { asDrawn, attempt, by, hole, keep, others = [], part, shape, whole, words } = ask, key = await paintKey(ask), png = (one: PaintAsk['part']): string => bytesToBase64(encodeRgba8PngFastBytes({ width: one.width, height: one.height, data: viewOf(one) }));
  const body = { part: png(part), ...(whole ? { whole, others: others.map(png) } : {}), hole: bytesToBase64(packedHole(hole)), ...(keep ? { keep: bytesToBase64(packedHole(keep)) } : {}), ...(asDrawn ? { asDrawn } : {}), ...(by ? { by } : {}), words, shape, attempt };
  isStopped();
  let isIn = true, heard = Date.now(), unknown = 0;
  try { await request('chain/paint', body, signal, SEND_MS); } catch (error) {
    signal.throwIfAborted();
    // Refused at the door: it was not begun.
    const status = statusOf(error);
    if (status !== null) throw Object.assign(told(error), status < 500 ? { usd: 0 } : {});
    // It may have arrived. Only its key tells; sending again could pay again.
    isIn = false;
  }
  for (;;) {
    let got: unknown = null;
    try {
      got = await request(`chain/paint/${key}`, null, signal, GET_MS);
      heard = Date.now();
      unknown = 0;
    } catch (error) {
      signal.throwIfAborted();
      const status = statusOf(error);
      if (status === 409) throw told(error);
      if (status === 404) {
        heard = Date.now();
        if (isIn) throw new NoAnswer('The engine does not know this picture question any more.');
        if ((unknown += 1) >= MOST_UNKNOWN) throw new NotSent('The connection to the engine broke before the picture question was there. Nothing was sent.');
      } else if (Date.now() - heard > SILENT_MS) throw new NoAnswer('The engine cannot be reached any more. If the picture was asked for, its reply is kept there and costs nothing the next time.', { cause: error });
    }
    if (isRecord(got) && 'patch' in got) return painted(got, ask);
    await wait(EVERY_MS, signal);
  }
};
