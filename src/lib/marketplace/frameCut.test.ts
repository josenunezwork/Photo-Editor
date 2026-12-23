import { describe, expect, it } from 'vitest';
import { findFrameCuts } from './frameCut';
import { chooseMarketplaceCutout, estimateStudioSweepField } from './plainBackgroundCutout';
import { measureSourceEdgeContacts } from './qualification';

const S = 320;
type Colour = readonly [number, number, number];
const STEEL: Colour = [168, 168, 170], RED: Colour = [170, 60, 50];
interface Scene { readonly top: number; readonly bottom: number; readonly colour: Colour; readonly shadow?: number }
/** A product from row `top` to row `bottom` on a softly lit white sweep, with the shadow it throws around itself. */
function photo({ top, bottom, colour, shadow = 0 }: Scene, turn: (x: number, y: number) => readonly [number, number] = (x, y) => [x, y]) {
  const rgba = new Uint8Array(S * S * 4);
  for (let v = 0; v < S; v += 1) for (let u = 0; u < S; u += 1) {
    const [x, y] = turn(u, v), inside = x >= 90 && x < 220 && y >= top && y < bottom;
    const away = Math.hypot(Math.max(0, 90 - x, x - 219), Math.max(0, top - y, y - bottom + 1));
    const paper = (252 - 6 * y / S) * (1 - shadow * Math.exp(-away / 8)), grain = (x * 7 + y * 13) % 3 - 1;
    const pixel = inside ? colour.map(c => c * (1 - 0.1 * (x - 90) / 130)) : [paper, paper, paper];
    rgba.set([...pixel.map(c => Math.min(255, Math.round(c + grain))), 255], (v * S + u) * 4);
  }
  return { width: S, height: S, rgba, data: rgba };
}
function check(source: ReturnType<typeof photo>) {
  const outline = chooseMarketplaceCutout(source, null)!.alpha;
  return { cuts: findFrameCuts(source, outline, estimateStudioSweepField(source)), outline: Math.max(...Object.values(measureSourceEdgeContacts(outline, source))) };
}

describe('findFrameCuts', () => {
  it('finds a product the photo cuts off, which its outline never shows', () => {
    const turns: Record<string, (x: number, y: number) => readonly [number, number]> = {
      bottom: (x, y) => [x, y], right: (x, y) => [y, x], top: (x, y) => [x, S - 1 - y], left: (x, y) => [y, S - 1 - x],
    };
    for (const [side, turn] of Object.entries(turns)) for (const colour of [STEEL, RED]) {
      const { cuts, outline } = check(photo({ top: 120, bottom: S + 40, colour, shadow: 0.3 }, turn));
      expect(outline).toBe(0);
      expect(cuts?.map(cut => cut.side)).toEqual([side]);
      // The product covers 0.41 of that side; the darkest shade right beside it may count too.
      expect(cuts![0]!.share).toBeGreaterThan(0.38);
      expect(cuts![0]!.share).toBeLessThan(0.55);
    }
  });

  it('leaves a whole product alone that only comes near the frame, with or without a soft shadow running out of it', () => {
    for (const gap of [2, 3, 5, 9]) for (const shadow of [0, 0.3]) for (const colour of [STEEL, RED]) {
      expect(check(photo({ top: 120, bottom: S - gap, colour, shadow })).cuts).toEqual([]);
    }
  });

  it('does not take a caption at the frame for the product', () => {
    const source = photo({ top: 90, bottom: 230, colour: RED }), outline = chooseMarketplaceCutout(source, null)!.alpha;
    for (let y = S - 6; y < S; y += 1) for (let x = 200; x < 300; x += 1) if (x % 9 < 6) source.rgba.set(RED, (y * S + x) * 4);
    expect(findFrameCuts(source, outline, null)).toEqual([]);
  });

  it('says that it cannot tell on a backdrop that is not plain', () => {
    const source = photo({ top: 90, bottom: 230, colour: RED }), outline = chooseMarketplaceCutout(source, null)!.alpha;
    for (let i = 0; i < S * S; i += 1) if (i % 5 < 2) source.rgba.set([90, 70, 40], i * 4);
    expect(findFrameCuts(source, outline, null)).toBeNull();
  });
});
