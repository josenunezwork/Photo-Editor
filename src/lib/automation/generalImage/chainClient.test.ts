import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NoAnswer, NotSent, type ModelAsk, type PaintAsk, type Pixels } from '@/lib/automation/askChain/types';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { setEngineLinkGiver } from '@/lib/shell/engineOffer';
import { chainCan, engineAsk, enginePaint, packedHole, paintKey, unpackedHole } from './chainClient';
import { bytesToBase64 } from './pixels';

const on = new AbortController().signal, W = 24, H = 16;
const pixels = (width = W, height = H): Pixels => ({ width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, k) => (k % 4 === 3 ? 255 : k % 251)) });
const patchOf = ({ data, height, width }: Pixels): string => bytesToBase64(encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data) }));
const paintAsk: PaintAsk = { part: pixels(), hole: Uint8Array.from({ length: W * H }, (_, p) => (p % 5 === 0 ? 1 : 0)), words: 'Take it away.', shape: '3:2', attempt: 1 };
const asked: ModelAsk = { for: 'steer', model: 'small', page: 'You steer.', words: 'What next?', pictures: [pixels()] };
const done = { patch: patchOf(pixels()), placed: 'known', shift: 0.4, usd: 0.03, isNew: true };

type Answer = readonly [number, unknown] | 'cut';
/** A made-up engine: what it answers in turn to each way of asking. The last answer stays. */
function engine(answers: Readonly<Record<string, readonly Answer[]>>): { readonly calls: { readonly what: string; readonly body: unknown }[] } {
  const calls: { what: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', (url: string, { body, method, signal }: { body?: string; method: string; signal: AbortSignal }) => {
    signal.throwIfAborted();
    const what = `${method} ${new URL(url).pathname.replace(/[0-9a-f]{64}$/u, 'key')}`, before = calls.filter((one) => one.what === what).length, answer = answers[what]?.[Math.min(before, answers[what].length - 1)] ?? 'cut';
    calls.push({ what, body: body ? JSON.parse(body) as unknown : null });
    return answer === 'cut' ? Promise.reject(new TypeError('fetch failed')) : Promise.resolve(new Response(JSON.stringify(answer[1]), { status: answer[0], headers: { 'Content-Type': 'application/json' } }));
  });
  return { calls };
}
/** To its end, without the time it waits. */
async function over<T>(work: Promise<T>): Promise<T> {
  let isOver = false;
  const end = (): void => { isOver = true; };
  work.then(end, end);
  while (!isOver) await vi.advanceTimersByTimeAsync(500);
  return work;
}
const POST = 'POST /v1/chain/paint', GET = 'GET /v1/chain/paint/key';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); setEngineLinkGiver(() => Promise.resolve(`http://127.0.0.1:48732#${'a'.repeat(64)}`)); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setEngineLinkGiver(null); });

it('packs a hole and gives it back', () => {
  expect(unpackedHole(packedHole(paintAsk.hole), W * H)).toEqual(paintAsk.hole);
  expect(unpackedHole(packedHole(paintAsk.hole), W * H + 8)).toBeNull();
});

it('without an engine it says so and nothing can be asked', async () => {
  setEngineLinkGiver(null);
  expect(await chainCan()).toMatchObject({ ask: false, paint: false, say: expect.stringContaining('not running') as string });
  await expect(engineAsk(asked, on)).rejects.toBeInstanceOf(NoAnswer);
  await expect(enginePaint(paintAsk, on)).rejects.toBeInstanceOf(NoAnswer);
  setEngineLinkGiver(() => Promise.resolve(`http://127.0.0.1:48732#${'a'.repeat(64)}`));
  engine({});
  expect(await chainCan()).toMatchObject({ ask: false, paint: false });
});

it('sends its pictures as JPEG, and passes on what the engine says is missing', async () => {
  const { calls } = engine({ 'POST /v1/chain/ask': [[200, { text: 'Cut it out.', usd: 0.001, ms: 900 }], [409, { say: 'The claude command is not signed in.' }]] });
  expect(await engineAsk(asked, on)).toEqual({ text: 'Cut it out.', usd: 0.001, ms: 900 });
  const { pictures } = calls[0]!.body as { pictures: { jpeg: string }[] };
  expect(atob(pictures[0]!.jpeg).slice(0, 2)).toBe('\xff\xd8');
  const no = await engineAsk(asked, on).catch((error: unknown) => error);
  expect(no).toBeInstanceOf(NoAnswer);
  expect(no).toMatchObject({ message: 'The claude command is not signed in.' });
});

it('says that nothing was sent when the engine is busy, so that the same may be asked again', async () => {
  engine({ 'POST /v1/chain/ask': [[429, { code: 'busy' }]], [POST]: [[429, { code: 'busy' }]] });
  await expect(over(engineAsk(asked, on))).rejects.toBeInstanceOf(NotSent);
  await expect(over(enginePaint(paintAsk, on))).rejects.toBeInstanceOf(NotSent);
});

it('asks for the picture by its key until it is there', async () => {
  const { calls } = engine({ [POST]: [[202, {}]], [GET]: [[202, {}], [202, {}], [200, done]] });
  expect(await over(enginePaint(paintAsk, on))).toEqual({ patch: pixels(), placed: 'known', shift: 0.4, usd: 0.03, isNew: true });
  expect(calls.map(({ what }) => what)).toEqual([POST, GET, GET, GET]);
});

it('after a cut connection it goes on asking for the key and never sends a second time', async () => {
  const { calls } = engine({ [POST]: ['cut'], [GET]: [[404, {}], 'cut', [202, {}], 'cut', [200, done]] });
  expect(await over(enginePaint(paintAsk, on))).toMatchObject({ usd: 0.03 });
  expect(calls.filter(({ what }) => what === POST)).toHaveLength(1);
});

it('gives up in words when the question never arrived, and when the engine is gone', async () => {
  engine({ [POST]: ['cut'], [GET]: [[404, {}]] });
  await expect(over(enginePaint(paintAsk, on))).rejects.toSatisfy((error: Error) => error instanceof NotSent && error.message.includes('Nothing was sent.'));
  const { calls } = engine({ [POST]: [[202, {}]], [GET]: ['cut'] });
  await expect(over(enginePaint(paintAsk, on))).rejects.toBeInstanceOf(NoAnswer);
  expect(calls.filter(({ what }) => what === POST)).toHaveLength(1);
});

it('tells a refusal from a picture that cannot be used, with what either cost', async () => {
  engine({ [POST]: [[202, {}]], [GET]: [[409, { say: 'The model gave no picture.', usd: 0.02 }]] });
  const no = await over(enginePaint(paintAsk, on)).catch((error: unknown) => error);
  expect(no).toBeInstanceOf(NoAnswer);
  expect(no).toMatchObject({ message: 'The model gave no picture.', usd: 0.02 });
  engine({ [POST]: [[202, {}]], [GET]: [[409, { say: 'The reply is blank.', usd: 0.03, unusable: true }]] });
  const blank = await over(enginePaint(paintAsk, on)).catch((error: unknown) => error);
  expect(blank).not.toBeInstanceOf(NoAnswer);
  expect(blank).toMatchObject({ message: 'The reply is blank.', usd: 0.03 });
  engine({ [POST]: [[202, {}]], [GET]: [[200, { ...done, patch: patchOf(pixels(W, H + 1)) }]] });
  await expect(over(enginePaint(paintAsk, on))).rejects.toMatchObject({ usd: 0.03 });
});

it('says of every refusal whether it cost something, and takes a paid picture in which nothing is as it was', async () => {
  const costs = async (): Promise<unknown> => over(enginePaint(paintAsk, on)).then(() => 'came', (error: { usd?: number; isLost?: boolean }) => [error.usd ?? 'nobody knows', error.isLost === true]);
  const refusedAtTheDoor = engine({ [POST]: [[409, { say: 'There is no key.' }]] });
  expect([await costs(), refusedAtTheDoor.calls.length]).toEqual([[0, false], 1]);
  engine({ [POST]: [[202, {}]], [GET]: [[409, { say: 'Its reply is gone.', usd: 0, lost: true }]] });
  expect(await costs()).toEqual([0, true]);
  engine({ [POST]: [[202, {}]], [GET]: ['cut'] });
  expect(await costs()).toEqual(['nobody knows', false]);
  setEngineLinkGiver(() => Promise.resolve(null));
  expect(await costs()).toEqual([0, false]);
  setEngineLinkGiver(() => Promise.resolve(`http://127.0.0.1:48732#${'a'.repeat(64)}`));
  const stopped = new AbortController(), { calls } = engine({ [POST]: [[202, {}]] });
  stopped.abort(new Error('Stop'));
  await expect(enginePaint(paintAsk, stopped.signal)).rejects.toMatchObject({ usd: 0 });
  expect(calls).toHaveLength(0);
  engine({ [POST]: [[202, {}]], [GET]: [[200, { ...done, placed: 'other' }]] });
  expect(await costs()).toBe('came');
});

it('Stop ends the waiting at once', async () => {
  engine({ [POST]: [[202, {}]], [GET]: [[202, {}]] });
  const stop = new AbortController(), painting = enginePaint(paintAsk, stop.signal);
  painting.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(2000);
  stop.abort(new Error('Stop'));
  await expect(over(painting)).rejects.toThrow('Stop');
});

it('gives the same question the same key, and another attempt another one', async () => {
  const key = await paintKey(paintAsk);
  expect(await paintKey({ ...paintAsk, hole: paintAsk.hole.map((is) => is * 9), keep: new Uint8Array(W * H) })).toBe(key);
  expect(await paintKey({ ...paintAsk, attempt: 2 })).not.toBe(key);
});

it('hears over the link that Google refused, and that a price is only a guess', async () => {
  engine({ [POST]: [[202, {}]], [GET]: [[409, { say: 'Google draws no more pictures for now.', usd: 0, refusal: true }], [409, { say: 'No answer came from Google.', usd: 0.04, guess: true }]] });
  expect(await over(enginePaint(paintAsk, on)).catch((error: unknown) => error)).toMatchObject({ message: 'Google draws no more pictures for now.', usd: 0, isRefusal: true });
  const guess: unknown = await over(enginePaint({ ...paintAsk, attempt: 2 }, on)).catch((error: unknown) => error);
  expect(guess).toMatchObject({ usd: 0.04, isGuess: true });
  expect(guess).not.toHaveProperty('isRefusal');
});

it('hears over the link that the same question may be answered the next time, and that an answer was too long, so that the desk goes on after either', async () => {
  engine({ 'POST /v1/chain/ask': [[409, { say: 'Claude gave no whole answer.', usd: 0.01, passing: true }], [409, { say: 'Claude gave no whole answer.', usd: 0.02, cut: true }], [409, { say: 'The claude command is not signed in.' }]] });
  const ends = async (): Promise<unknown> => engineAsk({ ...asked, for: 'desk' }, on).then(() => null, ({ isCut, isPassing, usd }: { isCut?: true; isPassing?: true; usd?: number }) => ({ isCut, isPassing, usd }));
  expect(await ends()).toMatchObject({ isPassing: true, usd: 0.01, isCut: undefined });
  expect(await ends()).toMatchObject({ isCut: true, usd: 0.02, isPassing: undefined });
  expect(await ends()).toMatchObject({ isCut: undefined, isPassing: undefined });
});
