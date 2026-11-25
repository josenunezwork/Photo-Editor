import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { paidOverlayMask } from './overlayPaidMask';

const width = 180;
const height = 100;
const pixel = (x: number, y: number) => (width * y + x) * 4;
const text = ['Remove the red promotional lettering'];
function fixture() {
  const original = new Uint8Array(width * height * 4).fill(255);
  const permission = new Uint8Array(original.length);
  for (let y = 12; y < 80; y++) {
    for (let x = 11; x < 150; x++) {
      const off = pixel(x, y);
      permission[off + 3] = x === 27 ? 0 : 255;
      if (y >= 25 && y < 67 && (x >= 20 && x < 30 || x >= 100 && x < 110)) {
        original.set([202, 79, 67], off);
      }
    }
  }
  const working = original.slice();
  for (let y = 25; y < 67; y++) {
    for (let x = 20; x < 30; x++) working.fill(255, pixel(x, y), pixel(x, y) + 3);
  }
  const raster = (rgba: Uint8Array) => encodeGeneralImagePixels(width, height, rgba)!;
  return { original: raster(original), permission: raster(permission), working: raster(working), cleared: raster(new Uint8Array(original.length).fill(255)) };
}

describe('provider overlay write masks', () => {
  it('uses only support around the source strokes and intersects prior exclusions', () => {
    const { original, permission } = fixture();
    const mask = decodeGeneralImagePixels(paidOverlayMask(original, permission, text, null)!)!;
    expect(mask[pixel(25, 35) + 3]).toBe(255);
    expect(mask[pixel(105, 35) + 3]).toBe(255);
    expect(mask[pixel(27, 35) + 3]).toBe(0);
    expect(mask[pixel(65, 35) + 3]).toBe(0);
  });

  it('sends only the residual stroke when using reviewed working pixels', () => {
    const { original, permission, working, cleared } = fixture();
    const mask = decodeGeneralImagePixels(paidOverlayMask(original, permission, text, null, { pixels: working, findingScoped: true })!)!;
    expect(mask[pixel(25, 35) + 3]).toBe(0);
    expect(mask[pixel(105, 35) + 3]).toBe(255);
    expect(paidOverlayMask(original, permission, text, null, { pixels: cleared, findingScoped: true })).toBeNull();
  });

  it('includes a corroborated dark remnant only in a reviewed finding', () => {
    const { original, permission, cleared } = fixture();
    const bytes = decodeGeneralImagePixels(cleared)!;
    const remnant = pixel(105, 35);
    bytes.set([223, 223, 223], remnant);
    const pixels = encodeGeneralImagePixels(width, height, bytes)!;
    expect(paidOverlayMask(original, permission, text, null, { pixels, findingScoped: false })).toBeNull();
    const scoped = decodeGeneralImagePixels(paidOverlayMask(original, permission, text, null, { pixels, findingScoped: true })!)!;
    expect(scoped[remnant + 3]).toBe(255);
    expect(scoped[pixel(25, 35) + 3]).toBe(0);
    expect(scoped[pixel(104, 35) + 3]).toBe(0);
  });

  it('requires a known contour for an unnamed stroke instead of using the approval shape', () => {
    const { original, permission } = fixture();
    const texts = ['Remove the watermark'];
    expect(paidOverlayMask(original, permission, texts, null)).toBeNull();
    const detected = new Uint8Array(width * height);
    detected[35 * width + 25] = 255;
    detected[35 * width + 27] = 255;
    const mask = decodeGeneralImagePixels(paidOverlayMask(original, permission, texts, detected)!)!;
    expect(mask[pixel(25, 35) + 3]).toBe(255);
    expect(mask[pixel(27, 35) + 3]).toBe(0);
    expect(mask[pixel(65, 35) + 3]).toBe(0);
  });
});
