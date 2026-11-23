import { describe, expect, it } from 'vitest';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { generalImageRetainedFrameMatte, measureGeneralImageFramingMargins } from './framingRaster';
import { readLocalFrameRequest } from './localFrameRequest';
import { prepareLocalPhotoFrame, renderRetainedLocalPhotoFrame } from './localFrameRunner';
import { separateFramingCastShadow } from './localFrameSubject';
import { encodeGeneralImagePixels } from './pixels';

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

  it('parses catalogue aspect ratios and background extension while refusing compound edits', () => {
    expect(readLocalFrameRequest('Make it a 4:5 portrait. Center the product.')).toMatchObject({ ratio: { width: 4, height: 5 } });
    expect(readLocalFrameRequest('Extend the background to fill a square.')).toMatchObject({ square: true, background: null });
    expect(readLocalFrameRequest('Make it a 4:5 portrait. Remove the badge.')).toBeNull();
    expect(readLocalFrameRequest('Make it 2000 × 2000 on white.')).toMatchObject({ size: { width: 2000, height: 2000 }, background: { kind: 'solid' } });
  });
});
