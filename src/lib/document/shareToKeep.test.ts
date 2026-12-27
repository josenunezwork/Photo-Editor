import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import type { SizeLink } from '@/model/SizeLink';
import { headsFromFaces, keepForTarget, lookAtPicture, placementForExistingSize, placementShare, type PictureInHand } from '@/ui/canvas/another-size-lazy/anotherSize';
import * as cutoutWorkerClient from '@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient';

import { documentInAnotherSize, planAnotherSize, shareForSubjectX, shareToKeep } from './sameInAnotherSize';

const part = (name: string, x: number, y: number, width: number, height: number) =>
  createRasterLayer({ id: name, name, width, height, offset: { x, y } });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('shareToKeep', () => {
  const landscape = { width: 2400, height: 1600 };
  const story = { width: 1080, height: 1920 }; // visW = 900, spare = 1500, mid = [750, 1650]
  const banner = { width: 1600, height: 600 }; // visH = 900, spare = 700, mid = [350, 1250]

  it('stays at 0.5 when the head is already inside at 0.5', () => {
    expect(shareToKeep(landscape, story, { x: 1000, y: 200, w: 300, h: 400 })).toBe(0.5);
    expect(shareToKeep(landscape, banner, { x: 1000, y: 400, w: 300, h: 400 })).toBe(0.5);
    expect(shareToKeep(landscape, { width: 1800, height: 1200 }, { x: 10, y: 10, w: 200, h: 200 })).toBe(0.5);
  });

  it('makes the smallest move from 0.5 at the left and right edges with 4% air where room exists', () => {
    // Story air in source px = 0.04 * 1080 / (1920 / 1600) = 36
    expect(shareToKeep(landscape, story, { x: 100, y: 200, w: 300, h: 400 })).toBeCloseTo((100 - 36) / 1500, 6);
    expect(shareToKeep(landscape, story, { x: 10, y: 200, w: 300, h: 400 })).toBe(0);
    expect(shareToKeep(landscape, story, { x: 2000, y: 200, w: 300, h: 400 })).toBeCloseTo((2300 + 36 - 900) / 1500, 6);
    expect(shareToKeep(landscape, story, { x: 2090, y: 200, w: 300, h: 400 })).toBe(1);
  });

  it('makes the smallest move up at the top edge with 4% air where room exists', () => {
    // Banner air in source px = 0.04 * 600 / (1600 / 2400) = 36
    expect(shareToKeep(landscape, banner, { x: 1000, y: 120, w: 300, h: 400 })).toBeCloseTo((120 - 36) / 700, 6);
    expect(shareToKeep(landscape, banner, { x: 1000, y: 10, w: 300, h: 400 })).toBe(0);
  });

  it('centers horizontally and frames upper face/eyes vertically when the head is longer than the size', () => {
    // Horizontally wider than visW (900): center at 1550 -> window [1100, 2000]
    expect(shareToKeep(landscape, story, { x: 1000, y: 200, w: 1100, h: 600 })).toBeCloseTo(1100 / 1500, 6);
    // Slight vertical overflow (visH = 900 >= 0.85 * 1050): keep top at y=120 rather than cutting top before bottom
    expect(shareToKeep(landscape, banner, { x: 1000, y: 120, w: 600, h: 1050 })).toBeCloseTo(120 / 700, 6);
    // Tight close-up upright portrait in Banner (visH = 657 << head height 1774): frame the eyes (~55% down head), not empty scalp
    const upright = { width: 1752, height: 2336 };
    const head = { x: 0, y: 0, w: 1752, h: 1774 };
    const share = shareToKeep(upright, banner, head);
    const visH = 600 / (1600 / 1752);
    const start = share * (upright.height - visH);
    const eyeY = head.y + head.h * 0.52;
    expect(start).toBeGreaterThan(200);
    expect(eyeY).toBeGreaterThan(start + visH * 0.25);
    expect(eyeY).toBeLessThan(start + visH * 0.75);
  });
});

describe('keeping heads and subjects in planAnotherSize', () => {
  it('ignores keep for Show All of It, keeps near-center subjects at 0.5, and shifts off-center subjects sideways only', () => {
    const doc = { ...createBlankDocument(2400, 1600, 'Photo'), layers: [part('photo', 0, 0, 2400, 1600)] };
    const whole = planAnotherSize(doc, { width: 1080, height: 1920 }, 'whole', layerDocumentBounds, null, { x: 1800, y: 100, w: 400, h: 500 });
    const wholeDefault = planAnotherSize(doc, { width: 1080, height: 1920 }, 'whole', layerDocumentBounds);
    expect(whole.maps.get('photo')).toEqual(wholeDefault.maps.get('photo'));

    // Near-center offsets (e.g. uneven lighting on centered products) stay centered at 0.5.
    expect(shareForSubjectX(0.63, { width: 2400, height: 1600 }, { width: 1080, height: 1920 })).toBe(0.5);
    expect(shareForSubjectX(0.38, { width: 2400, height: 1600 }, { width: 1080, height: 1920 })).toBe(0.5);
    // Clearly off-center subjects shift sideways, while vertical stays centered.
    expect(shareForSubjectX(0.65, { width: 2400, height: 1600 }, { width: 1080, height: 1920 })).toBeGreaterThan(0.5);
    expect(shareForSubjectX(0.75, { width: 2400, height: 1600 }, { width: 1600, height: 600 })).toBe(0.5);
    const story = planAnotherSize(doc, { width: 1080, height: 1920 }, 'cover', layerDocumentBounds, null, null, 0.75);
    const banner = planAnotherSize(doc, { width: 1600, height: 600 }, 'cover', layerDocumentBounds, null, null, 0.75);
    expect(story.maps.get('photo')!.e).toBeLessThan(planAnotherSize(doc, { width: 1080, height: 1920 }, 'cover', layerDocumentBounds).maps.get('photo')!.e);
    expect(banner.maps.get('photo')!.f).toBeCloseTo(planAnotherSize(doc, { width: 1600, height: 600 }, 'cover', layerDocumentBounds).maps.get('photo')!.f, 6);
  });

  it('keeps a head inside when laying words on a photo, including under a top band, without shifting non-face layouts', () => {
    const words = { ...part('words', 100, 500, 480, 220), text: createTextContent(1500, 1000) };
    const doc = { ...createBlankDocument(1500, 1000, 'Portrait'), layers: [part('photo', 0, 0, 1500, 1000), words] };
    // Dark portrait head on the right near top, calm light wall on the left.
    const data = Uint8Array.from({ length: 60 * 40 * 4 }, (_, at) => {
      if (at % 4 === 3) return 255;
      const x = (at >> 2) % 60, y = Math.floor((at >> 2) / 60);
      return x >= 38 && x <= 52 && y >= 4 && y <= 22 ? 45 : 205;
    });
    const look = { width: 60, height: 40, data, front: null, edge: null };
    const keep = { x: 950, y: 100, w: 350, h: 450 };

    const plan = planAnotherSize(doc, { width: 1600, height: 600 }, 'cover', layerDocumentBounds, look, keep);
    const map = plan.maps.get('photo')!;
    // Visible source y range inside 1600x600 banner must hold [100, 550].
    const visTop = -map.f / map.d, visBottom = (600 - map.f) / map.d;
    expect(visTop).toBeLessThanOrEqual(keep.y + 1);
    expect(visBottom).toBeGreaterThanOrEqual(keep.y + keep.h - 1);

    // Without a face, subjectX alone must not change word placement on a photo.
    const withoutSubject = planAnotherSize(doc, { width: 1080, height: 1920 }, 'cover', layerDocumentBounds, look, null, null);
    const withSubject = planAnotherSize(doc, { width: 1080, height: 1920 }, 'cover', layerDocumentBounds, look, null, 0.8);
    expect(withSubject.maps.get('words')).toEqual(withoutSubject.maps.get('words'));

    // Top edge band overlapping `keep` vertically on horizontally-cut Story still keeps `keep` inside horizontally.
    const topBand = { ...part('band', 0, 0, 1500, 220), vector: { shapes: [] } };
    const bandedDoc = { ...createBlankDocument(1500, 1000, 'Banded'), layers: [part('photo', 0, 0, 1500, 1000), topBand, words] };
    const leftEdgeKeep = { x: 60, y: 40, w: 260, h: 320 };
    const bandedStory = planAnotherSize(bandedDoc, { width: 1080, height: 1920 }, 'cover', layerDocumentBounds, look, leftEdgeKeep);
    const storyMap = bandedStory.maps.get('photo')!;
    const visLeft = -storyMap.e / storyMap.a, visRight = (1080 - storyMap.e) / storyMap.a;
    expect(visLeft).toBeLessThanOrEqual(leftEdgeKeep.x + 1);
    expect(visRight).toBeGreaterThanOrEqual(leftEdgeKeep.x + leftEdgeKeep.w - 1);
  });

  it('drops faces below a third of the largest and keeps the largest group that fits together', () => {
    const frame = { width: 2400, height: 1600 };
    const heads = headsFromFaces([
      { rect: { x: 1900, y: 300, w: 240, h: 300 } },
      { rect: { x: 100, y: 350, w: 60, h: 80 } }, // < 300 / 3: dropped
      { rect: { x: 250, y: 320, w: 180, h: 220 } },
    ], frame);
    expect(heads).toHaveLength(2);
    // In a wide postcard (fits both), both heads are kept.
    const both = keepForTarget(heads, frame, { width: 1800, height: 1200 }, 'cover')!;
    expect(both.x).toBeLessThan(300);
    expect(both.x + both.w).toBeGreaterThan(2100);
    // In a narrow story (visW = 900, cannot hold both), the largest head on the right wins.
    const single = keepForTarget(heads, frame, { width: 1080, height: 1920 }, 'cover')!;
    expect(single.x).toBeGreaterThan(1700);
  });

  it('handles 1x1 backgrounds, scaled grounds, words-on-photo, and photo replacement in placementForExistingSize', () => {
    const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 2400, height: 1600, sourceSize: { w: 1, h: 1 } });
    const photo = part('photo', 0, 0, 2400, 1600);
    const source: Document = { ...createBlankDocument(2400, 1600, 'Portrait'), layers: [bg, photo] };
    const fromLink: SizeLink = { family: 'fam', size: 'src', fit: 'cover', keys: {}, layers: {} };
    const storyTarget = { width: 1080, height: 1920 };

    const makePicture = (head: { x: number; y: number; w: number; h: number }, look: PictureInHand['look'] = null): PictureInHand => ({
      document: source,
      boxOf: layerDocumentBounds,
      photoGround: true,
      startFit: 'cover',
      edge: null,
      look,
      keep: head,
      heads: [head],
      subjectX: null,
      groundIds: new Set(['bg', 'photo']),
    });

    // 1x1 bg under photo: pre-change Story at 0.5 with left-edge head must NOT jump; aligned new Story keeps head.
    const leftHead = { x: 40, y: 200, w: 400, h: 500 };
    const oldStory: Document = {
      ...documentInAnotherSize(source, storyTarget, planAnotherSize(source, storyTarget, 'cover', layerDocumentBounds)),
      sizeLink: { family: 'fam', size: 'story-old', fit: 'cover', keys: {}, layers: {} },
    };
    expect(placementForExistingSize(makePicture(leftHead), fromLink, oldStory, 'cover')).toEqual({ keep: null, subjectX: null });

    const rightHead = { x: 1600, y: 200, w: 500, h: 600 };
    const newStory: Document = {
      ...documentInAnotherSize(source, storyTarget, planAnotherSize(source, storyTarget, 'cover', layerDocumentBounds, null, rightHead)),
      sizeLink: { family: 'fam', size: 'story-new', fit: 'cover', keys: {}, layers: {} },
    };
    expect(placementForExistingSize(makePicture(rightHead), fromLink, newStory, 'cover').keep).toEqual(rightHead);

    // Mismatched ground scale (e.g. child-to-parent update or manually zoomed ground) must return null.
    const scaledStory: Document = {
      ...newStory,
      layers: newStory.layers.map((layer) => (layer.id === 'photo' ? { ...layer, size: { w: 2000, h: 1333 } } : layer)),
    };
    expect(placementForExistingSize(makePicture(rightHead), fromLink, scaledStory, 'cover')).toEqual({ keep: null, subjectX: null });

    // Portrait with words: onPhoto may pick an `at` different from shareToKeep that still holds `keep`.
    const midHead = { x: 950, y: 200, w: 350, h: 450 }; // shareToKeep = 0.5, visible at 0.5625 is [843.75, 1743.75]
    const look = { width: 4, height: 4, data: new Uint8Array(64).fill(200), front: null, edge: null };
    const shiftedStory: Document = {
      ...oldStory,
      layers: oldStory.layers.map((layer) => (layer.id === 'photo' ? { ...layer, offset: { x: -1800 * 0.5625, y: 0 } } : layer)),
    };
    expect(placementForExistingSize(makePicture(midHead, look), fromLink, shiftedStory, 'cover').keep).toEqual(midHead);
    // Pre-change portrait-with-words size whose crop cuts off the head still rejects `keep`.
    expect(placementForExistingSize(makePicture(leftHead, look), fromLink, oldStory, 'cover')).toEqual({ keep: null, subjectX: null });

    // Replacing the ground photo with different source dimensions keeps `keep` instead of gating on the old photo's offset.
    const replacedOldStory: Document = {
      ...oldStory,
      layers: oldStory.layers.map((layer) => (layer.id === 'photo' ? { ...layer, sourceSize: { w: 1200, h: 1800 } } : layer)),
    };
    expect(placementForExistingSize(makePicture(leftHead), fromLink, replacedOldStory, 'cover').keep).toEqual(leftHead);
  });

  it('handles delayed face lookup via settle, skips waiting on whole fit, and keeps non-face words placement steady', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', class FakeWorker {});
    const makeSample = (evenWhite: boolean) => {
      const width = 48, height = 32;
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const at = (y * width + x) * 4;
          const border = x < 4 || x >= width - 4 || y < 4 || y >= height - 4;
          const v = evenWhite && border ? 255 : (x * 17 + y * 31) % 255;
          data[at] = v; data[at + 1] = evenWhite && border ? 255 : (v + 60) % 255;
          data[at + 2] = evenWhite && border ? 255 : (v + 120) % 255; data[at + 3] = 255;
        }
      }
      return { width, height, data };
    };
    const fakeCompositor = (evenWhite: boolean) => ({
      captureCompositeSampleAsync: vi.fn(async () => makeSample(evenWhite)),
    }) as unknown as Compositor;

    type FaceResult = Awaited<ReturnType<typeof cutoutWorkerClient.runFindPrivateFacesWorker>>;
    const defer = () => {
      let resolve!: (faces: FaceResult) => void;
      const promise = new Promise<FaceResult>((res) => { resolve = res; });
      return { promise, resolve };
    };
    const spy = vi.spyOn(cutoutWorkerClient, 'runFindPrivateFacesWorker');

    // 1. Delayed face on cover photo: returns at 1500 ms with keep=null, then resolves settle once worker finishes.
    const d1 = defer();
    spy.mockReturnValueOnce(d1.promise);
    const bareDoc = { ...createBlankDocument(2400, 1600, 'Portrait'), layers: [part('photo', 0, 0, 2400, 1600)] };
    const pending = lookAtPicture(fakeCompositor(false), bareDoc, new AbortController().signal, { waitFacesMs: 1500 });
    await vi.advanceTimersByTimeAsync(1500);
    const initial = await pending;
    expect(initial?.keep).toBeNull();
    expect(initial?.settle).toBeDefined();

    d1.resolve([{ rect: { x: 1800, y: 200, w: 300, h: 360 }, mask: { width: 1, height: 1, alpha: new Uint8Array([255]) }, score: 0.99, fineness: 1 }]);
    const settled = await initial!.settle!;
    expect(settled.keep).not.toBeNull();
    expect(settled.settle).toBeUndefined();

    // 2. White-border whole-fit photo skips waiting 1500 ms and returns immediately while settling in background.
    const d2 = defer();
    spy.mockReturnValueOnce(d2.promise);
    const wholeHand = await lookAtPicture(fakeCompositor(true), bareDoc, new AbortController().signal, { waitFacesMs: 1500 });
    expect(wholeHand?.startFit).toBe('whole');
    expect(wholeHand?.settle).toBeDefined();
    d2.resolve([{ rect: { x: 1800, y: 200, w: 300, h: 360 }, mask: { width: 1, height: 1, alpha: new Uint8Array([255]) }, score: 0.99, fineness: 1 }]);
    const wholeSettled = await wholeHand!.settle!;
    expect(wholeSettled.keep).not.toBeNull();

    // 3. Delayed no-face lookup on photo with words keeps subjectX null so placementShare stays 0.5 (no redraw).
    const d3 = defer();
    spy.mockReturnValueOnce(d3.promise);
    const words = { ...part('words', 100, 500, 480, 220), text: createTextContent(2400, 1600) };
    const wordsDoc = { ...createBlankDocument(2400, 1600, 'WithWords'), layers: [part('photo', 0, 0, 2400, 1600), words] };
    const wordsPending = lookAtPicture(fakeCompositor(false), wordsDoc, new AbortController().signal, { waitFacesMs: 1500 });
    await vi.advanceTimersByTimeAsync(1500);
    const wordsInitial = await wordsPending;
    d3.resolve([]);
    const wordsSettled = await wordsInitial!.settle!;
    expect(wordsSettled.look).not.toBeNull();
    expect(wordsSettled.keep).toBeNull();
    expect(wordsSettled.subjectX).toBeNull();
    expect(placementShare(wordsSettled, { width: 1080, height: 1920 }, 'cover')).toBe(0.5);
  });
});
