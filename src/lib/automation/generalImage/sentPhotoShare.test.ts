import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD, isWholePhotoEngineRegionCoverage } from './editScope';
import type { GeneralImageFrameTransform } from './framing';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageServiceRequest } from './protocol';
import { photoShareMeter, sentPhotoShare } from './sentPhotoShare';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from './types';

const W = 200, H = 100;
type Paint = (x: number, y: number) => readonly number[];
const scene: Paint = (x, y) => [x * 255 / W, y * 255 / H, (x * 7 + y * 13) % 50, 255];
function picture(width: number, height: number, paint: Paint, role: GeneralImageAsset['role'] = 'reference'): GeneralImageAsset {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba.set(paint(x, y), (y * width + x) * 4);
  return { id: role, name: role, role, ...encodeGeneralImagePixels(width, height, rgba)! };
}
const photo = picture(W, H, scene, 'source');
const LEFT = { x: 0, y: 0, width: W / 2, height: H };
const reference = (asset: GeneralImageAsset) => ({ approvedReference: { asset, purpose: 'Use it', disclosed: true as const } });
const share = (window: typeof LEFT | null, request: Parameters<typeof photoShareMeter>[1] = {}, more: { transform?: GeneralImageFrameTransform; share?: number; photo?: GeneralImageAsset } = {}) =>
  photoShareMeter({ share: 1, photo, transform: null, ...more }, request)(window);

describe('the share of the photo a call shows', () => {
  it('is the window on the photo, and all of it without a window', () => {
    expect(share(LEFT)).toBeCloseTo(0.5, 5);
    expect(share(null)).toBe(1);
  });
  it('counts a crop as its part of the photo it came from', () => {
    expect(share(null, {}, { share: 0.4 })).toBeCloseTo(0.4, 5);
    expect(share(LEFT, {}, { share: 0.4 })).toBeCloseTo(0.2, 5);
  });
  it('counts visible pixels only, and takes a see-through crop for its whole photo', () => {
    const cutout = picture(W, H, (x, y) => x < W / 2 ? scene(x, y) : [0, 0, 0, 0], 'source');
    expect(share(LEFT, {}, { photo: cutout })).toBe(1);
    expect(share({ ...LEFT, width: W / 4 }, {}, { photo: cutout, share: 0.4 })).toBeCloseTo(0.5, 5);
  });
  it('does not count an added border as photo', () => {
    const larger: GeneralImageFrameTransform = { source: { width: W, height: H }, output: { width: 3 * W, height: 3 * H }, centerX: W / 2, centerY: H / 2, scale: 1, rotation: 0 };
    // A ninth of the canvas, and every pixel of the photo.
    expect(share({ x: W, y: H, width: W, height: H }, {}, { transform: larger })).toBe(1);
    expect(share({ x: 0, y: 0, width: W, height: 3 * H }, {}, { transform: larger })).toBe(0);
    expect(share({ x: 0, y: 0, width: 1.5 * W, height: 3 * H }, {}, { transform: larger })).toBeCloseTo(0.5, 5);
    // A frame that crops leaves the rest of the photo at home.
    expect(share(null, {}, { transform: { ...larger, output: { width: W / 2, height: H } } })).toBeCloseTo(0.5, 5);
    expect(share({ x: 0, y: 0, width: H, height: W / 2 }, {}, { transform: { ...larger, output: { width: H, height: W }, rotation: 90 } })).toBeCloseTo(0.5, 5);
    // Halving through a perspective that changes nothing gives the same half; one that cannot be read hides nothing.
    const flat = { ...larger, output: { width: W, height: H }, perspective: [1, 0, 0, 0, 1, 0, 0, 0, 1] as never };
    expect(share(LEFT, {}, { transform: flat })).toBeCloseTo(0.5, 5);
    expect(share(LEFT, {}, { transform: { ...flat, perspective: [0, 0, 0, 0, 0, 0, 0, 0, 0] as never } })).toBe(1);
  });
  it('adds the parts of the photo the references show', () => {
    const right = picture(W / 2, H, (x, y) => scene(x + W / 2, y));
    expect(share(LEFT, reference(right))).toBe(1);
    expect(share({ ...LEFT, width: W / 4 }, reference(right))).toBeCloseTo(0.75, 5);
    expect(share({ ...LEFT, width: W / 4 }, { samePhotoReference: { rect: { x: W / 2, y: 0, width: W / 2, height: H } } } as never)).toBeCloseTo(0.75, 5);
  });
  it('finds the whole photo in a reference that is a copy, another size or a larger picture', () => {
    const doubled = picture(2 * W, 2 * H, (x, y) => scene(x / 2, y / 2));
    const changed = picture(2 * W, 2 * H, (x, y) => x < 60 && y < 60 ? [255, 0, 0, 255] : scene(x / 2, y / 2));
    const around = picture(W + 40, H + 40, (x, y) => x >= 20 && x < W + 20 && y >= 20 && y < H + 20 ? scene(x - 20, y - 20) : [255, 255, 255, 255]);
    for (const asset of [photo, doubled, changed, around]) expect(share(LEFT, reference(asset)), `${asset.width}`).toBe(1);
  });
  it('counts what an earlier result still shows of the photo', () => {
    const result = picture(W, H, (x, y) => x < W * 0.3 ? [255, 0, 0, 255] : scene(x, y));
    expect(share({ ...LEFT, width: W / 10 }, reference(result))).toBeCloseTo(0.8, 2);
    expect(share({ ...LEFT, width: W * 0.3 }, reference(result))).toBeCloseTo(1, 2);
  });
  it('does not take another photo on the same white paper for this one', () => {
    const onPaper = (left: number) => picture(W, H, (x, y) => x >= left && x < left + 20 && y > 40 && y < 60 ? [40, 60, 90, 255] : [255, 255, 255, 255], 'source');
    expect(share({ ...LEFT, width: W / 4 }, reference(onPaper(120)), { photo: onPaper(20) })).toBeCloseTo(0.25, 5);
  });
  it('does not take another picture for this photo', () => {
    const logo = picture(80, 40, (x, y) => x > 10 && y > 10 ? [200, 20, 20, 255] : [255, 255, 255, 0]);
    const other = picture(W, H, (x, y) => scene(W - x, y)), white = picture(W, H, () => [255, 255, 255, 255]);
    for (const asset of [logo, other, white]) expect(share(LEFT, reference(asset))).toBeCloseTo(0.5, 5);
  });
  it('asks at the limit the rest of the app uses', () => {
    expect(isWholePhotoEngineRegionCoverage(share({ ...LEFT, width: W * GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD }))).toBe(true);
    expect(isWholePhotoEngineRegionCoverage(share({ ...LEFT, width: W * GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD - 1 }))).toBe(false);
  });
});

describe('a request as a whole', () => {
  const imageService = { provider: 'another', model: 'image', maxCostMicrosPerCall: 150_000, executionRevision: 'v1' };
  const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Change it', source: photo, mask: null, maxCostMicros: 150_000, imageService };
  it('shows the whole picture when the service, or how it crops, is not known', () => {
    expect(sentPhotoShare(request, 1)).toBe(1);
    expect(sentPhotoShare({ ...request, imageService: undefined }, 1)).toBe(1);
    expect(sentPhotoShare(request, 0.5)).toBeCloseTo(0.5, 5);
  });
  it('carries the share of the marked photo only as a number above 0 and up to 1', () => {
    for (const markedPhotoShare of [1, 0.25]) expect(parseGeneralImageServiceRequest({ ...request, markedPhotoShare })).toMatchObject({ markedPhotoShare });
    expect(parseGeneralImageServiceRequest(request)).not.toHaveProperty('markedPhotoShare');
    for (const markedPhotoShare of [0, -1, 1.01, Number.NaN, '1', null]) expect(parseGeneralImageServiceRequest({ ...request, markedPhotoShare })).toBeNull();
    // What the worker works out for itself is never read from the page.
    expect(parseGeneralImageServiceRequest({ ...request, markedPhoto: { share: 0.1, photo, transform: null } })).toBeNull();
  });
});
