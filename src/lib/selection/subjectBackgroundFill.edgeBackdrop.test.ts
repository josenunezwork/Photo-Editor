import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground } from './subjectBackgroundFill';

type Rgb = readonly [number, number, number];
const W = 320, H = 400, BACKDROP: Rgb = [255, 255, 255], BLUE: Rgb = [20, 90, 130];
const WHITE: Rgb = [255, 255, 255], LIGHT_GREY: Rgb = [242, 242, 242], DARK: Rgb = [47, 72, 88], BLACK: Rgb = [0, 0, 0];
const at = (x: number, y: number) => y * W + x;

/**
 * A cabinet (x 60-259, y 60-339) the outline covers fully, on a white studio backdrop; `paint` recolours pixels inside it.
 * `unsure`: the object model drew the outline, and these pixels of it are not sure of product.
 */
function render(background: Rgb, paint: (x: number, y: number) => Rgb | null, body: Rgb = BLUE, outline = (x: number, y: number) => x >= 60 && x < 260 && y >= 60 && y < 340,
  unsure?: (x: number, y: number) => boolean) {
  const rgba = new Uint8Array(W * H * 4).fill(255), subjectAlpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const covered = outline(x, y);
    subjectAlpha[at(x, y)] = !covered ? 0 : unsure?.(x, y) ? 230 : 255;
    rgba.set(covered ? paint(x, y) ?? body : BACKDROP, at(x, y) * 4);
  }
  const sweep = estimateStudioSweepField({ width: W, height: H, data: rgba });
  expect(sweep).not.toBeNull();
  return { rgba, ...decontaminateSubjectForeground({ width: W, height: H, rgba, subjectAlpha, background, sweep, glassBodyOnlyWhenRecognised: true, outlineFound: Boolean(unsure) }) };
}
const pixel = (plane: Uint8Array, x: number, y: number) => [...plane.slice(at(x, y) * 4, at(x, y) * 4 + 3)];
const box = (x0: number, y0: number, w: number, h: number) => (x: number, y: number) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;

describe.each([['white', WHITE], ['light grey', LIGHT_GREY], ['dark', DARK], ['black', BLACK]] as const)('backdrop-coloured patches inside a product, on %s', (_name, background) => {
  it('keeps a name plate in its own colour', () => {
    const plate = box(120, 120, 24, 10);
    const out = render(background, (x, y) => plate(x, y) ? WHITE : null);
    expect(pixel(out.foreground, 131, 125)).toEqual([255, 255, 255]);
    expect(out.alpha[at(131, 125)]).toBe(1);
  });

  it('shows the new background through a gap', () => {
    const gap = box(120, 120, 60, 50);
    const out = render(background, (x, y) => gap(x, y) ? WHITE : null), i = at(150, 145);
    const shown = pixel(out.foreground, 150, 145).map((v, c) => out.alpha[i] ? v : background[c]!);
    expect(shown).toEqual([...background]);
  });

  it('keeps a large white banner with lettering on it', () => {
    const banner = box(100, 120, 120, 50), letters = (x: number, y: number) => box(110, 130, 100, 30)(x, y) && x % 20 < 8;
    const out = render(background, (x, y) => letters(x, y) ? [30, 30, 30] : banner(x, y) ? WHITE : null);
    expect(pixel(out.foreground, 104, 124)).toEqual([255, 255, 255]);
    expect(out.alpha[at(104, 124)]).toBe(1);
  });
});

describe('what separates a plate from a gap, on dark', () => {
  const shows = (out: ReturnType<typeof render>, x: number, y: number) => pixel(out.foreground, x, y).map((v, c) => Math.round(v * out.alpha[at(x, y)]! + (1 - out.alpha[at(x, y)]!) * DARK[c]!));
  const white = (inside: (x: number, y: number) => boolean) => (x: number, y: number) => inside(x, y) ? WHITE : null;

  it('keeps a lone blank plate and counts it, since it may be a gap', () => {
    const out = render(DARK, white(box(120, 120, 24, 10)));
    expect(shows(out, 131, 125)).toEqual([...WHITE]);
    expect(out.backdropAtEdge!).toBeGreaterThan(100);
  });

  it.each([
    ['the openings of a rack', (x: number, y: number) => box(90, 90, 140, 140)(x, y) && x % 20 >= 6 && y % 20 >= 6, 98, 98],
    ['a round hole', (x: number, y: number) => (x - 150) ** 2 + (y - 150) ** 2 < 81, 150, 150],
    ['a slot thinner than a plate', box(120, 150, 24, 4), 131, 151],
  ] as const)('shows the new background through %s and holds nothing', (_name, gap, x, y) => {
    const out = render(DARK, white(gap));
    expect(shows(out, x, y)).toEqual([...DARK]);
    expect(out.backdropAtEdge).toBeUndefined();
  });

  it('takes a lone blank rectangle of a twentieth of the product for a gap, for no plate is that large', () => {
    const out = render(DARK, white(box(120, 120, 52, 40)));
    expect(shows(out, 145, 140)).toEqual([...DARK]);
    expect(out.backdropAtEdge).toBeUndefined();
  });

  it('leaves a product nearly as pale as the old backdrop whole, though noise makes flecks like small gaps in it', () => {
    // Dark handles on a pale door, each ringed by a sharpening halo in the backdrop's own colour, with a seam close by.
    const pale: Rgb = [239, 239, 239];
    const handle = (x: number, y: number) => x >= 80 && x < 240 && y >= 90 && y < 310 && (x - 80) % 40 < 8 && (y - 90) % 40 < 26;
    const halo = (x: number, y: number) => handle(x + 1, y) || handle(x - 1, y), seam = (x: number, y: number) => handle(x + 4, y) && !handle(x + 3, y) || handle(x - 4, y) && !handle(x - 3, y);
    const out = render(DARK, (x, y) => handle(x, y) ? [40, 40, 40] : halo(x, y) ? WHITE : seam(x, y) ? [200, 200, 200] : null, pale);
    expect(shows(out, 79, 100)).toEqual([...WHITE]);
    expect(out.backdropAtEdge).toBeUndefined();
  });

  it('still opens the small gaps of a product with a single such fleck', () => {
    const handle = box(80, 100, 8, 26), halo = box(79, 100, 1, 26), seam = box(76, 100, 1, 26), panel = box(60, 80, 50, 80), slot = box(150, 200, 24, 4);
    const out = render(DARK, (x, y) => handle(x, y) ? [40, 40, 40] : halo(x, y) || slot(x, y) ? WHITE : seam(x, y) ? [200, 200, 200] : panel(x, y) ? [239, 239, 239] : null);
    expect(shows(out, 161, 201)).toEqual([...DARK]);
  });

  it('shows the new background through a large gap with dust in it, the dust included', () => {
    const gap = box(120, 120, 60, 50), dust = (x: number, y: number) => x % 11 === 0 && y % 9 === 0;
    const out = render(DARK, (x, y) => gap(x, y) ? dust(x, y) ? [150, 150, 150] : WHITE : null);
    expect([shows(out, 150, 145), shows(out, 132, 126)]).toEqual([[...DARK], [...DARK]]);
    expect(out.backdropAtEdge).toBeUndefined();
  });

  it.each([
    ['fine grit, however much', (x: number, y: number) => x % 5 === 0 && y % 4 === 0],
    ['short fibres', (x: number, y: number) => x % 12 < 6 && y % 6 === 0],
    ['one long hair', (x: number, y: number) => y === 140 && x >= 130 && x < 160],
  ] as const)('still reads a large gap with %s in it as a gap', (_name, dirt) => {
    const gap = box(120, 120, 60, 50), within = box(124, 124, 52, 42);
    const out = render(DARK, (x, y) => gap(x, y) ? within(x, y) && dirt(x, y) ? [150, 150, 150] : WHITE : null);
    expect(shows(out, 151, 147)).toEqual([...DARK]);
  });

  it('does not take specks on a blank plate for lettering', () => {
    const specks = (x: number, y: number) => y === 125 && x > 121 && x < 142 && x % 5 < 3;
    const out = render(DARK, (x, y) => box(120, 120, 24, 10)(x, y) ? specks(x, y) ? [150, 150, 150] : WHITE : null);
    expect(out.backdropAtEdge!).toBeGreaterThan(100);
  });

  it('leaves the outline of a gap as it was where the new background is the old one', () => {
    expect(render(WHITE, white(box(120, 120, 60, 50))).alpha[at(150, 145)]).toBe(1);
  });

  it('keeps a printed card, whole or broken into fragments by noise, and holds nothing', () => {
    const card = box(120, 120, 30, 16), ink = (x: number, y: number) => box(124, 123, 22, 10)(x, y) && x % 8 < 3;
    for (const noisy of [false, true]) {
      const out = render(DARK, (x, y) => ink(x, y) ? [0, 0, 0] : card(x, y) ? noisy && (x + y) % 6 === 0 ? [222, 222, 222] : WHITE : null, noisy ? [205, 180, 140] : BLUE);
      expect(shows(out, 121, 121)).toEqual([...WHITE]);
      expect(out.backdropAtEdge).toBeUndefined();
    }
  });
});

describe('backdrop left along the edge', () => {
  // JPEG noise beside a hard edge: the backdrop, off its own colour and inside the outline.
  const fleck = box(60, 200, 2, 3), deep = box(60, 240, 4, 3);
  const flecks = (x: number, y: number): Rgb | null => fleck(x, y) || deep(x, y) ? [243, 255, 255] : null;

  it('is cleared where the new background would show it', () => {
    for (const background of [DARK, BLACK]) {
      const { alpha } = render(background, flecks);
      expect([alpha[at(60, 201)], alpha[at(61, 201)], alpha[at(60, 241)], alpha[at(63, 241)]]).toEqual([0, 0, 0, 0]);
      expect(alpha[at(66, 241)]).toBe(1);
    }
  });

  it('is cleared around a gap inside the product too', () => {
    const gap = box(120, 120, 60, 50), around = box(119, 119, 62, 52);
    const { alpha } = render(DARK, (x, y) => gap(x, y) ? WHITE : around(x, y) ? [205, 222, 230] : null);
    expect(alpha[at(119, 145)]!).toBeLessThan(0.5);
    expect(alpha[at(116, 145)]).toBe(1);
  });

  it('is left alone when it reaches deeper than JPEG noise does, for that is a pale part of the product', () => {
    const tab = box(60, 200, 12, 12);
    expect(render(DARK, (x, y) => tab(x, y) ? [243, 250, 250] : null).alpha[at(66, 206)]).toBe(1);
  });

  it('changes nothing on white or light grey, where nobody can see it', () => {
    for (const background of [WHITE, LIGHT_GREY]) expect(render(background, flecks).alpha[at(61, 201)]).toBe(1);
  });

  it('is not looked for on a product of nearly the same colour', () => {
    const { alpha } = render(DARK, flecks, [228, 228, 226]);
    expect(alpha[at(63, 241)]).toBe(1);
  });

  it('is measured on a leg too thin to have a middle behind the rim', () => {
    const leg = (x: number, y: number) => x >= 60 && x < 260 && y >= 60 && y < 300 || x >= 80 && x < 84 && y >= 300 && y < 340;
    const soft = (x: number, y: number): Rgb | null => y >= 300 && (x === 80 || x === 83) ? [150, 180, 198] : null;
    const dark = render(DARK, soft, BLUE, leg), white = render(WHITE, soft, BLUE, leg);
    expect(dark.alpha[at(80, 320)]!).toBeLessThan(0.75);
    expect(pixel(dark.foreground, 80, 320)[0]!).toBeLessThan(60);
    expect(dark.alpha[at(81, 320)]).toBe(1);
    expect(white.alpha[at(80, 320)]).toBe(1);
  });
});

describe('how much old backdrop would show at the edge', () => {
  // Half-mixed blobs deeper than the rim band: too far from either colour for the render to clear them.
  const blobs = (size: number) => (x: number, y: number): Rgb | null => y >= 100 && y < 300 && y % 50 < size && x >= 60 && x < 60 + size ? [205, 232, 245] : null;

  it('is reported as the distance to the new background, and only where it shows', () => {
    expect(render(DARK, blobs(4)).backdropAtEdge!).toBeGreaterThan(100);
    expect(render(WHITE, blobs(4)).backdropAtEdge).toBeUndefined();
    expect(render(LIGHT_GREY, blobs(4)).backdropAtEdge).toBeUndefined();
  });

  it('is reported from one plain blob on, and not for a single tiny one', () => {
    const one = (size: number) => (x: number, y: number) => blobs(size)(x, y) && y < 150 ? blobs(size)(x, y) : null;
    expect(render(DARK, one(4)).backdropAtEdge!).toBeGreaterThan(100);
    expect(render(DARK, (x, y) => box(62, 120, 2, 1)(x, y) ? [205, 232, 245] : null).backdropAtEdge).toBeUndefined();
  });

  it('is not added up from scattered single pixels nobody sees', () => {
    expect(render(DARK, (x, y) => x === 62 && y % 12 === 0 ? [235, 240, 243] : null, [120, 150, 165]).backdropAtEdge).toBeUndefined();
  });

  it('leaves out a tone nearer the product than the backdrop', () => {
    expect(render(DARK, (x, y) => blobs(4)(x, y) ? [165, 196, 212] : null).backdropAtEdge).toBeUndefined();
  });

  it('is found on a part that is nothing but backdrop', () => {
    const strip = (x: number, y: number) => x >= 60 && x < 260 && y >= 60 && y < 260 || x >= 150 && x < 158 && y >= 260 && y < 340;
    expect(render(DARK, (_x, y) => y >= 270 ? [226, 238, 244] : null, BLUE, strip).backdropAtEdge!).toBeGreaterThan(100);
  });

  it.each([['mid-grey', [128, 128, 128]], ['dark', DARK], ['black', BLACK]] as const)('is judged by how much is left, so a small blob is found on %s too', (_name, background) => {
    const left = (h: number) => render(background, (x, y) => box(62, 120, 2, h)(x, y) ? [205, 232, 245] : null).backdropAtEdge;
    expect([left(2) === undefined, left(3)! > 50]).toEqual([true, true]);
  });

  it.each([['mid-grey', [128, 128, 128]], ['black', BLACK]] as const)('takes a lit edge for one line on %s where its dimmer stretches do not show', (_name, background) => {
    const lit = (x: number, y: number): Rgb | null => y >= 62 && y < 64 && x >= 70 && x < 250 ? (x % 24 < 10 ? [186, 186, 186] : [170, 170, 170]) : null;
    expect(render(background, lit, [20, 20, 20]).backdropAtEdge).toBeUndefined();
  });

  it('clears a small bit that touches nothing, and counts a larger one', () => {
    const cabinet = box(60, 60, 200, 280), bit = (w: number) => box(150, 52, w, 2);
    const out = (w: number) => render(DARK, (x, y) => cabinet(x, y) ? null : [250, 252, 255], BLUE, (x, y) => cabinet(x, y) || bit(w)(x, y));
    const small = out(1), large = out(12);
    expect([small.alpha[at(150, 52)], small.backdropAtEdge]).toEqual([0, undefined]);
    expect([large.alpha[at(155, 52)], large.backdropAtEdge! > 100]).toEqual([1, true]);
    expect(small.alpha[at(150, 60)]).toBeGreaterThan(0.5);
    const pale = render(DARK, (x, y) => cabinet(x, y) ? null : [215, 215, 215], BLUE, (x, y) => cabinet(x, y) || bit(1)(x, y));
    expect(pale.alpha[at(150, 52)]).toBe(1);
  });

  it('counts only the part of a blob that shows', () => {
    const blob = (x: number, y: number): Rgb | null => box(62, 120, 2, 6)(x, y) ? (y < 121 ? [225, 242, 252] : [200, 215, 222]) : null;
    expect(render([170, 170, 170], blob).backdropAtEdge).toBeUndefined();
    expect(render(BLACK, blob).backdropAtEdge!).toBeGreaterThan(100);
  });

  it('follows the difference between the two colours', () => {
    const left = [[200, 200, 200], [128, 128, 128], [47, 72, 88], [0, 0, 0]].map(rgb => render(rgb as unknown as Rgb, blobs(4)).backdropAtEdge ?? 0);
    expect(left).toEqual([...left].sort((a, b) => a - b));
    expect(left[0]!).toBeLessThan(left[3]!);
  });

  it('counts a long unbroken line in the old backdrop\'s own colour', () => {
    expect(render(DARK, x => x >= 60 && x < 64 ? [205, 232, 245] : null).backdropAtEdge!).toBeGreaterThan(100);
  });

  it('is silent for a clean edge, a lit edge, ridged trim and a white product', () => {
    expect(render(DARK, () => null).backdropAtEdge).toBeUndefined();
    expect(render(DARK, (_x, y) => y >= 60 && y < 63 ? [180, 180, 178] : null, [20, 20, 20]).backdropAtEdge).toBeUndefined();
    expect(render(DARK, x => x < 90 && x % 4 < 2 ? [232, 236, 238] : null).backdropAtEdge).toBeUndefined();
    expect(render(DARK, () => null, [246, 246, 245]).backdropAtEdge).toBeUndefined();
  });
});

it('goes by an outline the object model drew: shade at the product\'s own edge and a pale patch in it are product, a strip of backdrop is not', () => {
  const sure = () => false, shade = (x: number, y: number): Rgb | null => box(60, 100, 4, 200)(x, y) && y % 50 < 4 ? [205, 232, 245] : null;
  expect([render(DARK, shade).backdropAtEdge! > 100, render(DARK, shade, BLUE, undefined, sure).backdropAtEdge]).toEqual([true, undefined]);
  const strip = render(DARK, x => x < 60 ? WHITE : null, BLUE, box(48, 60, 212, 280), sure);
  expect(strip.backdropAtEdge!).toBeGreaterThan(100);
  const patch = box(120, 120, 60, 50), inIt = (unsure: (x: number, y: number) => boolean) => render(DARK, (x, y) => patch(x, y) ? WHITE : null, BLUE, undefined, unsure).alpha[at(150, 145)];
  expect([inIt(sure), inIt(patch)]).toEqual([1, 0]);
});
