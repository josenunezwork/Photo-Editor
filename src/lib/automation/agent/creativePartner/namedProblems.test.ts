import { describe, expect, it } from 'vitest';
import { measuredEnhancement } from './measuredEnhancement';
import { colourCastOperations, readMeasuredWish } from './namedProblems';
import { analysePhotoStatistics } from './photoStatistics';
import { sideInShade } from './sideShade';

const toLight = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toByte = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
/** Gray and white things, and a plain orange wall that takes a third of the photo, seen in this light. */
function roomPhoto(light: readonly [number, number, number], { haze = 0, shade = 1 } = {}) {
  const width = 96, height = 96, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const wall = x < width / 3, thing = !wall && Math.floor(x / 12) % 2 && Math.floor(y / 12) % 2 ? [40, 238, 90][Math.floor(x / 12) % 3]! : 0;
    const paint = thing ? [thing, thing, thing] : wall ? [190, 130, 90] : [150, 150, 150];
    data.set([...paint.map((v, c) => toByte(Math.min(1, toLight(v / 255) * light[c]! * (x < width / 2 ? shade : 1) * (1 - haze) + haze))), 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const room = (light: readonly [number, number, number], fault?: { haze?: number }) => { const photo = roomPhoto(light, fault); return analysePhotoStatistics(photo.data, undefined, photo)!; };

describe('what a person says is wrong is measured on the photo', () => {
  it.each([['yellow', [1.2, 1, 0.65]], ['blue', [0.72, 0.98, 1.4]], ['green', [0.82, 1.1, 0.76]]] as const)('takes a strong %s cast away, not a small step of it', (cast, light) => {
    const operation = colourCastOperations(room(light), cast).find(op => op.kind === 'temperature');
    if (operation?.kind !== 'temperature') throw new Error('no white balance');
    const t = operation.temperaturePermille / 1000, tint = operation.tintPermille / 1000;
    const gray = [1 + 0.3 * t + 0.06 * tint, 1 - 0.12 * tint, 1 - 0.3 * t + 0.06 * tint].map((gain, c) => gain * light[c]! ** (1 / 2.3));
    expect(Math.max(...gray) / Math.min(...gray)).toBeLessThan(1.1);
  });

  it('gives a dark photo the light it lacks, and a second request only one more step', () => {
    expect(readMeasuredWish('It’s too dark')).toBe('light');
    expect(readMeasuredWish("it's still too dark")).toBeNull();
    const [exposure] = measuredEnhancement(room([0.25, 0.25, 0.25]), 'light');
    expect(exposure).toMatchObject({ kind: 'exposure' });
    expect(Math.abs((exposure as { exposureMilliEv: number }).exposureMilliEv - 2000)).toBeLessThan(250);
    expect(measuredEnhancement({ ...room([0.25, 0.25, 0.25]), draftExposureMilliEv: 2000 }, 'light')).toEqual([{ kind: 'exposure', exposureMilliEv: 350 }]);
  });

  it('takes haze off down to a true black, once', () => {
    const hazy = room([1, 1, 1], { haze: 0.15 }), wish = readMeasuredWish('It looks washed out')!;
    const curve = measuredEnhancement(hazy, wish).find(op => op.kind === 'curves');
    expect(curve?.kind === 'curves' && curve.blackPermille).toBeLessThan(-50);
    expect(measuredEnhancement({ ...hazy, draftBendsTones: true }, wish).some(op => op.kind === 'curves' && op.blackPermille < 0)).toBe(false);
  });

  it('leaves the white ground white when a photo is too bright, and only softens a cut-off window', () => {
    const photo = (white: (x: number, y: number) => boolean) => {
      const data = new Uint8Array(96 * 96 * 4);
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) data.set(white(x, y) ? [255, 255, 255, 255] : [224, 150, 110, 255], (y * 96 + x) * 4);
      return measuredEnhancement(analysePhotoStatistics(data, undefined, { width: 96, height: 96 })!, 'dim');
    };
    expect(photo((x, y) => x < 30 || x > 66 || y < 20 || y > 80)).toMatchObject([{ kind: 'curves', whitePermille: 0 }]);
    expect(photo((x, y) => x > 60 && y < 40)).toMatchObject([{ kind: 'curves', whitePermille: -124 }]);
  });

  it('finds the side that lies in shade, and none in even light', () => {
    for (const words of ['one side is too dark', 'One side is too drak']) expect(readMeasuredWish(words)).toBe('even');
    expect(readMeasuredWish('the light side is too dark')).toBeNull();
    expect(sideInShade(roomPhoto([1, 1, 1], { shade: 0.25 }))).toMatchObject({ side: 'left' });
    expect(sideInShade({ width: 96, height: 96, data: new Uint8Array(96 * 96 * 4).fill(150) })).toBeNull();
  });
});
