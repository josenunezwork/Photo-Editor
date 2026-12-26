// @vitest-environment jsdom
// "Only this part" is a promise about what leaves the device: what is cut out for Google is the box the card draws, and a
// mark that is too large for a part never turns into the whole photo without a press that names it.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { directPicturePressed } from '@/automationRuntime/generalImage/directPicturePress';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { isPartOfPhoto, markedPartOfPhoto } from '@/lib/automation/generalImage/directPicturePart';
import type { MarkMeaning } from '@/lib/automation/generalImage/newPictureRequest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createTestHost, makeRichPhoto } from '@/test/canonicalRegionKeepCase';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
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

/** A mark of this share of each side, at a place from 0 (left, top) to 1 (right, bottom). */
function mark(photo: Readonly<{ width: number; height: number }>, side: number, x: number, y: number): Float32Array {
  const mask = new Float32Array(photo.width * photo.height);
  const w = Math.max(1, Math.round(photo.width * side)), h = Math.max(1, Math.round(photo.height * side));
  const left = Math.round((photo.width - w) * x), top = Math.round((photo.height - h) * y);
  for (let row = top; row < top + h; row += 1) mask.fill(1, row * photo.width + left, row * photo.width + left + w);
  return mask;
}

/** The card with "Only this part" chosen, once it knows what that is. */
async function chosenPart(document: Document, says: keyof typeof WORDS, featheredMask: Float32Array) {
  const area = { hasArea: true, source: 'ask' as const, featheredMask, ignoredDocumentSelection: false };
  const { result } = renderHook(() => useOnePicture({ goal: WORDS[says], document, area, shown: true, worker, imageServicesOn: true, otherWork: false }));
  expect(result.current).toMatchObject({ offered: true, markSays: says, share: 'whole-photo' });
  act(() => result.current.setShare('marked-part'));
  await waitFor(() => expect(result.current.finding).toBe(false));
  return result.current;
}

function showCard(picture: OnePicture) {
  const onSend = vi.fn();
  render(<TooltipProvider><OnePictureSendCard picture={picture} worker={worker} photoUrl="data:," areaOverlayUrl={null} marked limitMicros={2_000_000} onLimitChange={vi.fn()}
    sending={false} blockedReason={null} onSend={onSend} onFillHere={vi.fn()} onBack={vi.fn()} /></TooltipProvider>);
  return onSend;
}

afterEach(cleanup);

it('cuts out exactly the box the card draws, for marks of any size and place, and never the whole photo for a part', async () => {
  const photo = makeRichPhoto(WIDTH, HEIGHT), { port } = createTestHost(WIDTH, HEIGHT, photo);
  const document = useEditorStore.getState().document!;
  let parts = 0, wholes = 0;
  for (const says of KINDS) for (const side of [0.01, 0.12, 0.25, 0.34, 0.55, 0.8, 1]) for (const [x, y] of [[0, 0], [1, 1], [0.5, 0.5], [0, 0.6]] as const) {
    const picture = await chosenPart(document, says, mark(document, side, x, y));
    const launch = onePictureLaunch(directPicturePressed('send'), picture, document)!;
    const capture = (await port.capture(new AbortController().signal, onePictureCapture(launch, { provider: 'gemini' })))!;
    onePictureCaptured(launch, capture);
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
  createTestHost(WIDTH, HEIGHT, makeRichPhoto(WIDTH, HEIGHT));
  const document = useEditorStore.getState().document!;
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
  createTestHost(WIDTH, HEIGHT, makeRichPhoto(WIDTH, HEIGHT));
  const document = useEditorStore.getState().document!, featheredMask = mark(document, 0.2, 0.1, 0.1);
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
