import { describe, expect, it } from 'vitest';
import { resampleFramingRgba } from '@/lib/marketplace/resample';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { generalImageRetainedFrameMatte, measureGeneralImageFramingMargins } from './framingRaster';
import { readLocalFrameRequest } from './localFrameRequest';
import {
  executeLocalPhotoFrame,
  executeLocalPhotoFrameForMatte,
  executeLocalPhotoFrameForPart,
  prepareLocalPhotoFrame,
  renderRetainedLocalPhotoFrame,
} from './localFrameRunner';
import { framingProductMatte, separateFramingCastShadow } from './localFrameSubject';
import { resolveMatte } from './matteExpr';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';

function studio(dx: number, dy: number, subject = [70, 32, 155, 255]) {
  const width = 220, height = 200;
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const product = x >= 67 && x < 137 && y >= 54 && y < 144;
      const cast = x >= 67 + dx && x < 137 + dx && y >= 54 + dy && y < 144 + dy;
      const i = y * width + x;
      data.set(product ? subject : cast ? [72, 52, 39, 255] : [240, 239, 238, 255], i * 4);
      if (product || cast) alpha[i] = 255;
    }
  }
  return { width, height, data, alpha };
}

describe('framing a product with a cast shadow', () => {
  it.each([[-24, 8], [24, 18], [-11, -20], [0, 25], [0, -25]])('measures the body separately from a shadow offset by %i, %i', (dx, dy) => {
    const photo = studio(dx, dy);
    const subject = separateFramingCastShadow(photo, photo.alpha, null, [240, 239, 238]);
    expect(subject).not.toBeNull();
    expect(alphaBoundingBox(subject!.alpha, photo, 31)).toEqual({ x: 67, y: 54, width: 70, height: 90 });
    expect(alphaBoundingBox(subject!.castShadow, photo, 31)).not.toBeNull();
    expect(subject!.castShadow[90 * photo.width + 100]).toBe(0);
    expect(photo.alpha[90 * photo.width + 100]).toBe(255);
  });

  it('leaves a neutral object ambiguous when the backdrop alone cannot separate its silhouette', () => {
    const photo = studio(-24, 8, [54, 54, 54, 255]);
    expect(separateFramingCastShadow(photo, photo.alpha, null, [240, 239, 238])).toBeNull();
  });

  it('centers the visible body while keeping the cast shadow in the native replay', () => {
    const photo = studio(-24, 8);
    const source = encodeGeneralImagePixels(photo.width, photo.height, photo.data)!;
    const draft = prepareLocalPhotoFrame('Make it 260 × 260 on white.', source)!;
    expect(draft?.frame.localRaster?.castShadow).toBeDefined();
    const margins = measureGeneralImageFramingMargins(generalImageRetainedFrameMatte(draft.frame)!.alpha, draft.frame.transform);
    expect(Math.abs(margins.leftMargin! - margins.rightMargin!)).toBeLessThanOrEqual(2);
    expect(Math.abs(margins.topMargin! - margins.bottomMargin!)).toBeLessThanOrEqual(2);
    const { transform } = draft.frame;
    const result = renderRetainedLocalPhotoFrame(photo, transform.output, draft.frame);
    const pixel = (x: number, y: number) => {
      const ox = Math.round((x - transform.centerX) * transform.scale + transform.output.width / 2);
      const oy = Math.round((y - transform.centerY) * transform.scale + transform.output.height / 2);
      return result.slice((oy * transform.output.width + ox) * 4, (oy * transform.output.width + ox) * 4 + 4);
    };
    expect(pixel(50, 100)[0]).toBeLessThan(125);
    expect(pixel(95, 100)).toEqual(Uint8Array.from([70, 32, 155, 255]));
  });

  it('names the shadow when room for it keeps the product from the margins asked for', () => {
    const photo = studio(-60, 8);
    const framed = (words: string) => prepareLocalPhotoFrame(words, encodeGeneralImagePixels(photo.width, photo.height, photo.data)!)!;
    const draft = framed('Make it 260 × 260 on white with 10 px margins.');
    expect(draft.frame.localRaster?.castShadow).toBeDefined();
    expect(draft.measured).not.toContain('subject-fill');
    expect(draft.marginsMissed).toBe('shadow');
    // No margin was asked for, so none was missed.
    expect(framed('Make it 260 × 260 on white.').marginsMissed).toBeNull();
  });

  it('parses catalogue aspect ratios and background extension while refusing compound edits', () => {
    expect(readLocalFrameRequest('Make it a 4:5 portrait. Center the product.')).toMatchObject({ ratio: { width: 4, height: 5 } });
    expect(readLocalFrameRequest('Extend the background to fill a square.')).toMatchObject({ square: true, background: null });
    expect(readLocalFrameRequest('Make it a 4:5 portrait. Remove the badge.')).toBeNull();
    expect(readLocalFrameRequest('Make it 2000 × 2000 on white.')).toMatchObject({ size: { width: 2000, height: 2000 }, background: { kind: 'solid' } });
  });
});

it('uses the connected product for placement and retains an in-frame detached mark', () => {
  const photo = studio(0, 0);
  for (let y = 17; y < 25; y++) {
    for (let x = 103; x < 113; x++) {
      const i = y * photo.width + x;
      photo.alpha[i] = 255;
      photo.data.set([170, 12, 30, 255], i * 4);
    }
  }
  const draft = executeLocalPhotoFrame(readLocalFrameRequest('Make it 220 × 220 on white.')!, photo, photo, {
    matte: photo.alpha, workingAlpha: photo.alpha, working: photo, refractiveTrimap: false, sourceAlphaCutout: false,
  })!;
  expect(draft.frame.transform.centerX).toBe(102);
  expect(draft.frame.transform.centerY).toBe(99);
  const inset = executeLocalPhotoFrame(readLocalFrameRequest('Replace the background with light gray.')!, photo, photo, {
    matte: photo.alpha, workingAlpha: photo.alpha, working: photo, refractiveTrimap: false, sourceAlphaCutout: false,
  })!;
  const anchor = (20 * photo.width + 108) * 4;
  expect(inset.rgba.slice(anchor, anchor + 4)).toEqual(photo.data.slice(anchor, anchor + 4));
});

it('keeps an enlarged canvas at the requested size without enlarging the source product', () => {
  const photo = studio(0, 0);
  const draft = executeLocalPhotoFrame(readLocalFrameRequest('Make it 400 × 400 on white.')!, photo, photo, {
    matte: photo.alpha, workingAlpha: photo.alpha, working: photo, refractiveTrimap: false, sourceAlphaCutout: false,
  })!;
  expect(draft.frame.requestedSize).toEqual({ width: 400, height: 400 });
  expect(draft.frame.transform.scale).toBe(1);
});

it('scales up to 4x native pixels when an explicit margin is requested and caps beyond 4x', () => {
  const photo = studio(0, 0);
  const facts = { matte: photo.alpha, workingAlpha: photo.alpha, working: photo, refractiveTrimap: false, sourceAlphaCutout: false };
  // Product height is 90 px; 10% margin on 300x300 asks for 240 px height (scale ~2.667 <= 4).
  const scaled = executeLocalPhotoFrame(readLocalFrameRequest('Make it 300 × 300 on white with 10% margins.')!, photo, photo, facts)!;
  expect(scaled.frame.transform.scale).toBeCloseTo(240 / 90, 4);
  const literal = executeLocalPhotoFrame({
    ...readLocalFrameRequest('Make it 300 × 300 on white with 10% margins.')!, marginPixels: 0,
  }, photo, photo, facts, { literalPixelMargins: true })!;
  expect(literal.frame.transform).toEqual(scaled.frame.transform);
  expect(scaled.measured).toContain('subject-fill');
  const margins = measureGeneralImageFramingMargins(photo.alpha, scaled.frame.transform);
  expect(Math.abs(margins.topMargin! - 30)).toBeLessThanOrEqual(2);
  expect(Math.abs(margins.bottomMargin! - 30)).toBeLessThanOrEqual(2);
  // Requesting 10% margin on 600x600 would need 480/90 = 5.33x; capped at 4x native scale.
  const capped = executeLocalPhotoFrame(readLocalFrameRequest('Make it 600 × 600 on white with 10% margins.')!, photo, photo, facts)!;
  expect(capped.frame.transform.scale).toBeCloseTo(4, 4);
  expect(capped.measured).not.toContain('subject-fill');
  expect([scaled.marginsMissed, capped.marginsMissed]).toEqual([null, 'enlargement']);
});

it('snaps unit-scale translation to integer pixels so fine texture copies byte-exact without sub-pixel softening', () => {
  const width = 200, height = 200;
  const data = new Uint8Array(width * height * 4).fill(255);
  const alpha = new Uint8Array(width * height);
  // Odd-width product (width 151, height 150) has fractional centerX = 95.5 -> translateX = +4.5 without snapping.
  for (let y = 25; y < 175; y++) {
    for (let x = 20; x < 171; x++) {
      const i = y * width + x;
      alpha[i] = 255;
      const stripe = (x + y) % 2 === 0 ? 40 : 210;
      data.set([stripe, stripe, stripe, 255], i * 4);
    }
  }
  const photo = { width, height, data };
  const draft = executeLocalPhotoFrame(readLocalFrameRequest('Extend the background to fill a square. Make it 200 × 200.')!, photo, photo, {
    matte: alpha, workingAlpha: alpha, working: photo, refractiveTrimap: false, sourceAlphaCutout: false,
  })!;
  const { transform } = draft.frame;
  expect(transform.scale).toBe(1);
  const tx = transform.output.width / 2 - transform.centerX;
  const ty = transform.output.height / 2 - transform.centerY;
  expect(Number.isInteger(tx)).toBe(true);
  expect(Number.isInteger(ty)).toBe(true);
  // Verify alternating 40/210 stripes survive byte-exact inside the translated product interior.
  for (let y = 35; y < 165; y += 5) {
    for (let x = 30; x < 160; x += 5) {
      const srcOff = (y * width + x) * 4;
      const dstOff = ((y + ty) * width + (x + tx)) * 4;
      expect(draft.rgba.slice(dstOff, dstOff + 4)).toEqual(data.slice(srcOff, srcOff + 4));
    }
  }
});

it('integrates the destination footprint without averaging text strokes into adjacent pixels', () => {
  const data = new Uint8Array(8 * 4 * 4).fill(255);
  for (let y = 0; y < 4; y++) for (let x = 2; x < 4; x++) {
    data.fill(0, (y * 8 + x) * 4, (y * 8 + x) * 4 + 3);
  }
  const transform = { scale: 0.5, translateX: 0, translateY: 0, canvas: { width: 4, height: 2 }, mode: 'centre' as const,
    placedBox: { left: 0, top: 0, right: 4, bottom: 2 } };
  expect([...resampleFramingRgba({ width: 8, height: 4, data }, transform)].filter((_, i) => i % 4 === 0))
    .toEqual([255, 0, 255, 255, 255, 0, 255, 255]);
});

it('unmixes pale silhouette pixels and copies the enclosed light label onto a new backdrop', () => {
  const width = 32, height = 32;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const subjectAlpha = new Uint8Array(width * height);
  for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) {
    const i = y * width + x;
    subjectAlpha[i] = x >= 13 && x <= 16 && y >= 13 && y <= 16 ? 200 : 255;
    const byte = x === 8 ? 186 : x === 14 && y === 14 ? 229 : 40;
    rgba.fill(byte, i * 4, i * 4 + 3);
  }
  const replacement = frameSubjectOnBackground({ width, height, rgba, subjectAlpha, background: [191, 191, 191], shadow: 'none',
    preserveFramingDetail: true, targetSize: { width, height },
    transform: { scale: 1, translateX: 0, translateY: 0, canvas: { width, height }, mode: 'centre',
      placedBox: { left: 8, top: 8, right: 24, bottom: 24 } } }, false);
  const at = (x: number, y: number) => replacement.rgba[(y * width + x) * 4];
  expect(at(14, 14)).toBe(229);
  expect(at(8, 11)).toBeLessThan(172);
  expect(at(7, 11)).toBe(191);
});


it('uses visible studio paper to split an artificial bridge in a placement matte', () => {
  const photo = studio(0, 0);
  for (let x = 137; x < 170; x++) photo.alpha[100 * photo.width + x] = 255;
  for (let y = 95; y < 105; y++) for (let x = 160; x < 178; x++) {
    const i = y * photo.width + x;
    photo.alpha[i] = 255;
    photo.data.set([55, 32, 160, 255], i * 4);
  }
  for (let i = 0; i < photo.alpha.length; i++) {
    if (photo.data[i * 4] === 240) photo.data.fill(255, i * 4, i * 4 + 3);
  }
  const placed = framingProductMatte(photo.alpha, photo, true);
  expect(placed[100 * photo.width + 170]).toBe(0);
  expect(placed[100 * photo.width + 130]).toBe(255);
});

it('frames with byte parity via SceneModel part and ResolvedMatte adapters', () => {
  const photo = studio(-24, 8);
  const encoded = encodeGeneralImagePixels(photo.width, photo.height, photo.data)!;
  const scene = buildTier0SceneModel({
    pixels: encoded,
    nativeSize: { width: photo.width, height: photo.height },
    documentRevision: 'frame-parity',
  })!;
  const goal = 'Make it 260 × 260 on white.';
  const req = readLocalFrameRequest(goal)!;
  const direct = prepareLocalPhotoFrame(goal, encoded)!;
  const viaScene = prepareLocalPhotoFrame(goal, encoded, { width: photo.width, height: photo.height }, scene)!;
  expect(viaScene.pixels.rgbaBase64).toBe(direct.pixels.rgbaBase64);

  const viaPart = executeLocalPhotoFrameForPart(req, scene, 'product')!;
  expect(viaPart.frame.transform).toEqual(direct.frame.transform);

  const atlas = scene.toPartAtlas();
  const resolvedMatte = resolveMatte({ pick: 1 }, undefined, atlas, 'working');
  const viaMatte = executeLocalPhotoFrameForMatte(req, scene.source, scene.geometry.native, resolvedMatte)!;
  expect(viaMatte.frame.requestedSize).toEqual({ width: 260, height: 260 });
});
