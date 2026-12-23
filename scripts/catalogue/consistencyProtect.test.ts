import { describe, expect, it } from 'vitest';
import type { DecodedSource } from '../marketplaceBatch/decode';
import { correct, cutout, KEEP_TONE_UNSURE_REASON, setTarget } from './consistency';

const SIZE = 240;
type Rgb = readonly [number, number, number];

/** A brown box with a label on a flat backdrop, with a soft shadow under it. */
function drawBox(backdrop: number, label: Rgb): DecodedSource {
  const rgba = new Uint8Array(SIZE * SIZE * 4).fill(255);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const box = x >= 70 && x < 170 && y >= 50 && y < 180, onLabel = x >= 95 && x < 145 && y >= 85 && y < 140;
    const shade = 30 * Math.exp(-(((x - 120) / 50) ** 2) - ((y - 184) / 10) ** 2), v = backdrop - shade;
    rgba.set(onLabel ? label : box ? [120, 84, 50] : [v, v, v], (y * SIZE + x) * 4);
  }
  return { width: SIZE, height: SIZE, rgba, orientation: 1, format: 'png', alphaInput: false };
}

function render(source: DecodedSource, keepTone: boolean) {
  const result = correct(source, setTarget([]), { width: SIZE, height: SIZE, margin: 0.1 }, cutout(source), undefined, undefined, undefined, [], keepTone);
  const { scale, translateX, translateY } = result.operations.transform;
  const at = (x: number, y: number) => { const p = (Math.round(y * scale + translateY) * SIZE + Math.round(x * scale + translateX)) * 4; return [...result.image!.rgba.slice(p, p + 3)]; };
  return { result, at };
}

describe('the product keeps its tone while the backdrop goes white', () => {
  for (const keepTone of [false, true]) {
    it(`leaves a label in the backdrop's own gray alone${keepTone ? ' with --keep-tone' : ''}`, () => {
      const { result, at } = render(drawBox(214, [216, 215, 212]), keepTone);
      expect(result.operations.mode).toBe('plain-background');
      for (const [x, y] of [[100, 90], [120, 112], [140, 135]] as const) expect(at(x, y)).toEqual([216, 215, 212]);
      expect(at(80, 60)).toEqual([120, 84, 50]);
      expect(at(30, 30)).toEqual([255, 255, 255]);
    });
  }

  it('leaves the shade around a repaired product, and between its legs, as light as the rest of the backdrop', () => {
    const source = drawBox(214, [216, 215, 212]);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const p = (y * SIZE + x) * 4, legs = y >= 150 && y < 180 && x >= 112 && x < 128;
      const away = Math.hypot(Math.max(70 - x, x - 169, 0), Math.max(50 - y, y - 179, 0));
      if (legs) source.rgba.set([189, 189, 189], p);
      else if (away) for (let c = 0; c < 3; c++) source.rgba[p + c]! -= 25 * Math.exp(-away / 6);
    }
    const { at } = render(source, false);
    expect(at(120, 112)).toEqual([216, 215, 212]);
    expect(at(67, 110)[0]).toBeGreaterThan(230);
    expect(at(120, 165)[0]).toBeGreaterThan(220);
  });

  it('does not paint a shaded opening back in gray, as between two legs', () => {
    const source = drawBox(229, [120, 84, 50]);
    for (let y = 100; y < 120; y++) for (let x = 112; x < 128; x++) source.rgba.set([194, 191, 187], (y * SIZE + x) * 4);
    expect(render(source, false).at(120, 110)[0]).toBeGreaterThan(205);
  });

  it('asks for a look when a flat panel in nearly the backdrop\'s own gray went lighter', () => {
    const { result } = render(drawBox(214, [212, 210, 207]), false);
    expect(result.withheld).toContain(KEEP_TONE_UNSURE_REASON);
  });

  it('calls a --keep-tone photo fully corrected only when nothing inside the product moved', () => {
    const source = drawBox(255, [246, 246, 244]), { result, at } = render(source, true);
    expect(result.status).toBe('corrected-fully');
    for (let y = 56; y < 174; y += 3) for (let x = 76; x < 164; x += 3) {
      if (Math.min(Math.abs(x - 95), Math.abs(x - 145), Math.abs(y - 85), Math.abs(y - 140)) < 4) continue; // the label's resampled rim
      const p = (y * SIZE + x) * 4;
      expect(at(x, y)).toEqual([...source.rgba.slice(p, p + 3)]);
    }
  });
});
