// A direct picture is made for one press of Send and never by itself: no retry, no restart and no planner makes a second
// paid call, and what the change did not touch stays the photo when it is kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directPictureHoldMicros, type DirectPicturePressed, type DirectPictureTurn } from '@/lib/automation/generalImage/directPicture';
import { GeneralImageImageServiceError, type GeneralImageImageServiceFailureKind } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageCanvasPort, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { DIRECT_PICTURE_COPY } from './directPictureCopy';
import { directPicturePressed, takeDirectPicturePress } from './directPicturePress';
import { directPictureStep } from './directPictureRun';
import { createGeneralImageFollowupController } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

const words = 'take the ball off the table', SIZE = 32;
const photo = new Uint8Array(SIZE * SIZE * 4).map((_, i) => (i % 4 === 3 ? 255 : 60 + (i * 7) % 90));
const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(SIZE, SIZE, photo)! };
/** Eight by eight pixels at 10, 12: opaque in the middle, a soft rim, and see-through in the corners. */
const part = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).map((_, i) => {
  if (i % 4 !== 3) return 200;
  const pixel = i >> 2, away = Math.max(Math.abs((pixel % 8) - 3.5), Math.abs(Math.floor(pixel / 8) - 3.5));
  return away < 2 ? 255 : away < 3 ? 120 : 0;
}) };
const place = { left: 10, top: 12 };
const PAID = { chargedMicros: 54_497, costStatus: 'actual' as const, reservedMicros: directPictureHoldMicros(words) };
const failed = (kind: GeneralImageImageServiceFailureKind) => new GeneralImageImageServiceError(kind, 'sent', undefined, undefined, PAID);

const controllers: { dispose(): void }[] = [];
afterEach(() => { for (const controller of controllers.splice(0)) controller.dispose(); });

/** `inAsk`: with Ask's own chain around it, in which one more picture is asked for. */
function task(answer: NonNullable<GeneralImageWorkerPort['directPicture']>, maxImageCostMicros = 2_000_000, inAsk = false, asset = source) {
  const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'engine', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY, layerProgram: true, directPicture: true,
    imageService: { provider: 'gemini', model: 'gemini-nano-banana-3', executionRevision: 'fixture', maxCostMicrosPerCall: 1_500_000 } };
  const agree = vi.fn<NonNullable<GeneralImageWorkerPort['agreeToDirectPicture']>>(async yes => ({ version: yes.version, taskId: yes.taskId, expiresAt: Date.now() + 60_000 }));
  const directPicture = vi.fn(answer), imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>();
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'No.', deliverBestDraft: false, summary: 'No.' }));
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue(status), propose, experiment: vi.fn(), imageEdit, cancel: vi.fn().mockResolvedValue(undefined), agreeToDirectPicture: agree, directPicture };
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const publish = vi.fn<GeneralImageCanvasPort['publish']>(async ({ form }) => ({ status: 'published', historyEntryId: 'h', layerId: 'l', form, binding: { ...binding, revision: 2 }, sourceKey: 'kept' }));
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => ({ asset, binding, sourceKey: 'k' })), publish };
  let id = 0;
  const create = () => createGeneralImageTaskController(worker, canvas, { createTaskId: () => `task-${++id}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) });
  const controller = inAsk ? createGeneralImageFollowupController(create, canvas) : create();
  controllers.push(controller);
  const start = (pressed: DirectPicturePressed, sends: Pick<DirectPictureTurn, 'share' | 'part'> = { share: 'whole-photo', part: null }) => controller.start({ goal: words, assets: [asset], binding, sourceKey: 'k', candidateCount: 1, sharePreviews: false, maxImageCostMicros,
    maxModelCostMicros: 1_500_000, directPicture: { pressed, ...sends, words, mark: null, markPoints: false } });
  return { controller, start, agree, directPicture, imageEdit, propose, publish };
}
const made = async () => ({ pixels: encodeGeneralImagePixels(part.width, part.height, part.data)!, summary: 'Laid in.', measurements: { laidInLeft: place.left, laidInTop: place.top, laidInWhole: 0 }, ...PAID });

describe('one press, one paid call', () => {
  it('makes the picture at once, with no planner, and changes only its own part of the photo', async () => {
    const { controller, start, agree, directPicture, propose } = task(made);
    await start(directPicturePressed('send'));
    const view = controller.getSnapshot(), [candidate] = view.candidates;
    expect(view).toMatchObject({ phase: 'ready', selectedCandidateId: candidate?.id });
    expect(candidate).toMatchObject({ paidPicture: true, review: 'unreviewed' });
    expect(agree).toHaveBeenCalledOnce();
    expect(agree.mock.calls[0]![0]).toMatchObject({ press: 'send', share: 'whole-photo' });
    expect(directPicture).toHaveBeenCalledOnce();
    expect(directPicture.mock.calls[0]![0]).toMatchObject({ words, maxCostMicros: directPictureHoldMicros(words) });
    expect(propose).not.toHaveBeenCalled();
    const shown = decodeGeneralImagePixels(candidate!.pixels)!;
    for (let i = 0; i < SIZE * SIZE; i += 1) {
      const x = i % SIZE - place.left, y = Math.floor(i / SIZE) - place.top;
      const share = x >= 0 && y >= 0 && x < part.width && y < part.height ? part.data[(y * part.width + x) * 4 + 3]! : 0;
      if (share === 0) expect([...shown.subarray(i * 4, i * 4 + 4)]).toEqual([...photo.subarray(i * 4, i * 4 + 4)]);
      if (share === 255) expect(shown[i * 4]).toBe(200);
    }
  });

  it.each([
    ['refused', DIRECT_PICTURE_COPY.declined, async () => { throw failed('content'); }],
    ['broken', DIRECT_PICTURE_COPY.noPicture, async () => { throw failed('invalid'); }],
    ['unchanged', DIRECT_PICTURE_COPY.unchanged, async () => ({ ...await made(), pixels: encodeGeneralImagePixels(part.width, part.height, new Uint8Array(part.data.length))! })],
  ] as const)('stops with one line and the price after a call that gave a %s picture: no second call and no planner', async (_, said, answer) => {
    const { controller, start, directPicture, imageEdit, propose } = task(answer);
    await start(directPicturePressed('send'));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', candidates: [], summary: `${said} ${DIRECT_PICTURE_COPY.cost(PAID.chargedMicros)}` });
    expect(directPicture).toHaveBeenCalledOnce();
    expect(imageEdit).not.toHaveBeenCalled();
    expect(propose).not.toHaveBeenCalled();
  });

  it.each([
    ['the engine’s own spending limit', new GeneralImageImageServiceError('billing', 'notSent'), DIRECT_PICTURE_COPY.engineLimit, { unsent: true, blocked: true }],
    ['an engine that is gone', new GeneralImageImageServiceError('unknown', 'notSent'), DIRECT_PICTURE_COPY.notSent, { unsent: true, blocked: false }],
    ['Google’s refusal of the account, without a bill', new GeneralImageImageServiceError('rate', 'sent', undefined, undefined, { ...PAID, costStatus: 'upper-bound' }, { provider: 'gemini', reason: 'quota' }),
      `${GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined({ provider: 'gemini', reason: 'quota' })} ${DIRECT_PICTURE_COPY.costUpTo(PAID.chargedMicros)}`, { unsent: false, blocked: true }],
  ] as const)('names %s, says whether the photo went, and offers no other paid way that would fail the same', async (_, error, said, none) => {
    const { controller, start, directPicture } = task(async () => { throw error; });
    await start(directPicturePressed('send'));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: said, directPictureNone: none, notice: null });
    expect(directPicture).toHaveBeenCalledOnce();
  });

  it('sends a part of the photo only when a part was cut out, and never the whole photo for one', async () => {
    const whole = { width: 200, height: 100 }, cut = (width: number, height: number) => ({ box: { x: 0, y: 0, width, height }, photo: whole });
    for (const part of [null, cut(200, 100), cut(190, 95), cut(0, 0)]) {
      const { controller, start, agree, directPicture } = task(made);
      await start(directPicturePressed('send'), { share: 'marked-part', part });
      expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', candidates: [], summary: DIRECT_PICTURE_COPY.noPart });
      expect(agree).not.toHaveBeenCalled();
      expect(directPicture).not.toHaveBeenCalled();
    }
    const { controller, start, agree } = task(made);
    await start(directPicturePressed('send'), { share: 'marked-part', part: { box: { x: 0, y: 0, width: SIZE, height: SIZE }, photo: { width: 2 * SIZE, height: 2 * SIZE } } });
    expect(agree.mock.calls[0]![0]).toMatchObject({ share: 'marked-part' });
    // It says how much of the photo is untouched, not how much of the part.
    const [{ measurement, verificationNotes }] = controller.getSnapshot().candidates as [GeneralImageCandidate];
    expect(verificationNotes).toEqual([DIRECT_PICTURE_COPY.laidIn(1 - measurement.changedPixels / (4 * SIZE * SIZE))]);
  });

  it('asks for nothing when the limit is too small for the call', async () => {
    const { controller, start, agree, directPicture } = task(made, directPictureHoldMicros(words) - 1);
    await start(directPicturePressed('send'));
    expect(controller.getSnapshot().phase).toBe('unsupported');
    expect(agree).not.toHaveBeenCalled();
    expect(directPicture).not.toHaveBeenCalled();
  });

  it('never repeats the call for a press already used, or for one nobody made', async () => {
    const { start, agree, directPicture } = task(async () => { throw failed('unknown'); });
    const pressed = directPicturePressed('send');
    await start(pressed);
    await start(pressed);
    await start({ press: 'send' });
    expect(agree).toHaveBeenCalledOnce();
    expect(directPicture).toHaveBeenCalledOnce();
    expect(takeDirectPicturePress(pressed)).toBe(false);
  });

  it('is pressed in one place of the app, the button of the card that says what it sends', () => {
    const sources = import.meta.glob<string>('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: false });
    const production = Object.keys(sources).filter(path => !/\.test\.tsx?$|^\/src\/test\//u.test(path));
    const using = (sign: string) => production.filter(path => readFileSync(join(process.cwd(), path), 'utf8').includes(sign)).sort();
    expect(using('directPicturePressed(')).toEqual(['/src/automationRuntime/generalImage/directPicturePress.ts', '/src/ui/automation/agentRun/generalImage/OnePictureSendCard.tsx']);
    expect(using('agreeToDirectPicture(')).toEqual(['/src/automationRuntime/generalImage/directPictureRun.ts', '/src/lib/automation/generalImage/directPictureClient.ts']);
    expect(using("request('direct-picture")).toEqual(['/src/lib/automation/generalImage/directPictureClient.ts']);
    const card = readFileSync(join(process.cwd(), 'src/ui/automation/agentRun/generalImage/OnePictureSendCard.tsx'), 'utf8');
    expect(card.split('directPicturePressed(')).toHaveLength(2);
    expect(card).toContain('onPress={() => { holdFocus(); onSend(directPicturePressed(press)); }}');
  });
});

describe('one more of the same', () => {
  /** Each picture has a shade of its own; the second call gives what the test says. */
  const twice = (second?: (signal: AbortSignal | undefined) => ReturnType<typeof made>) => {
    let calls = 0;
    return task(async (_, signal) => {
      calls += 1;
      if (calls === 2 && second) return second(signal);
      const data = part.data.map((value, i) => (i % 4 === 3 ? value : 200 - 20 * calls));
      return { ...await made(), pixels: encodeGeneralImagePixels(part.width, part.height, data)! };
    }, 2_000_000, true);
  };

  it('leaves the picture before it among the drafts, and Keep takes the one that is shown', async () => {
    const { controller, start, directPicture, publish } = twice();
    await start(directPicturePressed('send'));
    const [first] = controller.getSnapshot().candidates;
    await start(directPicturePressed('send'));
    const { candidates: [before, second], selectedCandidateId } = controller.getSnapshot();
    expect(before).toMatchObject({ id: first!.id, pixels: first!.pixels });
    expect(second!.pixels.rgbaBase64).not.toBe(first!.pixels.rgbaBase64);
    expect(selectedCandidateId).toBe(second!.id);
    controller.selectCandidate(first!.id);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: first!.id, imageCostMicros: PAID.chargedMicros });
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]![0].pixels.rgbaBase64).toBe(first!.pixels.rgbaBase64);
    expect(directPicture).toHaveBeenCalledTimes(2);
  });

  it('leaves the picture ready for Keep when the next one is declined or stopped, and says what became of that one', async () => {
    const declined = twice(async () => { throw failed('content'); });
    await declined.start(directPicturePressed('send'));
    await declined.start(directPicturePressed('send'));
    const [paid] = declined.controller.getSnapshot().candidates;
    expect(declined.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ id: paid!.id }], selectedCandidateId: paid!.id });
    expect(declined.controller.getSnapshot().summary).toContain(`${DIRECT_PICTURE_COPY.declined} ${DIRECT_PICTURE_COPY.cost(PAID.chargedMicros)}`);
    expect(await declined.controller.keep('human')).toMatchObject({ status: 'published' });

    const stopped = twice(signal => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')))));
    await stopped.start(directPicturePressed('send'));
    const run = stopped.start(directPicturePressed('send'));
    await vi.waitFor(() => expect(stopped.directPicture).toHaveBeenCalledTimes(2));
    expect(stopped.controller.getSnapshot()).toMatchObject({ phase: 'experimenting', candidates: [{ paidPicture: true }] });
    stopped.controller.stop();
    await run;
    expect(stopped.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ paidPicture: true }] });
    expect(stopped.controller.getSnapshot().summary).toMatch(/^Stopped\. /u);
    expect(await stopped.controller.keep('human')).toMatchObject({ status: 'published' });
  });
});

describe('a photo with see-through parts', () => {
  /** Its left is there, its right is not, and one column between them is soft. */
  const cutOut = (scale: number) => ({ width: SIZE * scale, height: SIZE * scale, data: new Uint8Array((SIZE * scale) ** 2 * 4).map((_, i) => {
    const column = Math.floor(((i >> 2) % (SIZE * scale)) / scale), alpha = column < 14 ? 255 : column === 14 ? 128 : 0;
    return i % 4 === 3 ? alpha : alpha && 60;
  }) });
  const all = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).map((_, i) => (i % 4 === 3 ? 255 : 200)) };

  it.each([1, 2])('is filled only where something new comes behind it, on a photo %i times as large', times => {
    const before = cutOut(times);
    for (const behind of [true, false]) {
      const kept = applyRetainedMaskedPatch(before, directPictureStep(cutOut(1), all, place, behind)!).data;
      for (let i = 0; i < before.width * before.height; i += 1) {
        const x = i % before.width / times - place.left, y = Math.floor(i / before.width) / times - place.top, own = before.data[i * 4 + 3]!;
        if (x < 0 || y < 0 || x >= all.width || y >= all.height) { expect([...kept.subarray(i * 4, i * 4 + 4)]).toEqual([...before.data.subarray(i * 4, i * 4 + 4)]); continue; }
        expect(kept[i * 4 + 3]).toBe(behind ? 255 : own);
        if (behind || own > 0) expect(kept[i * 4]).toBe(200);
      }
    }
  });

  it.each([[1, 255], [0, 0]])('shows what the engine says about it (%i)', async (laidInBehind, alpha) => {
    const { controller, start } = task(async () => ({ pixels: encodeGeneralImagePixels(all.width, all.height, all.data)!, summary: 'Laid in.', measurements: { laidInLeft: place.left, laidInTop: place.top, laidInWhole: 0, laidInBehind }, ...PAID }),
      2_000_000, false, { ...source, ...encodeGeneralImagePixels(SIZE, SIZE, cutOut(1).data)! });
    await start(directPicturePressed('send'));
    const [candidate] = controller.getSnapshot().candidates;
    expect(decodeGeneralImagePixels(candidate!.pixels)![((place.top + 4) * SIZE + place.left + 6) * 4 + 3]).toBe(alpha);
  });
});

it('keeps the photo as it is around the picture, also on a photo twice as large', () => {
  // As light as the picture all over, so that anything dark at its edge comes from the laying in.
  const light = (count: number) => new Uint8Array(count * 4).map((_, i) => (i % 4 === 3 ? 255 : 196 + (i * 11) % 20));
  const step = directPictureStep({ width: SIZE, height: SIZE, data: light(SIZE * SIZE) }, part, place)!;
  const large = { width: SIZE * 2, height: SIZE * 2, data: light(SIZE * SIZE * 4) };
  const kept = applyRetainedMaskedPatch(large, step).data;
  for (let y = 0; y < large.height; y += 1) for (let x = 0; x < large.width; x += 1) {
    const at = (y * large.width + x) * 4, inX = Math.floor(x / 2) - place.left, inY = Math.floor(y / 2) - place.top;
    const share = inX >= 0 && inY >= 0 && inX < part.width && inY < part.height ? part.data[(inY * part.width + inX) * 4 + 3]! : 0;
    if (share === 0) expect([...kept.subarray(at, at + 4)]).toEqual([...large.data.subarray(at, at + 4)]);
    else expect(kept[at]).toBeGreaterThanOrEqual(195);
  }
});
