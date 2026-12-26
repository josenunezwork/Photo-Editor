import { describe, expect, it } from 'vitest';
import { markedPartOfPhoto, markInPart } from '@/lib/automation/generalImage/directPicturePart';
import { laidInMark, readDirectPictureMark } from './directPictureMark';

const size = 100;
/** A mark on a 100 x 100 photo, from the pixels it covers. */
const drawn = (covers: (x: number, y: number) => boolean): Uint8Array =>
  Uint8Array.from({ length: size * size * 4 }, (_, i) => i % 4 === 3 && covers((i >> 2) % size, Math.floor((i >> 2) / size)) ? 255 : 0);

describe('where a mark lies', () => {
  it('counts what a stroke goes around, and names its middle', () => {
    const away = (x: number, y: number) => Math.hypot(x - 70, y - 30);
    const ring = readDirectPictureMark(drawn((x, y) => away(x, y) > 14 && away(x, y) < 18), size, size)!;
    expect(ring.place).toEqual({ part: 'upper-right part', y: 305, x: 705 });
    expect(ring.area[30 * size + 70]).toBe(255);
    expect(ring.area[60 * size + 20]).toBe(0);
  });

  it('names a point that lies on a bent stroke, not one beside it', () => {
    const bent = readDirectPictureMark(drawn((x, y) => (x >= 20 && x < 24 && y >= 20 && y < 80) || (y >= 76 && y < 80 && x >= 20 && x < 80)), size, size)!;
    const x = Math.floor(bent.place.x / 10), y = Math.floor(bent.place.y / 10);
    expect(bent.area[y * size + x]).toBe(255);
    expect(readDirectPictureMark(drawn(() => false), size, size)).toBeNull();
  });

  it('names a point on the thing itself when only a part goes, and lets its change run no further than the room around it', () => {
    const photo = { width: 600, height: 600 }, mark = new Float32Array(photo.width * photo.height);
    for (let y = 200; y < 320; y += 1) for (let x = 200; x < 320; x += 1) if (x < 208 || y >= 312) mark[y * photo.width + x] = 1;
    const part = markedPartOfPhoto(mark, photo, 'take-out')!, { width, height } = part.box;
    const alpha = markInPart(part, mark), rgba = new Uint8Array(alpha.length * 4);
    alpha.forEach((value, at) => { rgba[at * 4 + 3] = Math.round(value * 255); });
    const read = readDirectPictureMark(rgba, width, height)!, { area, points, within } = laidInMark(read, { share: 'marked-part', markPoints: true });
    const named = Math.floor(read.place.y * height / 1000) * width + Math.floor(read.place.x * width / 1000);
    expect([points, area[named], width < 300]).toEqual([true, 255, true]);
    expect(area.filter(value => value > 0)).toHaveLength(mark.filter(value => value > 0).length);
    expect(within!.filter(value => value > 0)).toHaveLength(part.reach!.width * part.reach!.height);
    expect([within![0], within![within!.length - 1]]).toEqual([0, 0]);
  });
});
