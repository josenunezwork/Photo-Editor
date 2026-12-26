// One press of Send pays for one call. These hold it to that: nothing leaves without the person's yes for this photo and
// these words, the most the call may cost is held back before it, and a call that failed is not made again. The provider
// is a stand-in that records the request, so nothing is sent.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import jpeg from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import { directPictureHoldMicros, directPictureWords, type DirectPictureWholePhoto } from '@/lib/automation/generalImage/directPicture';
import { DIRECT_PICTURE_VERSION, directPicturePlace, type DirectPictureRequest, type DirectPictureYes } from '@/lib/automation/generalImage/directPictureProtocol';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';
import { canvasTable } from '@/lib/automation/generalImage/paidImagePlan';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { createAnsweredModelGuard } from './answeredModel';
import { createDirectPictureRoutes } from './directPictureRoute';
import { createGeminiDirectPicture } from './geminiDirectPicture';
import { geminiFrameLocation } from './geminiEditInput';
import { createGeminiFrameMapping, prepareGeminiFullFrame } from './geminiFrameMapping';
import { createGeminiInteractions } from './geminiImageService';
import { geminiDirectPictureCostBound } from './imagePrices';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { createPaidImageCallRunner } from './paidImageCall';

const MODEL = 'gemini-nano-banana-3', words = 'take the ball off the table';
const size = { width: 292, height: 219 }, canvas = { width: 2336, height: 1752 };
const room = (x: number, y: number): readonly number[] => [110 + (x * 7 + y * 3) % 40, 90 + (x + y * 5) % 30, 70 + x % 20, 255];
const inBall = (x: number, y: number) => (x - 150) ** 2 + (y - 110) ** 2 < 28 ** 2;
function paint(colour: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y += 1) for (let x = 0; x < size.width; x += 1) data.set(colour(x, y), (y * size.width + x) * 4);
  return data;
}
const asset = (id: string, data: Uint8Array): GeneralImageAsset => ({ id, name: id, role: 'source', ...encodeGeneralImagePixels(size.width, size.height, data)! });
const photo = asset('source', paint((x, y) => (inBall(x, y) ? [230, 40, 30, 255] : room(x, y))));
const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const digestPhoto = (value: GeneralImageAsset) => sha256(decodeGeneralImagePixels(value)!);

/** What the measured call of 25 December reported, 5.45 cents. */
const usage = { total_input_tokens: 1126, total_output_tokens: 1680, total_thought_tokens: 321, total_tokens: 3127,
  input_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 6 }], output_tokens_by_modality: [{ modality: 'image', tokens: 1680 }] };
const picture = () => {
  const drawn = prepareGeminiFullFrame(paint(room), createGeminiFrameMapping(size.width, size.height, canvas.width, canvas.height)!);
  const data = jpeg.encode({ ...canvas, data: drawn }, 95).data.toString('base64');
  return Response.json({ status: 'completed', model: MODEL, usage, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data }] }] });
};
const broken = () => Response.json({ error: { message: 'Try later.' } }, { status: 500 });

function engine(reply: () => Response | Promise<Response> = broken, wholePhoto?: DirectPictureWholePhoto) {
  const ledger = createInMemoryImageReservationLedger();
  const heldWhenSent: number[] = [], freeSlot = vi.fn();
  const fetcher = vi.fn<typeof fetch>(async () => { heldWhenSent.push(ledger.assignmentSnapshot('ask').heldMicros); return reply(); });
  const imageService = { provider: 'gemini', model: MODEL, maxCostMicrosPerCall: 1_500_000, executionRevision: 'fixture' };
  const routes = createDirectPictureRoutes({
    ledger: () => ledger, calls: createPaidImageCallRunner(() => ledger), status: async () => ({ imageService }), slot: async () => freeSlot, digestPhoto, yesLastsMs: 60_000, taken: () => false,
    directPicture: createGeminiDirectPicture({ google: createGeminiInteractions('fixture', fetcher), answered: createAnsweredModelGuard() }), ...(wholePhoto ? { wholePhoto } : {}),
  });
  const agree = (extra: Partial<DirectPictureYes> = {}) => routes.agree({
    version: DIRECT_PICTURE_VERSION, taskId: 'task', press: 'send', share: 'whole-photo', photoSha256: digestPhoto(photo), wordsSha256: sha256(words), ...extra,
  }).status;
  const request = (extra: Partial<DirectPictureRequest> = {}) => ({
    version: DIRECT_PICTURE_VERSION, taskId: 'task', assignmentId: 'ask', assignmentAllowanceMicros: 2_000_000, words, share: 'whole-photo', source: photo, mark: null, markPoints: false,
    maxCostMicros: directPictureHoldMicros(words), imageService, ...extra,
  });
  const call = (extra: Partial<DirectPictureRequest> = {}) => routes.call(request(extra), new AbortController().signal, () => undefined);
  return { agree, call, fetcher, freeSlot, heldWhenSent, ledger, request, routes };
}

describe('a direct picture leaves only on the person’s yes', () => {
  it('sends nothing without a press, and one call for one press', async () => {
    const { agree, call, fetcher } = engine();
    expect((await call()).status).toBe(409);
    expect(fetcher).not.toHaveBeenCalled();
    expect(agree()).toBe(200);
    // It failed at the provider: that is told, and neither it nor a second request goes out on the same press.
    expect(await call()).toMatchObject({ status: 422, body: { dispatch: 'sent' } });
    expect((await call()).status).toBe(409);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    ['another photo', { source: asset('source', paint(room)) }],
    ['other words', { words: 'take the table away' }],
    ['more of the photo', { share: 'marked-part' }],
    ['another task', { taskId: 'other' }],
  ] as const)('does not take a yes for %s', async (_, other) => {
    const { agree, call, fetcher } = engine();
    expect(agree()).toBe(200);
    expect((await call(other)).status).toBe(409);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['with-send', 'send', 'whole-photo', 200], ['with-send', 'send', 'marked-part', 200],
    ['own-click', 'send', 'whole-photo', 409], ['own-click', 'send', 'marked-part', 200], ['own-click', 'whole-photo-button', 'whole-photo', 200],
  ] as const)('rule %s: a press of %s for %s answers %i', async (rule, press, share, status) => {
    const { agree, call, fetcher } = engine(broken, rule);
    expect(agree({ press, share })).toBe(status);
    await call({ share });
    expect(fetcher).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});

describe('what a direct picture may cost', () => {
  it('holds the most it may cost before the call, books what Google reports, and changes nothing but the ball', async () => {
    const { agree, call, heldWhenSent, ledger } = engine(picture);
    agree();
    const reply = await call();
    if (!('result' in reply)) throw new Error(JSON.stringify(reply));
    expect(heldWhenSent).toEqual([directPictureHoldMicros(words)]);
    expect(ledger.assignmentSnapshot('ask')).toMatchObject({ settledMicros: 54_497, heldMicros: 0 });
    const { width, height } = reply.result.pixels, place = directPicturePlace(reply.result, photo)!;
    const laid = decodeGeneralImagePixels(reply.result.pixels)!;
    for (let y = 0; y < size.height; y += 1) for (let x = 0; x < size.width; x += 1) {
      const column = x - place.left, row = y - place.top;
      const shows = column >= 0 && row >= 0 && column < width && row < height ? laid[(row * width + column) * 4 + 3]! : 0;
      if (inBall(x, y)) expect(shows).toBe(255);
      else if ((x - 150) ** 2 + (y - 110) ** 2 > 60 ** 2) expect(shows).toBe(0);
    }
  });

  it('books what a call stopped on its way costs, and gives its place back at the stop', async () => {
    let answer: (reply: Response) => void = () => undefined;
    const { agree, fetcher, freeSlot, ledger, request, routes } = engine(() => new Promise(resolve => { answer = resolve; }));
    agree();
    const stop = new AbortController(), operation = { taskId: null, settle: vi.fn() };
    const served = routes.serve('/v1/direct-picture', request(), { operation, signal: stop.signal, live: () => !stop.signal.aborted, setDeadline: () => undefined, send: () => undefined, sendPicture: async () => undefined });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect(freeSlot).not.toHaveBeenCalled();
    stop.abort();
    expect(freeSlot).toHaveBeenCalled();
    expect(operation).toMatchObject({ taskId: 'task', detachedPaidSettlement: true });
    expect(operation.settle).toHaveBeenCalledOnce();
    expect(ledger.assignmentSnapshot('ask')).toMatchObject({ settledMicros: 0, heldMicros: directPictureHoldMicros(words) });
    answer(picture());
    expect(await served).toBe(true);
    expect(ledger.assignmentSnapshot('ask')).toMatchObject({ settledMicros: 54_497, heldMicros: 0 });
  });

  it('names a refusal of the account, which every further call would meet, apart from a service that is only busy', async () => {
    const answer = async (code: string) => {
      const { agree, call } = engine(() => Response.json({ error: { code, message: 'No.' } }, { status: 429 }));
      agree();
      return (await call() as { body: object }).body;
    };
    expect(await answer('quota_exceeded')).toMatchObject({ kind: 'rate', dispatch: 'sent', imageProviderRefusal: { provider: 'gemini', reason: 'quota' }, receipt: { costStatus: 'upper-bound' } });
    expect(await answer('rate_limited')).not.toHaveProperty('imageProviderRefusal');
  });

  it('sends nothing when the limit does not cover the hold', async () => {
    const { agree, call, fetcher } = engine();
    agree();
    expect(await call({ assignmentAllowanceMicros: directPictureHoldMicros(words) - 1 })).toMatchObject({ status: 422, body: { kind: 'billing', dispatch: 'notSent' } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('never holds less than Google may bill, for every picture size, place and length of words', () => {
    const boxes = [0, 40, 80].flatMap(x => [0, 40, 80].map(y => ({ x, y, width: 20, height: 20 })));
    const places = [null, ...[...new Set(boxes.map(box => geminiFrameLocation(box, 100, 100)))].map(part => ({ part, y: 1000, x: 1000 }))];
    const most = GENERAL_IMAGE_LIMITS.maxGoalCharacters;
    for (const said of ['hi', words, 'a'.repeat(most), 'é'.repeat(most), '家'.repeat(most)]) {
      const hold = directPictureHoldMicros(said);
      const bounds = canvasTable(MODEL).twoK.flatMap(({ width, height }) => places.flatMap(place => (['whole-photo', 'marked-part'] as const).map(share =>
        geminiDirectPictureCostBound(MODEL, width, height, Buffer.byteLength(directPictureWords(said, place, share), 'utf8'))!)));
      expect(hold).toBeGreaterThanOrEqual(Math.max(...bounds));
      // Nor much more, or the card would ask for a limit nobody needs.
      expect(hold - Math.max(...bounds)).toBeLessThan(15_000);
    }
  });
});
