// An image model draws the whole picture again. These hold the lay-in to taking only what was asked for from it: the rest
// has alpha 0, so the photo's own pixels stay there.
import { describe, expect, it } from 'vitest';
import { prepareLayIn, type LaidInReply } from './laidInReply';
import { withoutFrame } from './replyFrame';
import { placeReply } from './replyPlacement';

/** Every place here is one in a picture of this size. The pictures have only each second point of it, which keeps the file quick. */
const wide = 720, high = 480, POINT = 2;
const width = wide / POINT, height = high / POINT;
type Paint = (x: number, y: number) => number;
const wood: Paint = (x, y) => 120 + 30 * Math.sin(x / 9 + Math.sin(y / 23) * 3) + 22 * Math.sin(y / 7 + x / 31) + 14 * Math.sin((x * x + y * 3) / 900);
type Where = (x: number, y: number) => boolean;
const near = (cx: number, cy: number, reach: number): Where => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 < reach ** 2;
const box = (left: number, top: number, right: number, bottom: number): Where => (x, y) => x >= left && x < right && y >= top && y < bottom;
const not = (where: Where): Where => (x, y) => !where(x, y);
const cup = near(200, 200, 40), spoon = near(520, 320, 30);
function eachPoint(look: (x: number, y: number, i: number) => void): void {
  for (let i = 0; i < width * height; i += 1) look((i % width) * POINT, Math.floor(i / width) * POINT, i);
}
function draw(paint: Paint, light: (value: number, channel: number) => number = value => value): Uint8Array {
  const data = new Uint8Array(width * height * 4).fill(255);
  eachPoint((x, y, i) => {
    const value = paint(x, y);
    for (let channel = 0; channel < 3; channel += 1) data[i * 4 + channel] = Math.max(0, Math.min(255, Math.round(light(value - channel * 12, channel))));
  });
  return data;
}
const photo = draw((x, y) => (cup(x, y) || spoon(x, y) ? 235 : wood(x, y)));
/** The grain a model's own picture has against the photo, everywhere. */
const grain = (x: number, y: number) => ((x * 7 + y * 13) % 5) - 2;
const cleared = draw((x, y) => wood(x, y) + grain(x, y));
/** `picture` with other colours in that place. */
function inOther(picture: Uint8Array, where: Where, colour: (value: number, channel: number) => number): Uint8Array {
  const other = new Uint8Array(picture);
  eachPoint((x, y, i) => { if (where(x, y)) for (let channel = 0; channel < 3; channel += 1) other[i * 4 + channel] = colour(picture[i * 4 + channel]!, channel); });
  return other;
}
function maskOf(where: Where): Uint8Array {
  const mask = new Uint8Array(width * height);
  eachPoint((x, y, i) => { if (where(x, y)) mask[i] = 255; });
  return mask;
}
const markOn = (reach: number, x = 200, y = 200) => maskOf(near(x, y, reach));
const valueAt = (picture: Uint8Array, x: number, y: number, channel = 0) => picture[(y / POINT * width + x / POINT) * 4 + channel]!;
/** What is laid in at a place: its colour, or with channel 3 how much of it shows. Nothing, 0, outside its rectangle. */
function laidAt({ rect: { left, top, right, bottom }, pixels }: LaidInReply, x: number, y: number, channel = 0): number {
  const px = x / POINT, py = y / POINT;
  return px >= left && px < right && py >= top && py < bottom ? pixels[((py - top) * (right - left) + px - left) * 4 + channel]! : 0;
}
const shareAt = (laid: LaidInReply, x: number, y: number) => laidAt(laid, x, y, 3);
/** What a person sees there once it lies over `under`. */
const seenAt = (laid: LaidInReply, under: Uint8Array, x: number, y: number) => valueAt(under, x, y) + (laidAt(laid, x, y) - valueAt(under, x, y)) * shareAt(laid, x, y) / 255;
const shownIn = (laid: LaidInReply, where: Where) => {
  let least = 255, most = 0;
  eachPoint((x, y) => {
    if (!where(x, y)) return;
    const share = shareAt(laid, x, y);
    least = Math.min(least, share); most = Math.max(most, share);
  });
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
    expect(shownIn(laid, not(near(200, 200, 23))).most).toBe(0);
    expect(laid.cut).toBe(true);
  });

  it('gives a change the little room past a hand-drawn mark that keeps it whole', () => {
    const laid = layIn(cleared, { area: markOn(25), points: false });
    expect(shownIn(laid, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, not(aroundCup)).most).toBe(0);
    expect(laid.cut).toBe(false);
  });

  it('takes the whole thing a mark points at, and nothing else', () => {
    const laid = layIn(cleared, { area: markOn(6), points: true });
    expect(shownIn(laid, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, not(aroundCup)).most).toBe(0);
    const { extent, cut } = layIn(cleared, { area: maskOf(x => x < 20), points: true });
    expect({ extent, cut }).toEqual({ extent: 'nothing', cut: true });
  });

  it('stops the thing a mark points at short of the border of a part, softly, and says that it cut', () => {
    const upTo = (right: number) => maskOf(x => x < right);
    const whole = layIn(cleared, { area: markOn(6), points: true, within: upTo(600) });
    expect(shownIn(whole, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(whole, not(aroundCup)).most).toBe(0);
    expect(whole.cut).toBe(false);
    const stopped = layIn(cleared, { area: markOn(6), points: true, within: upTo(200) });
    expect(shownIn(stopped, near(180, 200, 10)).least).toBeGreaterThan(200);
    expect(shownIn(stopped, x => x > 206).most).toBe(0);
    expect(Array.from({ length: 7 }, (_, i) => shareAt(stopped, 194 + i * POINT, 200)).some(share => share > 20 && share < 230)).toBe(true);
    expect(stopped.cut).toBe(true);
  });

  it('takes the thing a mark points at whole and in the light of the photo, also when the model made all of its picture paler', () => {
    const paler = draw((x, y) => wood(x, y) + grain(x, y), value => value * 0.9 + 28);
    const laid = layIn(paler, { area: markOn(6), points: true });
    expect(shownIn(laid, cup).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, not(aroundCup)).most).toBe(0);
    expect(laid.cut).toBe(false);
    let off = 0, n = 0;
    eachPoint((x, y) => { if (box(170, 170, 230, 230)(x, y)) { off += Math.abs(laidAt(laid, x, y) - valueAt(cleared, x, y)); n += 1; } });
    expect(off / n).toBeLessThan(3);
    // Without a mark, new light everywhere may be what the words asked for.
    expect(layIn(paler).extent).toBe('whole');
  });

  // Each `thing` holds the middle of `markOn`. White is past the end of the scale, so it has no grain either.
  const white: Paint = () => 300, plain: Paint = () => 185, object = box(110, 110, 330, 370), small = box(290, 150, 450, 320);
  const behindBars: Where = (x, y) => y < 260 && (y < 40 || x % 60 < 30), lamp = box(500, 330, 700, 460);
  it.each([
    { what: 'a wall behind bars, while the model made all but the white of its picture lighter', thing: behindBars, paint: plain, around: (x: number, y: number) => (lamp(x, y) ? white : wood)(x, y), inner: (x: number, y: number) => y < 240 && (y < 25 || (x % 60 > 8 && x % 60 < 22)), rest: box(0, 310, wide, high), by: [-44, -20, -38], lighter: 6 },
    { what: 'a wall, hardly bluer', thing: box(0, 0, wide, 260), paint: plain, around: wood, inner: box(0, 0, wide, 240), rest: box(0, 310, wide, high), by: [-12, -7, 5] },
    { what: 'a thing on pure white', thing: object, paint: wood, around: white, inner: box(125, 125, 315, 355), rest: not(box(60, 60, 380, 420)), by: [-30, -8, 24] },
    { what: 'a thing on pure white, only lighter', thing: object, paint: wood, around: white, inner: box(125, 125, 315, 355), rest: not(box(60, 60, 380, 420)), by: [26, 26, 26] },
    { what: 'a thing on pure white, darker where it was light', thing: object, paint: (_: number, y: number) => 215 - (y - 110) * 0.75, around: white, inner: box(125, 125, 315, 355), rest: not(box(60, 60, 380, 420)), by: [0, 0, 0], times: 0.8 },
    { what: 'a backdrop, nine tenths of the photo', thing: not(small), paint: plain, around: wood, inner: not(box(275, 135, 465, 335)), rest: box(320, 180, 420, 290), by: [-34, -14, 6] },
  ])('takes a new colour whole and as it is, and leaves the rest to the photo: $what', ({ thing, paint, around, inner, rest, by, times = 1, lighter = 0 }) => {
    const paints: Paint = (x, y) => (thing(x, y) ? paint : around)(x, y), before = draw(paints);
    const after = inOther(draw((x, y) => paints(x, y) + grain(x, y) + lighter), thing, (value, channel) => value * times + by[channel]!);
    for (const mark of [null, { area: markOn(6), points: true }]) {
      const laid = prepareLayIn(before, width, height)(after, mark);
      expect(laid.extent).toBe('part');
      expect(laid.cut).toBe(false);
      expect(shownIn(laid, inner).least).toBeGreaterThan(SOLID);
      expect(shownIn(laid, rest).most).toBe(0);
      for (const channel of [0, 1, 2]) expect(Math.abs(laidAt(laid, 200, 200, channel) + lighter - valueAt(after, 200, 200, channel))).toBeLessThan(4);
    }
  });

  it('puts a new place behind a thing: no patch of the old one stays, also in the gap of its handle, and the thing is the photo', () => {
    const inHandle = near(440, 170, 14), bag: Where = (x, y) => box(240, 120, 480, 400)(x, y) && !inHandle(x, y), label = near(360, 300, 12);
    // Two plain parts of the bag: a pocket hardly darker than the old place, and a side that fades into it.
    const pocket = box(240, 270, 330, 400), side = box(400, 270, 480, 400);
    const onBag: Paint = (x, y) => (label(x, y) ? 185 : pocket(x, y) ? 165 : side(x, y) ? 185 - (480 - x) * 0.9 : wood(x, y));
    const blot = (x: number, y: number, middle: number, spread: number) => Math.exp(-((x - middle) ** 2 + (y - 330) ** 2) / spread);
    const before = draw((x, y) => (bag(x, y) ? onBag(x, y) : 185));
    // The model drew the label and a blot on each plain part lighter. The new place runs from light to dark, with a light blot against
    // the bag: near x = 200 and around that blot it has the colour of the old one.
    const after = draw((x, y) => grain(x, y) + (bag(x, y)
      ? onBag(x, y) + (label(x, y) ? 24 : pocket(x, y) || side(x, y) ? 7 * (blot(x, y, 285, 900) + blot(x, y, 425, 300)) : 0)
      : 185 - (x - 200) * 0.3 + 24 * blot(x, y, 235, 300)));
    const aroundBag = box(225, 105, 495, 415), midHandle = near(440, 170, 9);
    // The last mark lies on the bag and says which thing goes to the new place; there nothing changed.
    for (const mark of [null, { area: markOn(6), points: true }, { area: markOn(6, 360, 185), points: true, moves: 'to-a-place' as const }]) {
      const laid = prepareLayIn(before, width, height)(after, mark);
      let off = 0;
      eachPoint((x, y) => { if (!aroundBag(x, y) || midHandle(x, y)) off = Math.max(off, Math.abs(seenAt(laid, before, x, y) - valueAt(after, x, y))); });
      expect(off).toBeLessThan(6);
      expect(shownIn(laid, box(270, 210, 450, 370)).most).toBe(0);
      expect(laid.cut).toBe(false);
    }
  });

  it('leaves a marked thing its new colour, also when the thing is most of the picture', () => {
    const sofa = box(60, 40, 660, 440), room = draw((x, y) => (sofa(x, y) ? 110 + grain(x, y) * 6 : wood(x, y)));
    const bluer = inOther(room, sofa, (value, channel) => value + [-20, -10, 30][channel]!);
    for (const within of [undefined, maskOf(box(30, 20, 690, 460))]) {
      const laid = prepareLayIn(room, width, height)(bluer, { area: maskOf(sofa), points: true, ...(within ? { within } : {}) });
      const channels = [0, 1, 2, 3];
      expect(channels.map(channel => laidAt(laid, 360, 240, channel))).toEqual(channels.map(channel => valueAt(bluer, 360, 240, channel)));
      expect(laid.cut).toBe(false);
    }
  });

  it('shows the reply whole when its light changed everywhere, but only where a mark is, and nothing when it is the photo again', () => {
    const dusk = draw(wood, (value, channel) => value * 0.55 + channel * 25);
    expect(layIn(dusk).extent).toBe('whole');
    for (const within of [undefined, maskOf(x => x < 600)]) {
      const marked = layIn(dusk, { area: markOn(30), points: true, ...(within ? { within } : {}) });
      expect(shownIn(marked, not(near(200, 200, 40))).most).toBe(0);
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

describe('a small change, a far one, and one nobody asked for', () => {
  it('takes a marked crumb away, though much else in the picture changed more', () => {
    const crumb = near(560, 90, 2.5), withCrumb = draw((x, y) => (crumb(x, y) ? 20 : cup(x, y) || spoon(x, y) ? 235 : wood(x, y)));
    for (const points of [true, false]) {
      const laid = prepareLayIn(withCrumb, width, height)(cleared, { area: markOn(6, 560, 90), points });
      expect(shownIn(laid, crumb).least).toBeGreaterThan(SOLID);
      expect(shownIn(laid, not(near(560, 90, 30))).most).toBe(0);
      expect(laid.cut).toBe(false);
    }
  });

  it('shows a marked thing where the words moved it, and says so when it only went from the mark', () => {
    const there = near(600, 110, 40), photoIn = prepareLayIn(photo, width, height);
    const elsewhere = draw((x, y) => (there(x, y) || spoon(x, y) ? 235 : wood(x, y) + grain(x, y)));
    const followed = photoIn(elsewhere, { area: markOn(14), points: true, moves: 'in-photo' });
    expect(Math.min(shownIn(followed, cup).least, shownIn(followed, there).least)).toBeGreaterThan(SOLID);
    expect(shownIn(followed, spoon).most).toBe(0);
    expect(followed.cut).toBe(false);
    // A limiting mark holds the change inside it even when the words match a move verb.
    const bounded = photoIn(elsewhere, { area: markOn(14), points: false, moves: 'in-photo' });
    expect(shownIn(bounded, not(near(200, 200, 23))).most).toBe(0);
    expect(shownIn(bounded, there).most).toBe(0);
    expect(bounded.cut).toBe(true);
    const gone = photoIn(elsewhere, { area: markOn(14), points: true });
    expect(shownIn(gone, there).most).toBe(0);
    expect(gone.cut).toBe(true);
    // "To the left" keeps out what the model painted over by itself. "By a lake" may take all around the thing with it.
    const water: Paint = (x, y) => 90 + 60 * Math.sin((x + y) / 5), below = box(0, 290, wide, high);
    const flooded = draw((x, y) => (there(x, y) ? 235 : below(x, y) ? water(x, y) : wood(x, y) + grain(x, y)));
    const [toTheLeft, byALake] = (['in-photo', 'to-a-place'] as const).map(moves => photoIn(flooded, { area: markOn(14), points: true, moves }));
    expect(shownIn(toTheLeft!, box(0, 310, wide, high)).most).toBe(0);
    expect(shownIn(byALake!, box(0, 310, wide, high)).least).toBeGreaterThan(SOLID);
    const elsewhereAtAll = draw((x, y) => (near(260, 220, 24)(x, y) ? 235 : water(x, y)));
    expect(photoIn(elsewhereAtAll, { area: markOn(14), points: true, moves: 'to-a-place' })).toMatchObject({ extent: 'whole', cut: false });
  });

  it('leaves out a frame the model drew around its picture, unless the photo or the words have one', () => {
    const inFrame = box(17, 17, wide - 17, high - 17), framed = (paint: Paint) => draw((x, y) => (inFrame(x, y) ? paint(x, y) : 254));
    const lay = (reply: Uint8Array) => { const bare = withoutFrame(reply, photo, width, height, 'take the cup off the table')!; return prepareLayIn(photo, width, height)(bare.reply, null, bare.inside); };
    const laid = lay(framed((x, y) => wood(x, y) + grain(x, y)));
    expect(shownIn(laid, (x, y) => cup(x, y) || spoon(x, y)).least).toBeGreaterThan(SOLID);
    expect(shownIn(laid, not(inFrame)).most).toBe(0);
    // Where the change itself runs to the border, it does so in its own colour.
    const darker = lay(framed((x, y) => (x < 300 ? 20 : cup(x, y) || spoon(x, y) ? 235 : wood(x, y))));
    let off = 0;
    eachPoint((x, y) => { if (x < 280) off = Math.max(off, Math.abs(seenAt(darker, photo, x, y) - 20)); });
    expect(off).toBeLessThan(6);
    const own = framed(wood);
    expect(withoutFrame(own, own, width, height, 'take the cup off the table')).toBeNull();
    expect(withoutFrame(own, photo, width, height, 'make it look like a polaroid')).toBeNull();
    for (const words of ['add a white outline around the photo', 'put a white edge around the picture', 'add a white strip around it', 'draw a white line around the photo']) {
      expect(withoutFrame(own, photo, width, height, words), words).toBeNull();
    }
    // An edge, a strip or a line in the photo is no frame, and neither is the wall a clock hangs on.
    for (const words of ['put a cup on the edge of the round table', 'remove the power lines', 'peel off the strip of tape', 'hang a clock on the wall']) {
      expect(withoutFrame(own, photo, width, height, words), words).not.toBeNull();
    }
    // A new wall may be as plain as a frame, also where the photo has no edge of its own to tell by.
    for (const words of ['paint the wall navy blue', 'make the background navy blue', 'put it in a white studio', 'make everything behind it white']) {
      expect(withoutFrame(own, photo, width, height, words), words).toBeNull();
    }
    // A box filling most of the photo already has edges on those lines, so turning its cluttered backdrop white stays.
    const product = box(36, 24, wide - 36, high - 24);
    const boxedPhoto = draw((x, y) => (product(x, y) ? 60 : wood(x, y)));
    const whiteWall = draw((x, y) => (product(x, y) ? 60 : 254));
    for (const words of ['make the background a plain white wall', 'paint the wall white', 'remove the clutter behind it', 'remove everything around the cabinet']) {
      expect(withoutFrame(whiteWall, boxedPhoto, width, height, words), words).toBeNull();
    }
    // A backdrop ends first at the thing before it, and one stripe is no frame.
    expect(withoutFrame(draw((x, y) => (box(200, 30, 500, high)(x, y) ? 90 : 254)), photo, width, height, 'white wall')).toBeNull();
    expect(withoutFrame(draw((x, y) => (y < 20 ? 254 : wood(x, y))), photo, width, height, 'a white shelf above it')).toBeNull();
  });

  describe('a cut-out', () => {
    /** How solid the thing is: whole in the middle, soft at its rim, and nothing around it. */
    const solidity = (x: number, y: number) => Math.max(0, Math.min(1, (131 - Math.hypot(x - 360, y - 240)) / 4)), inside = near(360, 240, 100);
    /** The thing in this colour before that place, as a camera would see it. */
    const before = (thing: Paint, place: Paint) => draw((x, y) => thing(x, y) * solidity(x, y) + place(x, y) * (1 - solidity(x, y)));
    const alphaAt = (x: number, y: number) => Math.round(solidity(x, y) * 255), nowhere: Paint = () => 400;
    const cutOut = before(wood, nowhere);
    eachPoint((x, y, i) => { cutOut[i * 4 + 3] = alphaAt(x, y); });
    const layInto = prepareLayIn(cutOut, width, height);

    it('has the new place behind it everywhere, also a white one, and no line of what was see-through', () => {
      const field: Paint = (x, y) => 90 + x / 12 + 12 * Math.sin(y / 11);
      // A mark on the thing says which thing is meant, and holds nothing back behind it.
      for (const [place, mark] of [[field, null], [nowhere, null], [field, { area: markOn(14, 360, 240), points: true }]] as const) {
        const reply = before((x, y) => wood(x, y) + grain(x, y), place), laid = layInto(reply, mark, null, true);
        let off = 0;
        eachPoint((x, y) => { if (alphaAt(x, y) < 250) off = Math.max(off, Math.abs(laidAt(laid, x, y) - valueAt(reply, x, y))); });
        expect(shownIn(laid, (x, y) => alphaAt(x, y) < 250).least).toBe(255);
        expect(off).toBeLessThan(8);
        expect(shownIn(laid, inside).most).toBe(0);
      }
    });

    it('stays as see-through as it is in a new colour: neither white nor what the model drew around it comes along', () => {
      const darker: Paint = (x, y) => wood(x, y) * 0.5, shade: Paint = (_, y) => 250 - y * 0.4;
      const laid = layInto(before(darker, shade));
      let off = 0;
      // By as much as it shows on any ground.
      eachPoint((x, y) => { off = Math.max(off, Math.abs(laidAt(laid, x, y) - darker(x, y)) * alphaAt(x, y) / 255); });
      expect(shownIn(laid, (x, y) => alphaAt(x, y) === 0).most).toBe(0);
      expect(shownIn(laid, (x, y) => alphaAt(x, y) > 0).least).toBeGreaterThanOrEqual(SOLID);
      expect(off).toBeLessThan(8);
    });
  });
});

it('finds how far a reply came back moved and larger, and leaves one that lies right', () => {
  // With every point: a picture of each second one has no room to look this far.
  const drawn = (paint: Paint) => Uint8Array.from({ length: wide * high * 4 }, (_, at) => (at % 4 === 3 ? 255 : paint((at >> 2) % wide, Math.floor((at >> 2) / wide))));
  const table: Paint = (x, y) => (cup(x, y) || spoon(x, y) ? 235 : wood(x, y)), before = drawn(table);
  const middleX = (wide - 1) / 2, middleY = (high - 1) / 2, scale = 1.01;
  const moved = drawn((x, y) => table(middleX + (x - middleX - 4) / scale, middleY + (y - middleY + 3) / scale));
  const { dx, dy, scaleX, scaleY } = placeReply(before, moved, wide, high)!;
  // Half a pixel at each corner of the photo.
  for (const side of [-1, 1]) {
    expect(Math.abs(dx + side * middleX * scaleX - (4 + side * middleX * scale))).toBeLessThan(0.5);
    expect(Math.abs(dy + side * middleY * scaleY - (-3 + side * middleY * scale))).toBeLessThan(0.5);
  }
  expect(placeReply(before, drawn((x, y) => wood(x, y) + grain(x, y)), wide, high)).toBeNull();
});
