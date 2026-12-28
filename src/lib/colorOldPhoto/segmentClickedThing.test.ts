import { describe, expect, it } from 'vitest';

import { coverArea } from '@/lib/colorOldPhoto/coverUnder';
import { prepareFinderPhoto } from '@/lib/colorOldPhoto/prepareFinderPhoto';
import { chooseFoundCover, refineOutlinedCover } from '@/lib/colorOldPhoto/refineOutlinedCover';
import { combineCovers, connectedCoverAt, coverIoU, segmentClickedThing, type PersonClassMaps } from '@/lib/colorOldPhoto/segmentClickedThing';
import { renderNaturalTintPatch, rgbToOklab } from '@/lib/hand/naturalTint';
import { LINEAR } from '@/lib/hand/patch';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { findLines } from '@/lib/restoreOldPhoto/findLines';

const W = 200, H = 160;

function makePhoto(fn: (x: number, y: number) => readonly [number, number, number]): HandPhoto {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = fn(x, y);
    data.set([r, g, b, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}

function rectCover(x0: number, y0: number, x1: number, y1: number): HandCover {
  const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Float32Array(w * h).fill(1);
  return { rect: { x: x0, y: y0, w, h }, data };
}

describe('Color an Old Photo on damaged prints', () => {
  it('prepares a high-contrast, scratch-bridged finder copy for damaged prints while leaving clean photos untouched', () => {
    // Clean color photo with a single short bright highlight line: `findLines` sees it, and is not certain of it,
    // so the gate must leave the clean photo completely untouched (`changed: false`).
    const cleanWithCable = makePhoto((x, y) => {
      const onCable = Math.abs(y - (40 + x * 0.25)) < 1.1 && x > 70 && x < 95;
      if (onCable) return [236, 236, 236];
      return [
        Math.round((x / (W - 1)) * 255),
        Math.round((y / (H - 1)) * 255),
        Math.round(((W - 1 - x) / (W - 1)) * 240),
      ];
    });
    expect(findLines({ width: W, height: H, data: new Uint8Array(cleanWithCable.data.buffer) }, 0).length).toBeGreaterThan(0);
    const cleanRes = prepareFinderPhoto(cleanWithCable);
    expect(cleanRes.changed).toBe(false);
    expect(cleanRes.photo).toBe(cleanWithCable);

    // Faded yellowed monochrome print with a diagonal bright white scratch across its center, as uneven as torn paper: an even line is a wire.
    const damaged = makePhoto((x, y) => {
      const base = 70 + Math.round(((x + y) / (W + H)) * 90);
      const onScratch = Math.abs((y - 20) - (x - 20) * 0.7) < 1.5 + 0.7 * Math.sin(x / 7) && x > 30 && x < 170, light = 25 * Math.sin(x / 5);
      if (onScratch) return [225 + light, 222 + light, 213 + light];
      return [Math.min(255, base + 14), Math.min(255, base + 3), Math.max(0, base - 18)];
    });
    const beforeSnapshot = new Uint8ClampedArray(damaged.data);
    const prepared = prepareFinderPhoto(damaged);

    expect(prepared.changed).toBe(true);
    // Original pixels stay untouched so scratches and tone remain on the photo until removed.
    expect(damaged.data).toEqual(beforeSnapshot);

    // Contrast range expands on the finder copy while keeping warm monochrome tone (neutralizing monochrome hurts the person model).
    let minL = 255, maxL = 0;
    for (let i = 0; i < prepared.photo.data.length; i += 4) {
      const l = 0.2126 * prepared.photo.data[i]! + 0.7152 * prepared.photo.data[i + 1]! + 0.0722 * prepared.photo.data[i + 2]!;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }
    expect(maxL - minL).toBeGreaterThan(130);

    // Scratch pixel at center (100, 76) is bridged close to its neighbor luminance instead of staying white.
    const sx = 100, sy = 76;
    const scratchVal = prepared.photo.data[(sy * W + sx) * 4]!;
    const besideVal = prepared.photo.data[((sy + 14) * W + sx) * 4]!;
    expect(Math.abs(scratchVal - besideVal)).toBeLessThan(30);
  });

  it('keeps Shift-added person parts local on flat-gray ties, rim hands, and dress-sized SAM spills', () => {
    const inDress = (x: number, y: number) => x >= 75 && x <= 125 && y >= 40 && y <= 135;
    const inArm = (x: number, y: number) => x >= 126 && x <= 142 && y >= 65 && y <= 110;
    const inHand = (x: number, y: number) => x >= 48 && x <= 68 && y >= 75 && y <= 89;
    const inBody = (x: number, y: number) => inDress(x, y) || inArm(x, y) || inHand(x, y);

    const bodyData = new Float32Array(W * H);
    const faceSkin = new Uint8Array(W * H), bodySkin = new Uint8Array(W * H);
    const hair = new Uint8Array(W * H), clothes = new Uint8Array(W * H), accessories = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (inBody(x, y)) bodyData[i] = 1;
      if (inDress(x, y) || inArm(x, y)) clothes[i] = 220;
      if (inHand(x, y)) clothes[i] = 50; // < 0.4 at the outstretched hand rim
    }
    const body: HandCover = { rect: { x: 0, y: 0, w: W, h: H }, data: bodyData };
    const person: PersonClassMaps = { width: W, height: H, hair, bodySkin, faceSkin, clothes, accessories };
    const bodyPx = coverArea(body);

    const atCover = (cover: HandCover, x: number, y: number): number => {
      const cx = x - cover.rect.x, cy = y - cover.rect.y;
      return cx >= 0 && cy >= 0 && cx < cover.rect.w && cy < cover.rect.h ? cover.data[cy * cover.rect.w + cx]! : 0;
    };
    const solidPx = (cover: HandCover): number => {
      let n = 0;
      for (const v of cover.data) if (v >= 0.5) n += 1;
      return n;
    };

    // 1. Flat-gray arm matching the dress luminance exactly (130 vs 130): barrier distances tie across the whole body,
    //    yet the Shift-added arm must stay bounded below 35% of the body and never flood the dress center.
    const flatGray = makePhoto((x, y) => (inBody(x, y) ? [130, 130, 130] : [210, 210, 210]));
    const flatArm = segmentClickedThing(flatGray, { x: 134, y: 88 }, { person, found: { part: null, whole: body }, isAdded: true });
    expect(flatArm).not.toBeNull();
    expect(atCover(flatArm!.cover, 134, 88)).toBeGreaterThanOrEqual(0.5);
    expect(atCover(flatArm!.cover, 100, 90)).toBeLessThan(0.5);
    expect(solidPx(flatArm!.cover)).toBeLessThan(bodyPx * 0.35);

    // 2. Outstretched hand on the person rim where `person.any < 0.4`: stays local and defaults to `skin` (not residual `clothes`).
    const lowContrast = makePhoto((x, y) => (inArm(x, y) || inHand(x, y) ? [142, 142, 142] : inDress(x, y) ? [126, 126, 126] : [210, 210, 210]));
    const handSeg = segmentClickedThing(lowContrast, { x: 58, y: 82 }, { person, found: { part: null, whole: body }, isAdded: true });
    expect(handSeg).not.toBeNull();
    expect(handSeg!.guess).toBe('skin');
    expect(atCover(handSeg!.cover, 58, 82)).toBeGreaterThanOrEqual(0.5);
    expect(atCover(handSeg!.cover, 100, 90)).toBeLessThan(0.5);
    expect(solidPx(handSeg!.cover)).toBeLessThan(bodyPx * 0.35);

    // 3. A dress-sized SAM part spill (~47% of body, as happens on aged-old-print hand) is rejected at 35% so it stays local.
    const dressSpill = rectCover(75, 40, 125, 100); // 51*61 = 3111 px (~52% of body)
    const handSpill = segmentClickedThing(lowContrast, { x: 58, y: 82 }, { person, found: { part: dressSpill, whole: body }, isAdded: true });
    expect(handSpill).not.toBeNull();
    expect(atCover(handSpill!.cover, 58, 82)).toBeGreaterThanOrEqual(0.5);
    expect(atCover(handSpill!.cover, 100, 70)).toBeLessThan(0.5);
    expect(solidPx(handSpill!.cover)).toBeLessThan(bodyPx * 0.35);
  });

  it('isolates the clicked connected piece of a Shift-built composite cover so plain-clicking it expands instead of duplicating', () => {
    const seaMain = rectCover(10, 40, 89, 89); // 80x50 = 4000 px
    const seaSmall = rectCover(140, 50, 159, 69); // 20x20 = 400 px (disjoint)
    const combined = combineCovers(seaMain, seaSmall, 'add')!;

    // Against the full union, clicking `seaSmall` has IoU < 1/3 (0.091), which used to spawn a duplicate part on top.
    expect(coverIoU(seaSmall, combined)).toBeLessThan(1 / 3);

    // Against the connected piece at the click point, overlap is 1.0 (same piece -> expands rather than duplicating).
    const localBase = connectedCoverAt(combined, { x: 150, y: 60 });
    expect(localBase).not.toBeNull();
    expect(coverIoU(seaSmall, localBase!)).toBeGreaterThan(0.99);

    // Inside a single connected object (e.g. basket inside expanded bicycle), local piece is the whole object so IoU stays < 1/3.
    const bicycle = rectCover(20, 20, 120, 120);
    const basket = rectCover(40, 40, 65, 65);
    const localBike = connectedCoverAt(bicycle, { x: 50, y: 50 })!;
    expect(Math.max(coverIoU(basket, bicycle), coverIoU(basket, localBike))).toBeLessThan(1 / 3);
  });

  it('promotes seamless full-surface walls, rejects mismatched rectangular parts, bounds portrait halo fill to hair, and rolls off specular highlights without washing out sky or Hand tint', () => {
    const smoothWall = makePhoto((x, y) => {
      const v = Math.round(115 + (x / W) * 45 + (y / H) * 15);
      return [v, v, v];
    });
    const wallFragment = rectCover(0, 0, 95, H - 1);
    const fullWall = rectCover(0, 0, W - 1, H - 1);
    expect(chooseFoundCover(smoothWall, { part: wallFragment, whole: fullWall }, false)).toBe(fullWall);

    // A sharp-edged dark cup inside a bright wall stays as `part` rather than growing to the wall.
    const cupOnWall = makePhoto((x, y) => (x >= 70 && x <= 120 && y >= 50 && y <= 110 ? [55, 55, 55] : [205, 205, 205]));
    const cup = rectCover(70, 50, 120, 110);
    expect(chooseFoundCover(cupOnWall, { part: cup, whole: fullWall }, false)).toBe(cup);

    // Tight rectangular dark part (v=60) with a soft-focus transition adjacent to a bright region (v=200) inside a
    // non-ground `whole`: `whole \ part` lives outside `part.rect` and differs sharply in brightness, so stay on `part`.
    const softEdgePair = makePhoto((x) => {
      if (x <= 54) return [60, 60, 60];
      if (x >= 68) return [200, 200, 200];
      const v = Math.round(60 + ((x - 54) / 14) * 140);
      return [v, v, v];
    });
    const darkRect = rectCover(20, 30, 58, 120);
    const pairWhole = rectCover(20, 30, 150, 120);
    expect(chooseFoundCover(softEdgePair, { part: darkRect, whole: pairWhole }, false)).toBe(darkRect);

    // `refineOutlinedCover` closes a gray halo right beside `person.hair` without bleeding into a tone-similar mug on
    // the opposite side of the photo, a hat marked `accessories`, or matching-luminance solid hair.
    const scene = makePhoto(() => [140, 140, 140]);
    const wallData = new Float32Array(W * H).fill(1);
    const empty = () => new Uint8Array(W * H);
    const hair = empty(), faceSkin = empty(), bodySkin = empty(), clothes = empty(), accessories = empty();
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      const inHair = x >= 26 && x <= 54 && y >= 40 && y <= 76;
      const inHalo = x >= 21 && x <= 59 && y >= 35 && y <= 81;
      const inHat = x >= 26 && x <= 54 && y >= 22 && y <= 39;
      const inMug = x >= 145 && x <= 175 && y >= 60 && y <= 110;
      if (inHair) hair[i] = 240;
      if (inHat) accessories[i] = 240;
      if (inHalo || inHat || inMug) wallData[i] = 0;
    }
    const person: PersonClassMaps = { width: W, height: H, hair, bodySkin, faceSkin, clothes, accessories };
    const refined = refineOutlinedCover(scene, { rect: { x: 0, y: 0, w: W, h: H }, data: wallData }, person, 1);
    const valAt = (x: number, y: number) => {
      const cx = x - refined.rect.x, cy = y - refined.rect.y;
      return cx >= 0 && cy >= 0 && cx < refined.rect.w && cy < refined.rect.h ? refined.data[cy * refined.rect.w + cx]! : 0;
    };
    expect(valAt(23, 58)).toBeGreaterThan(0.5); // halo just outside hair is closed
    expect(valAt(160, 85)).toBeLessThan(0.05); // distant tone-similar mug untouched
    expect(valAt(40, 30)).toBeLessThan(0.05); // accessories hat untouched
    expect(valAt(40, 58)).toBeLessThan(0.10); // matching-luminance solid hair core protected

    // Specular highlight roll-off (`specularRollOff: true`) drops chroma in glints (L > 0.85) on wood while keeping
    // Hand's default tint unchanged and sparing naturally bright skies and sunlit fair skin bodies.
    const ramp = makePhoto((x) => {
      const v = Math.round((x / (W - 1)) * 255);
      return [v, v, v];
    });
    const fullBox = rectCover(10, 10, W - 11, H - 11);
    const woodTint = renderNaturalTintPatch(ramp, fullBox, {
      color: [LINEAR[196]!, LINEAR[122]!, LINEAR[92]!],
      natural: 'wood',
      amount: 1,
      scale: 1,
      softEdges: false,
      bounceLight: false,
      specularRollOff: true,
    })!;
    const chromaAt = (patch: NonNullable<ReturnType<typeof renderNaturalTintPatch>>, x: number) => {
      const px = x - patch.rect.x, py = Math.floor(patch.rect.h / 2);
      const i = (py * patch.rect.w + px) * 4;
      const [, a, b] = rgbToOklab(LINEAR[patch.data[i]!]!, LINEAR[patch.data[i + 1]!]!, LINEAR[patch.data[i + 2]!]!);
      return Math.hypot(a, b);
    };
    const midChroma = chromaAt(woodTint, Math.round(W * 0.50));
    const hiChroma = chromaAt(woodTint, Math.round(W * 0.90));
    expect(midChroma).toBeGreaterThan(0.05);
    expect(hiChroma).toBeLessThan(midChroma * 0.65);

    // Bright sky keeps identical chroma with or without `specularRollOff`.
    const brightSky = makePhoto(() => [220, 220, 220]);
    const skyDefault = renderNaturalTintPatch(brightSky, fullBox, {
      color: [LINEAR[120]!, LINEAR[170]!, LINEAR[226]!], natural: 'sky', amount: 1, scale: 1, softEdges: false, bounceLight: false,
    })!;
    const skyRoll = renderNaturalTintPatch(brightSky, fullBox, {
      color: [LINEAR[120]!, LINEAR[170]!, LINEAR[226]!], natural: 'sky', amount: 1, scale: 1, softEdges: false, bounceLight: false, specularRollOff: true,
    })!;
    expect(skyRoll.data).toEqual(skyDefault.data);
  });
});
