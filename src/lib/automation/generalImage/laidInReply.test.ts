// An image model draws the whole picture again. These hold the lay-in to taking only what was asked for from it: the rest
// has alpha 0, so the photo's own pixels stay there.
import { describe, expect, it } from 'vitest';
import { prepareLayIn, type LaidInReply } from './laidInReply';
import { placeReply } from './replyPlacement';

const width = 720, height = 480;
type Paint = (x: number, y: number) => number;
const wood: Paint = (x, y) => 120 + 30 * Math.sin(x / 9 + Math.sin(y / 23) * 3) + 22 * Math.sin(y / 7 + x / 31) + 14 * Math.sin((x * x + y * 3) / 900);
type Where = (x: number, y: number) => boolean;
const near = (cx: number, cy: number, reach: number): Where => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 < reach ** 2;
const box = (left: number, top: number, right: number, bottom: number): Where => (x, y) => x >= left && x < right && y >= top && y < bottom;
const not = (where: Where): Where => (x, y) => !where(x, y);
const cup = near(200, 200, 40), spoon = near(520, 320, 30);
function draw(paint: Paint, light: (value: number, channel: number) => number = value => value): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4, value = paint(x, y);
    for (let channel = 0; channel < 3; channel += 1) data[at + channel] = Math.max(0, Math.min(255, Math.round(light(value - channel * 12, channel))));
    data[at + 3] = 255;
  }
  return data;
}
const photo = draw((x, y) => (cup(x, y) || spoon(x, y) ? 235 : wood(x, y)));
/** The grain a model's own picture has against the photo, everywhere. */
const grain = (x: number, y: number) => ((x * 7 + y * 13) % 5) - 2;
const cleared = draw((x, y) => wood(x, y) + grain(x, y));
const markOn = (reach: number) => Uint8Array.from({ length: width * height }, (_, i) => (near(200, 200, reach)(i % width, Math.floor(i / width)) ? 255 : 0));
const shareAt = ({ rect, pixels }: LaidInReply, x: number, y: number) =>
  (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom ? pixels[((y - rect.top) * (rect.right - rect.left) + x - rect.left) * 4 + 3]! : 0);
const shownIn = (laid: LaidInReply, where: Where) => {
  let least = 255, most = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!where(x, y)) continue;
    const share = shareAt(laid, x, y);
    least = Math.min(least, share); most = Math.max(most, share);
  }
  return { least, most };
};
const aroundCup = near(200, 200, 75), aroundSpoon = near(520, 320, 65);
/** Of 255: nobody sees the photo through the rest. */
const SOLID = 250;

describe('laying a reply into its photo', () => {
  const layIn = prepareLayIn(photo, width, height);

  it('takes what changed and leaves the rest to the photo', () => {
    const laid = layIn(cleared);
    expect(laid.extent).toBe('part');
    expect(shownIn(laid, (x, y) => cup(x, y) || spoon(x, y)).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, (x, y) => !aroundCup(x, y) && !aroundSpoon(x, y)).most).toBe(0);
  });

  it('keeps a change inside a mark that bounds it', () => {
    const laid = layIn(cleared, { area: markOn(14), points: false });
    expect(shownIn(laid, near(200, 200, 10)).least).toBeGreaterThan(200);
    expect(shownIn(laid, (x, y) => !near(200, 200, 23)(x, y)).most).toBe(0);
    expect(laid.cut).toBe(true);
  });

  it('gives a change the little room past a hand-drawn mark that keeps it whole', () => {
    const laid = layIn(cleared, { area: markOn(25), points: false });
    expect(shownIn(laid, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, (x, y) => !aroundCup(x, y)).most).toBe(0);
    expect(laid.cut).toBe(false);
  });

  it('takes the whole thing a mark points at, and nothing else', () => {
    const laid = layIn(cleared, { area: markOn(6), points: true });
    expect(shownIn(laid, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, (x, y) => !aroundCup(x, y)).most).toBe(0);
    const { extent, cut } = layIn(cleared, { area: Uint8Array.from({ length: width * height }, (_, i) => (i % width < 20 ? 255 : 0)), points: true });
    expect({ extent, cut }).toEqual({ extent: 'nothing', cut: true });
  });

  it('stops the thing a mark points at short of the border of a part, softly, and says that it cut', () => {
    const upTo = (right: number) => Uint8Array.from({ length: width * height }, (_, i) => (i % width < right ? 255 : 0));
    const whole = layIn(cleared, { area: markOn(6), points: true, within: upTo(600) });
    expect(shownIn(whole, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(whole, (x, y) => !aroundCup(x, y)).most).toBe(0);
    expect(whole.cut).toBe(false);
    const stopped = layIn(cleared, { area: markOn(6), points: true, within: upTo(200) });
    expect(shownIn(stopped, near(180, 200, 10)).least).toBeGreaterThan(200);
    expect(shownIn(stopped, x => x > 206).most).toBe(0);
    expect(Array.from({ length: 14 }, (_, i) => shareAt(stopped, 194 + i, 200)).some(share => share > 20 && share < 230)).toBe(true);
    expect(stopped.cut).toBe(true);
  });

  it('takes the thing a mark points at whole and in the light of the photo, also when the model made all of its picture paler', () => {
    const paler = draw((x, y) => wood(x, y) + grain(x, y), value => value * 0.9 + 28);
    const laid = layIn(paler, { area: markOn(6), points: true }), { left, top, right } = laid.rect;
    expect(shownIn(laid, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, (x, y) => !aroundCup(x, y)).most).toBe(0);
    expect(laid.cut).toBe(false);
    let off = 0, n = 0;
    for (let y = 170; y < 230; y += 1) for (let x = 170; x < 230; x += 1, n += 1) off += Math.abs(laid.pixels[((y - top) * (right - left) + x - left) * 4]! - cleared[(y * width + x) * 4]!);
    expect(off / n).toBeLessThan(3);
    // Without a mark, new light everywhere may be what the words asked for.
    expect(layIn(paler).extent).toBe('whole');
  });

  // Each `thing` holds the middle of `markOn`. White is past the end of the scale, so it has no grain either.
  const white: Paint = () => 300, plain: Paint = () => 185, object = box(110, 110, 330, 370), small = box(290, 150, 450, 320);
  const behindBars: Where = (x, y) => y < 260 && (y < 40 || x % 60 < 30), lamp = box(500, 330, 700, 460);
  it.each([
    { what: 'a wall behind bars, while the model made all but the white of its picture lighter', thing: behindBars, paint: plain, around: (x: number, y: number) => (lamp(x, y) ? white : wood)(x, y), inner: (x: number, y: number) => y < 240 && (y < 25 || (x % 60 > 8 && x % 60 < 22)), rest: box(0, 310, width, height), by: [-44, -20, -38], lighter: 6 },
    { what: 'a wall, hardly bluer', thing: box(0, 0, width, 260), paint: plain, around: wood, inner: box(0, 0, width, 240), rest: box(0, 310, width, height), by: [-12, -7, 5] },
    { what: 'a thing on pure white', thing: object, paint: wood, around: white, inner: box(125, 125, 315, 355), rest: not(box(60, 60, 380, 420)), by: [-30, -8, 24] },
    { what: 'a thing on pure white, only lighter', thing: object, paint: wood, around: white, inner: box(125, 125, 315, 355), rest: not(box(60, 60, 380, 420)), by: [26, 26, 26] },
    { what: 'a thing on pure white, darker where it was light', thing: object, paint: (_: number, y: number) => 215 - (y - 110) * 0.75, around: white, inner: box(125, 125, 315, 355), rest: not(box(60, 60, 380, 420)), by: [0, 0, 0], times: 0.8 },
    { what: 'a backdrop, nine tenths of the photo', thing: not(small), paint: plain, around: wood, inner: not(box(275, 135, 465, 335)), rest: box(320, 180, 420, 290), by: [-34, -14, 6] },
  ])('takes a new colour whole and as it is, and leaves the rest to the photo: $what', ({ thing, paint, around, inner, rest, by, times = 1, lighter = 0 }) => {
    const paints: Paint = (x, y) => (thing(x, y) ? paint : around)(x, y), before = draw(paints);
    const after = draw((x, y) => paints(x, y) + grain(x, y) + lighter).map((value, at) => (at % 4 < 3 && thing((at >> 2) % width, Math.floor((at >> 2) / width)) ? value * times + by[at % 4]! : value));
    for (const mark of [null, { area: markOn(6), points: true }]) {
      const laid = prepareLayIn(before, width, height)(after, mark), { left, top, right } = laid.rect;
      expect(laid.extent).toBe('part');
      expect(laid.cut).toBe(false);
      expect(shownIn(laid, inner).least).toBeGreaterThan(SOLID);
      expect(shownIn(laid, rest).most).toBe(0);
      const at = ((200 - top) * (right - left) + 200 - left) * 4, came = (200 * width + 200) * 4;
      for (const channel of [0, 1, 2]) expect(Math.abs(laid.pixels[at + channel]! + lighter - after[came + channel]!)).toBeLessThan(4);
    }
  });

  it('puts a new place behind a thing: no patch of the old one stays, also in the gap of its handle, and the thing is the photo', () => {
    const inHandle = near(440, 170, 14), bag: Where = (x, y) => box(240, 120, 480, 400)(x, y) && !inHandle(x, y), label = near(360, 300, 12);
    // Two plain parts of the bag: a pocket hardly darker than the old place, and a side that fades into it.
    const pocket = box(240, 270, 330, 400), side = box(400, 270, 480, 400);
    const onBag: Paint = (x, y) => (label(x, y) ? 185 : pocket(x, y) ? 165 : side(x, y) ? 185 - (480 - x) * 1.25 : wood(x, y));
    const blot = (x: number, y: number, middle: number, spread: number) => Math.exp(-((x - middle) ** 2 + (y - 330) ** 2) / spread);
    const before = draw((x, y) => (bag(x, y) ? onBag(x, y) : 185));
    // The model drew the label and a blot on each plain part lighter. The new place runs from light to dark, with a light blot against
    // the bag: near x = 200 and around that blot it has the colour of the old one.
    const after = draw((x, y) => grain(x, y) + (bag(x, y)
      ? onBag(x, y) + (label(x, y) ? 24 : pocket(x, y) || side(x, y) ? 7 * (blot(x, y, 285, 900) + blot(x, y, 425, 300)) : 0)
      : 185 - (x - 200) * 0.3 + 24 * blot(x, y, 235, 300)));
    const aroundBag = box(225, 105, 495, 415), midHandle = near(440, 170, 9);
    for (const mark of [null, { area: markOn(6), points: true }]) {
      const laid = prepareLayIn(before, width, height)(after, mark), { left, top, right } = laid.rect;
      let off = 0;
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (!aroundBag(x, y) || midHandle(x, y)) {
        const at = (y * width + x) * 4, share = shareAt(laid, x, y) / 255, seen = share && laid.pixels[((y - top) * (right - left) + x - left) * 4]! * share;
        off = Math.max(off, Math.abs(before[at]! * (1 - share) + seen - after[at]!));
      }
      expect(off).toBeLessThan(6);
      expect(shownIn(laid, box(270, 210, 450, 370)).most).toBe(0);
      expect(laid.cut).toBe(false);
    }
  });

  it('leaves a marked thing its new colour, also when the thing is most of the picture', () => {
    const on = (where: Where) => Uint8Array.from({ length: width * height }, (_, i) => (where(i % width, Math.floor(i / width)) ? 255 : 0));
    const sofa = box(60, 40, 660, 440), room = draw((x, y) => (sofa(x, y) ? 110 + grain(x, y) * 6 : wood(x, y)));
    const bluer = Uint8Array.from(room, (value, at) => {
      const i = Math.floor(at / 4), channel = at % 4;
      return channel < 3 && sofa(i % width, Math.floor(i / width)) ? value + [-20, -10, 30][channel]! : value;
    });
    for (const within of [undefined, on(box(30, 20, 690, 460))]) {
      const laid = prepareLayIn(room, width, height)(bluer, { area: on(sofa), points: true, ...(within ? { within } : {}) });
      const at = ((240 - laid.rect.top) * (laid.rect.right - laid.rect.left) + 360 - laid.rect.left) * 4;
      expect([...laid.pixels.slice(at, at + 4)]).toEqual([...bluer.slice((240 * width + 360) * 4, (240 * width + 360) * 4 + 4)]);
      expect(laid.cut).toBe(false);
    }
  });

  it('shows the reply whole when its light changed everywhere, but only where a mark is, and nothing when it is the photo again', () => {
    const dusk = draw(wood, (value, channel) => value * 0.55 + channel * 25);
    expect(layIn(dusk).extent).toBe('whole');
    const part = Uint8Array.from({ length: width * height }, (_, i) => (i % width < 600 ? 255 : 0));
    for (const within of [undefined, part]) {
      const marked = layIn(dusk, { area: markOn(30), points: true, ...(within ? { within } : {}) });
      expect(shownIn(marked, (x, y) => !near(200, 200, 40)(x, y)).most).toBe(0);
      expect(marked.cut).toBe(true);
    }
    expect(layIn(draw((x, y) => (cup(x, y) || spoon(x, y) ? 235 : wood(x, y)) + grain(x, y))).extent).toBe('nothing');
  });

  it('shows a picture whole that is another one everywhere, though little or nothing in it moved far', () => {
    const paints: Paint = (x, y) => (cup(x, y) || spoon(x, y) ? 235 : wood(x, y) * (x < 360 ? 1 : 0.35));
    const lay = (reply: Uint8Array) => prepareLayIn(draw(paints), width, height)(reply).extent;
    expect(lay(draw(paints, (value, channel) => value * [1.05, 1, 0.9][channel]!)), 'warmer').toBe('whole');
    expect(lay(draw(paints, value => (value - 128) * 1.3 + 128)), 'more contrast').toBe('whole');
    expect(lay(draw(paints, (value, channel) => value * [0.62, 0.5, 0.55][channel]! + 12)), 'evening, and one half was dark already').toBe('whole');
    const brush = (along: number, across: number) => 130 + 14 * Math.sin(along * 2.1) * Math.sin(across * 0.3);
    expect(prepareLayIn(draw((x, y) => brush(x, y)), width, height)(draw((x, y) => brush(y, x))).extent, 'another style in the same colours').toBe('whole');
  });
});

it('finds how far a reply came back moved and larger, and leaves one that lies right', () => {
  const middleX = (width - 1) / 2, middleY = (height - 1) / 2, scale = 1.01;
  const moved = draw((x, y) => { const px = middleX + (x - middleX - 4) / scale, py = middleY + (y - middleY + 3) / scale; return cup(px, py) || spoon(px, py) ? 235 : wood(px, py); });
  const { dx, dy, scaleX, scaleY } = placeReply(photo, moved, width, height)!;
  // Half a pixel at each corner of the photo.
  for (const side of [-1, 1]) {
    expect(Math.abs(dx + side * middleX * scaleX - (4 + side * middleX * scale))).toBeLessThan(0.5);
    expect(Math.abs(dy + side * middleY * scaleY - (-3 + side * middleY * scale))).toBeLessThan(0.5);
  }
  expect(placeReply(photo, cleared, width, height)).toBeNull();
});
