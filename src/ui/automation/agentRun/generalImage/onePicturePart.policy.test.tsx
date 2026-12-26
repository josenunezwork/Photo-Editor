// @vitest-environment jsdom
// "Only this part" is a promise about what leaves the device: what is cut out for Google is the box the card draws, and a
// mark that is too large for a part never turns into the whole photo without a press that names it.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { directPicturePressed } from '@/automationRuntime/generalImage/directPicturePress';
import { chooseAreaProviderSize, sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { directPictureFrame } from '@/lib/automation/generalImage/directPictureFrame';
import { isPartOfPhoto, markedPartOfPhoto } from '@/lib/automation/generalImage/directPicturePart';
import type { MarkMeaning } from '@/lib/automation/generalImage/newPictureRequest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createTestHost, makeRichPhoto } from '@/test/canonicalRegionKeepCase';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { getAskAreaRawState, setAskAreaToolMode } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { ASK_THREAD_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ONE_PICTURE_COPY } from './onePictureCopy';
import { onePictureCapture, onePictureCaptured, onePictureLaunch, onePictureMoved } from './onePictureLaunch';
import { OnePictureSendCard } from './OnePictureSendCard';
import { useOnePicture, type OnePicture } from './useOnePicture';

const WIDTH = 480, HEIGHT = 360;
const WORDS: Readonly<Record<Exclude<MarkMeaning, 'new-scene'>, string>> = {
  'take-out': 'take the spoon off the table', 'put-here': 'put a vase here', 'this-one': 'make her dress blue', limit: 'make the marked area look like grass',
  background: 'make the background a beach',
};
const KINDS = Object.keys(WORDS) as (keyof typeof WORDS)[];
const worker: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'part', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, directPicture: true,
  imageService: { provider: 'gemini', model: 'gemini-nano-banana-3', executionRevision: 'fixture', maxCostMicrosPerCall: 1_500_000 },
};

/** A mark of this many pixels, at a place from 0 (left, top) to 1 (right, bottom). */
function markOf(photo: Readonly<{ width: number; height: number }>, w: number, h: number, x: number, y: number): Float32Array {
  const mask = new Float32Array(photo.width * photo.height);
  const left = Math.round((photo.width - w) * x), top = Math.round((photo.height - h) * y);
  for (let row = top; row < top + h; row += 1) mask.fill(1, row * photo.width + left, row * photo.width + left + w);
  return mask;
}
/** A mark of this share of each side. */
const mark = (photo: Readonly<{ width: number; height: number }>, side: number, x: number, y: number): Float32Array =>
  markOf(photo, Math.max(1, Math.round(photo.width * side)), Math.max(1, Math.round(photo.height * side)), x, y);

/** An open photo, solid in the middle, with `clear` of each side see-through around it. */
function openPhoto(width: number, height: number, clear = 0) {
  const photo = makeRichPhoto(width, height), { port } = createTestHost(width, height, photo);
  const small = { width: 64, height: 48, data: new Uint8Array(64 * 48 * 4).fill(255) };
  for (let i = 0; i < small.width * small.height; i += 1) {
    const x = (i % small.width + 0.5) / small.width, y = (Math.floor(i / small.width) + 0.5) / small.height;
    if (Math.min(x, y, 1 - x, 1 - y) < clear) small.data[i * 4 + 3] = 0;
  }
  const { document, resourceBridge } = useEditorStore.getState();
  useEditorStore.setState({ resourceBridge: { ...resourceBridge!, captureCompositeSample: () => small } });
  return { photo, port, document: document! };
}

const markedArea = (featheredMask: Float32Array | null) => ({ hasArea: featheredMask !== null, source: featheredMask ? 'ask' as const : null, featheredMask, ignoredDocumentSelection: false });

/** What the card opens with, once it knows what is marked. */
async function offeredFor(goal: string, document: Document, featheredMask: Float32Array | null = null) {
  const area = markedArea(featheredMask);
  const { result } = renderHook(() => useOnePicture({ goal, document, area, shown: true, worker, imageServicesOn: true, otherWork: false }));
  await waitFor(() => expect(result.current.finding).toBe(false), { interval: 1 });
  return result.current;
}

/** The card with "Only this part" chosen, once it knows what that is. */
async function chosenPart(document: Document, says: keyof typeof WORDS, featheredMask: Float32Array) {
  const area = markedArea(featheredMask);
  const { result } = renderHook(() => useOnePicture({ goal: WORDS[says], document, area, shown: true, worker, imageServicesOn: true, otherWork: false }));
  expect(result.current).toMatchObject({ offered: true, none: null, markSays: says, share: 'whole-photo' });
  act(() => result.current.setShare('marked-part'));
  await waitFor(() => expect(result.current.finding).toBe(false), { interval: 1 });
  return result.current;
}

const cardOf = (picture: OnePicture, onSend = vi.fn()) => <TooltipProvider><OnePictureSendCard picture={picture} worker={worker} photoUrl="data:," areaOverlayUrl={null} marked={picture.marked}
  limitMicros={2_000_000} onLimitChange={vi.fn()} sending={false} blockedReason={null} onSend={onSend} onFillHere={vi.fn()} onBack={vi.fn()} /></TooltipProvider>;
function showCard(picture: OnePicture) {
  const onSend = vi.fn();
  render(cardOf(picture, onSend));
  return onSend;
}

/** Nothing of it can be sent: no main button, no price, and a press that came all the same starts nothing. */
function expectNothingToSend(picture: OnePicture, document: Document, none: NonNullable<OnePicture['none']>) {
  expect(picture.none).toBe(none);
  showCard(picture);
  expect(screen.getByText(ONE_PICTURE_COPY.none[none])).toBeTruthy();
  expect(globalThis.document.querySelectorAll('[data-general-image-send-primary], [data-one-picture-price], [data-one-picture-goes], [data-one-picture-part]')).toHaveLength(0);
  expect(onePictureLaunch(directPicturePressed('send'), picture, document)).toBeNull();
  cleanup();
}

afterEach(() => { cleanup(); useEditorStore.setState({ resourceBridge: null }); });

it('cuts out exactly the box the card draws, for marks of any size and place, and never the whole photo for a part', async () => {
  const { photo, port, document } = openPhoto(WIDTH, HEIGHT);
  let parts = 0, wholes = 0;
  for (const says of KINDS) for (const side of [0.01, 0.12, 0.25, 0.34, 0.55, 0.8, 1]) for (const [x, y] of [[0, 0], [1, 1], [0.5, 0.5], [0, 0.6]] as const) {
    const picture = await chosenPart(document, says, mark(document, side, x, y));
    const launch = onePictureLaunch(directPicturePressed('send'), picture, document)!;
    const capture = (await port.capture(new AbortController().signal, onePictureCapture(launch, { provider: 'gemini' })))!;
    onePictureCaptured(launch, capture);
    expect(directPictureFrame(capture.asset.width, capture.asset.height)).not.toBeNull();
    if (picture.tooLarge) {
      wholes += 1;
      expect([picture.share, launch.share, picture.part, launch.part, capture.areaEdit]).toEqual(['whole-photo', 'whole-photo', null, null, undefined]);
      continue;
    }
    parts += 1;
    const box = picture.part!.box;
    expect(launch.share).toBe('marked-part');
    expect(launch.part).toEqual({ box, photo: { width: WIDTH, height: HEIGHT } });
    expect(isPartOfPhoto(launch.part)).toBe(true);
    expect([capture.asset.width, capture.asset.height, launch.mark!.width, launch.mark!.height]).toEqual([box.width, box.height, box.width, box.height]);
    expect(Buffer.compare(decodeGeneralImagePixels(capture.asset)!, sliceRgbaRect(photo, WIDTH, box))).toBe(0);
    cleanup();
  }
  expect(parts).toBeGreaterThan(40);
  expect(wholes).toBeGreaterThan(20);
});

it('cuts a part that one of the picture sizes takes, around small, long and thin things', () => {
  const photo = { width: 2400, height: 1600 };
  // A cup, a crumb, a spoon, the pole of a lamp, the edge of a shelf, a door, a cable along the bottom, a sign in a corner.
  const things = [[90, 110, 0.5, 0.5], [10, 10, 0.3, 0.7], [260, 40, 0.4, 0.6], [40, 900, 0.1, 0.3], [1700, 30, 0.5, 0.3], [300, 700, 0.9, 0.6], [900, 25, 0.4, 1], [500, 140, 0, 0]] as const;
  for (const [w, h, x, y] of things) for (const says of ['take-out', 'put-here', 'limit'] as const) {
    const { box } = markedPartOfPhoto(markOf(photo, w, h, x, y), photo, says)!;
    for (const executionRevision of ['full-frame', 'fixture']) {
      const sent = chooseAreaProviderSize(box.width, box.height, { provider: 'gemini', executionRevision, onePicture: true });
      expect(directPictureFrame(sent.width, sent.height), `${says} ${w} × ${h}`).not.toBeNull();
    }
  }
});

it('sends only a marked part of a photo that is too long for every picture size, and says why nothing goes without one', async () => {
  const { document } = openPhoto(1500, 300);
  expectNothingToSend(await offeredFor(WORDS['take-out'], document), document, 'long');
  expectNothingToSend(await offeredFor(WORDS['take-out'], document, mark(document, 1, 0, 0)), document, 'long-mark');
  expectNothingToSend(await offeredFor('place the mug in a kitchen scene', document, mark(document, 0.1, 0.5, 0.5)), document, 'long-scene');

  const picture = await offeredFor(WORDS['take-out'], document, mark(document, 0.1, 0.5, 0.5));
  const onSend = showCard(picture);
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ONE_PICTURE_COPY.send['marked-part'] }));
  expect(onSend).toHaveBeenCalledWith({ press: 'send' });
  expect(onePictureLaunch(directPicturePressed('send'), picture, document)).toMatchObject({ share: 'marked-part', partShown: { box: picture.part!.box } });
});

it('lets the next words put away a card without a Send, and never the one over a picture that waits', () => {
  const { document } = openPhoto(1500, 300), area = markedArea(null);
  const { result } = renderHook(() => useOnePicture({ goal: WORDS['take-out'], document, area, shown: true, worker, imageServicesOn: true, otherWork: false, waiting: 'task' }));
  expect(result.current).toMatchObject({ none: 'long', another: false, withoutSend: true });
  // With this one the paid picture would go too.
  act(() => { result.current.askAnother(); });
  expect(result.current).toMatchObject({ none: 'long', another: true, withoutSend: false });
});

it('sends nothing of a photo that is too small for every picture size', async () => {
  const { document } = openPhoto(200, 150);
  expectNothingToSend(await offeredFor(WORDS['this-one'], document), document, 'small');
  expectNothingToSend(await offeredFor(WORDS['this-one'], document, mark(document, 0.1, 0.5, 0.5)), document, 'small');
});

it('offers no picture for a cut-out where white would stand beside what goes or comes, and does where it would not', async () => {
  const { document } = openPhoto(WIDTH, HEIGHT, 0.15);
  const inside = mark(document, 0.05, 0.5, 0.5), atTheOutline = mark(document, 0.05, 0.2, 0.5);
  for (const words of [WORDS['take-out'], WORDS['put-here'], 'make her hold an umbrella', 'open the door', 'make the mug red. add a straw']) {
    expectNothingToSend(await offeredFor(words, document), document, 'see-through');
    expectNothingToSend(await offeredFor(words, document, atTheOutline), document, 'see-through-mark');
    expect(await offeredFor(words, document, inside), words).toMatchObject({ offered: true, none: null });
  }
  // A new background covers the white, and another colour, stuff, style or face keeps the outline.
  for (const words of [WORDS.background, 'place the mug in a kitchen scene', 'put the mug by a mountain lake', WORDS['this-one'], 'make the handle wooden', 'turn it into a watercolor painting', 'make him smile', 'Make the mug red. That is done. Now the can too.']) for (const at of [null, atTheOutline]) {
    expect(await offeredFor(words, document, at), words).toMatchObject({ offered: true, none: null });
  }
  // A thin see-through rim makes no cut-out.
  expect(await offeredFor(WORDS['take-out'], openPhoto(WIDTH, HEIGHT, 0.01).document)).toMatchObject({ offered: true, none: null });
});

// "Remove" is what Ask's own idea "Remove something…" leaves in the box.
it('asks for a mark where only a mark says what goes, and offers the picture once it is there', async () => {
  const { document } = openPhoto(WIDTH, HEIGHT);
  for (const words of ['Remove', 'remove something', 'remove this', 'take it out', 'get rid of these things']) {
    expectNothingToSend(await offeredFor(words, document), document, 'unmarked');
    expect(await offeredFor(words, document, mark(document, 0.1, 0.5, 0.5)), words).toMatchObject({ offered: true, none: null, markSays: 'take-out', instead: 'fill' });
  }
  expect(await offeredFor('remove this lamp', document)).toMatchObject({ offered: true, none: null });
  showCard(await offeredFor('Remove', document));
  setAskAreaToolMode('idle');
  fireEvent.click(screen.getByRole('button', { name: ASK_THREAD_COPY.point }));
  expect(getAskAreaRawState().toolMode).toBe('point');
  setAskAreaToolMode('idle');
});

// Left where it was, the card's lower half slid under Ask's box, and the "Latest" button lay over "Only this part".
it('brings what goes and its button into view again when a mark makes the open card taller', async () => {
  const shown: (() => void)[] = [];
  vi.stubGlobal('IntersectionObserver', class { constructor(report: (entries: { isIntersecting: boolean }[]) => void) { shown.push(() => { report([{ isIntersecting: true }]); }); } observe() { /* fired by hand */ } disconnect() { /* nothing to end */ } });
  try {
    const { document } = openPhoto(WIDTH, HEIGHT), placed = (picture: OnePicture) => <div data-testid="thread" style={{ overflowY: 'auto' }}><div data-general-image-body="true">{cardOf(picture)}</div></div>;
    const view = render(placed(await offeredFor('Remove', document))), thread = screen.getByTestId('thread'), before = shown.length;
    let room = 300;
    Object.defineProperties(thread, { scrollHeight: { value: 700 }, clientHeight: { get: () => room } });
    view.rerender(placed(await offeredFor('Remove', document, mark(document, 0.1, 0.5, 0.5))));
    expect(shown.length).toBeGreaterThan(before);
    Object.defineProperty(thread.querySelector('[data-one-picture-goes]'), 'offsetTop', { value: 150 });
    Object.defineProperties(thread.querySelector('[data-general-image-send-primary]'), { offsetTop: { value: 400 }, offsetHeight: { value: 28 } });
    shown.at(-1)!();
    expect(thread.scrollTop).toBe(136);
    // Where both do not fit, the line that says what goes is not scrolled away.
    room = 200;
    shown.at(-1)!();
    expect(thread.scrollTop).toBe(142);
  } finally { vi.unstubAllGlobals(); }
});

it('adds room to a mark only once', () => {
  const photo = { width: 2000, height: 1500 };
  const share = (side: number, says: keyof typeof WORDS) => {
    const { box } = markedPartOfPhoto(mark(photo, side, 0.5, 0.5), photo, says)!;
    return box.width * box.height / (photo.width * photo.height);
  };
  // All around the thing a quarter of its longer side, and half of it for a new thing whose size nobody knows.
  expect(share(1 / 3, 'take-out')).toBeCloseTo(0.28, 2);
  expect(share(1 / 4, 'take-out')).toBeCloseTo(0.16, 2);
  expect(share(1 / 3, 'put-here')).toBeCloseTo(0.52, 2);
});

it('says so when the mark is too large for a part, and then only a button that names the whole photo sends it', async () => {
  const { document } = openPhoto(WIDTH, HEIGHT);
  const card = async (side: number) => {
    const picture = await chosenPart(document, 'take-out', mark(document, side, 0.5, 0.5));
    cleanup();
    const onSend = showCard(picture);
    return { picture, onSend, drawn: globalThis.document.querySelector('[data-one-picture-part]')?.getAttribute('data-one-picture-part') };
  };

  const part = await card(0.2);
  expect(part.drawn).toBe(Object.values(part.picture.part!.box).join(' '));
  expect(screen.getByText(ONE_PICTURE_COPY.goes('marked-part', true))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ONE_PICTURE_COPY.send['marked-part'] }));
  expect(part.onSend).toHaveBeenCalledWith({ press: 'send' });
  // The yes was for the photo as it was then.
  const launch = onePictureLaunch(directPicturePressed('send'), part.picture, document)!;
  expect([onePictureMoved(launch, document, null), onePictureMoved(launch, { ...document, revision: document.revision + 1 }, null), onePictureMoved(launch, null, null)]).toEqual([false, true, true]);
  cleanup();

  const whole = await card(0.8);
  expect(whole.drawn).toBeUndefined();
  expect(screen.getByText(ONE_PICTURE_COPY.tooLarge)).toBeTruthy();
  expect(screen.getByText(ONE_PICTURE_COPY.goes('whole-photo', true))).toBeTruthy();
  expect(screen.queryByRole('button', { name: ONE_PICTURE_COPY.send['whole-photo'] })).toBeNull();
  expect(screen.queryByRole('button', { name: ONE_PICTURE_COPY.send['marked-part'] })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ONE_PICTURE_COPY.sendWhole }));
  expect(whole.onSend).toHaveBeenCalledWith({ press: 'whole-photo-button' });
});

it('takes no mark along for a whole new background, and the card says so; in a part of the photo the mark counts', async () => {
  const { document } = openPhoto(WIDTH, HEIGHT), featheredMask = mark(document, 0.2, 0.1, 0.1);
  const area = { hasArea: true, source: 'ask' as const, featheredMask, ignoredDocumentSelection: false };
  const { result } = renderHook(() => useOnePicture({ goal: WORDS.background, document, area, shown: true, worker, imageServicesOn: true, otherWork: false }));
  expect(onePictureLaunch(directPicturePressed('send'), result.current, document)).toMatchObject({ share: 'whole-photo', marked: true, markPoints: true, markMask: null });
  showCard(result.current);
  expect(screen.getByText(ONE_PICTURE_COPY.goes('whole-photo', false))).toBeTruthy();
  expect(screen.getByText(ONE_PICTURE_COPY.mark.background)).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: ONE_PICTURE_COPY.shares['marked-part'] }));
  expect(onePictureLaunch(directPicturePressed('send'), result.current, document)).toMatchObject({ share: 'marked-part', markMask: featheredMask });
  cleanup();
});
