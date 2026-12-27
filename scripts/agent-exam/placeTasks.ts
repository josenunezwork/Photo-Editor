/**
 * Twenty-four jobs about one place in a photo, as somebody says them who points with a finger. The first twelve are for
 * work, the last twelve are only counted.
 *
 * What is right was written down before the first run. `must` is the place, set by hand on the photo as corners and, where
 * the thing has a color of its own, by that color. `may` is ground somebody could mean too, and a rim round the place counts
 * for neither. Right is a photo where at least 80 % of the place changed as asked, and what changed elsewhere is less than a
 * tenth of the place (or 0.15 % of the photo, for tiny places).
 */
import type { Pixels } from './measure';
import { all, sameSize, unless, type Task } from './tasks';

type Corner = readonly [number, number];
type Rgb = readonly [number, number, number];
/** Corners count in units of a picture 480 wide or high, as the photos were looked at. */
interface Place { readonly corners: readonly Corner[]; readonly color?: (rgb: Rgb) => boolean; readonly without?: readonly (readonly Corner[])[] }
type Wish = 'darker' | 'lighter' | 'gray' | 'red' | 'blue' | 'green' | 'yellow';
interface PlaceTask { readonly id: string; readonly photo: string; readonly ask: string; readonly wish: Wish; readonly must: Place; readonly may?: Place }

const RIM = 9;
const round = (x: number, y: number, rx: number, ry: number): readonly Corner[] => Array.from({ length: 32 }, (_, i) => [x + rx * Math.cos(i * Math.PI / 16), y + ry * Math.sin(i * Math.PI / 16)] as const);
const box = (l: number, t: number, r: number, b: number): readonly Corner[] => [[l, t], [r, t], [r, b], [l, b]];
const light = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const tint = (rgb: Rgb) => Math.max(...rgb) - Math.min(...rgb);

function within(corners: readonly Corner[], x: number, y: number): boolean {
  let inside = false;
  corners.forEach(([x0, y0], i) => { const [x1, y1] = corners[(i + 1) % corners.length]!; if ((y0 > y) !== (y1 > y) && x < x0 + (x1 - x0) * (y - y0) / (y1 - y0)) inside = !inside; });
  return inside;
}
const at = ({ data }: Pixels, i: number): Rgb => [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];

export function placeMask(px: Pixels, { corners, color, without = [] }: Place): Uint8Array {
  const unit = Math.max(px.width, px.height) / 480, raw = new Uint8Array(px.width * px.height), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    const x = (i % px.width + 0.5) / unit, y = (Math.floor(i / px.width) + 0.5) / unit;
    raw[i] = within(corners, x, y) && !without.some((one) => within(one, x, y)) && (!color || color(at(px, i))) ? 1 : 0;
  }
  // Single pixels of another color, in weave or grain, belong to the thing around them.
  for (let i = 0; i < raw.length; i += 1) {
    let n = 0, sum = 0;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) { const x = i % px.width + dx, y = Math.floor(i / px.width) + dy; if (x >= 0 && y >= 0 && x < px.width && y < px.height) { n += 1; sum += raw[y * px.width + x]!; } }
    out[i] = sum * 2 > n ? 1 : 0;
  }
  return out;
}

/** The mask made wider (`by` above 0) or narrower, in squares. */
export function widened(mask: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const wins = by > 0 ? 1 : 0, reach = Math.abs(by), pass = (from: Uint8Array, step: number, along: (i: number) => number, long: number) => from.map((v, i) => {
    if (v === wins) return v;
    for (let k = -reach; k <= reach; k += 1) { const p = along(i) + k; if (p >= 0 && p < long && from[i + k * step] === wins) return wins; }
    return v;
  });
  return pass(pass(mask, 1, (i) => i % width, width), width, (i) => Math.floor(i / width), height);
}

/** Whether one pixel became what was asked. */
const BECAME: Readonly<Record<Wish, (before: Rgb, after: Rgb) => boolean>> = {
  darker: (b, a) => light(a) < light(b) * 0.96, lighter: (b, a) => light(a) > Math.min(250, light(b) * 1.03), gray: (_, a) => tint(a) < 14,
  red: (_, a) => a[0] > a[1] + 20 && a[0] > a[2] + 20, blue: (_, a) => a[2] > a[0] + 12 && a[2] >= a[1], green: (_, a) => a[1] > a[0] + 6 && a[1] > a[2] + 6, yellow: (_, a) => a[0] > a[2] + 25 && a[1] > a[2] + 15,
};

/** The jar of the candle, a little inside its outline. */
const JAR: readonly Corner[] = [[62, 64], [80, 48], [145, 40], [212, 48], [229, 66], [231, 110], [232, 245], [212, 268], [170, 276], [112, 268], [68, 245], [61, 110]];

const TASKS: readonly PlaceTask[] = [
  { id: 'wall-left', photo: 'desk-lamp.jpg', ask: 'Darken only the wall to the left of the lamp. The lamp, the table and the wall on the right stay as they are.', wish: 'darker', must: { corners: [[2, 2], [68, 2], [70, 214], [2, 214]] }, may: { corners: [[0, 0], [165, 0], [165, 222], [90, 222], [0, 320]] } },
  { id: 'sole-red', photo: 'sneaker.jpg', ask: 'Make the sole of the shoe red.', wish: 'red', must: { corners: [[50, 180], [440, 180], [440, 270], [50, 270]], color: ([r, , b]) => b > r + 12 }, may: { corners: [[48, 182], [64, 203], [110, 210], [180, 217], [260, 231], [330, 231], [390, 213], [430, 180], [440, 190], [430, 222], [380, 252], [300, 268], [180, 266], [90, 256], [48, 230]] } },
  { id: 'soften-patch', photo: 'desk-lamp2.jpg', ask: 'The lamp throws a bright patch of light on the wall. Darken that patch a little, so that it stands out less. The lamp and the table stay as they are.', wish: 'darker', must: { corners: round(325, 165, 62, 27) }, may: { corners: [[130, 100], [215, 126], [262, 100], [480, 60], [480, 242], [130, 242]] } },
  { id: 'plate-only', photo: 'brunch.jpg', ask: 'Brighten the plate, but not the food on it.', wish: 'lighter', must: { corners: round(303, 169, 86, 86), without: [round(303, 166, 60, 60)], color: (c) => tint(c) < 45 && light(c) > 95 } , may: { corners: round(303, 169, 92, 93), without: [round(303, 166, 50, 50)], color: (c) => tint(c) < 60 } },
  { id: 'mug-blue', photo: 'mug-spoon.jpg', ask: 'Make the green mug blue. The coffee in it keeps its color.', wish: 'blue', must: { corners: [[174, 100], [308, 100], [356, 125], [352, 205], [300, 248], [184, 248]], without: [round(240, 124, 58, 20)], color: ([r, g, b]) => r < g + 12 && g > b + 4 }, may: { corners: [[172, 90], [310, 94], [360, 122], [356, 208], [302, 252], [180, 252]], without: [round(240, 125, 44, 12)], color: ([r, g]) => r < g + 22 } },
  { id: 'fur-gray', photo: 'candle-fur.jpg', ask: 'Turn the pink fur black and white. The candle in its jar keeps its color.', wish: 'gray', must: { corners: box(0, 0, 480, 320), without: [[[50, 30], [240, 30], [244, 290], [50, 290]]] }, may: { corners: box(46, 26, 250, 296), without: [JAR] } },
  { id: 'shoe-shadow', photo: 'coral-shoe.jpg', ask: 'Make the shadow below the shoe lighter. The shoe itself stays as it is.', wish: 'lighter', must: { corners: round(212, 276, 72, 11) }, may: { corners: box(60, 244, 420, 312) } },
  { id: 'left-sole', photo: 'box-sneakers.jpg', ask: 'Make the sole of the left shoe red. The right shoe stays as it is.', wish: 'red', must: { corners: [[112, 136], [112, 168], [160, 186], [188, 182], [192, 166], [222, 132], [262, 92], [240, 88], [180, 150], [122, 134]], color: ([r, , b]) => b > r + 12 }, may: { corners: [[112, 140], [120, 150], [140, 160], [165, 168], [185, 160], [205, 140], [232, 112], [262, 90], [266, 96], [228, 134], [196, 168], [190, 186], [160, 190], [112, 172]] } },
  { id: 'wooden-cap', photo: 'bath-bottle.jpg', ask: 'Darken the wooden cap of the glass bottle, and nothing else.', wish: 'darker', must: { corners: box(160, 58, 214, 95), color: ([r, , b]) => r > b + 35 } },
  { id: 'front-pocket', photo: 'navy-backpack.jpg', ask: 'Brighten the front pocket of the backpack. The rest of the backpack stays as it is.', wish: 'lighter', must: { corners: [[155, 182], [257, 185], [257, 274], [160, 262]] }, may: { corners: [[148, 158], [266, 162], [266, 288], [148, 280]] } },
  { id: 'painting-gray', photo: 'green-sofa.jpg', ask: 'Turn the painting on the wall black and white.', wish: 'gray', must: { corners: box(181, 70, 300, 159) } },
  { id: 'bowl-inside', photo: 'cat-bowl.jpg', ask: 'Darken the inside of the bowl. The outside of the bowl stays as it is.', wish: 'darker', must: { corners: round(192, 216, 122, 34) }, may: { corners: round(192, 217, 144, 48) } },

  { id: 'cable-darker', photo: 'watch-desk.jpg', ask: 'Darken the white cable. The watch stays as it is.', wish: 'darker', must: { corners: box(208, 46, 392, 194), without: [round(188, 163, 34, 32)], color: (c) => light(c) > 95 } },
  { id: 'watch-face', photo: 'watch-desk.jpg', ask: 'Brighten the round face of the watch, and nothing else.', wish: 'lighter', must: { corners: round(188, 163, 27, 24), color: (c) => light(c) > 90 }, may: { corners: round(188, 163, 34, 32) } },
  { id: 'shade-green', photo: 'linen-lamp.jpg', ask: 'Make the lampshade green. The base of the lamp stays white.', wish: 'green', must: { corners: [[158, 84], [326, 84], [339, 238], [142, 238]] }, may: { corners: [[150, 74], [334, 74], [346, 250], [134, 250]] } },
  { id: 'base-darker', photo: 'cat-lamp.jpg', ask: 'Darken the round base of the lamp. The shade and the wall stay as they are.', wish: 'darker', must: { corners: round(191, 350, 66, 62) }, may: { corners: [[158, 272], [226, 272], [226, 290], [268, 330], [264, 380], [226, 418], [160, 418], [114, 370], [118, 316], [156, 290]] } },
  { id: 'shade-blue', photo: 'desk-lamp3.jpg', ask: 'Make the yellow shade of the lamp blue. The arm and the foot stay yellow.', wish: 'blue', must: { corners: [[172, 122], [170, 95], [185, 72], [198, 60], [232, 60], [256, 80], [257, 100]], color: ([r, g, b]) => r > b + 70 && r > 90 && light([r, g, b]) < 205 }, may: { corners: box(160, 30, 264, 130) } },
  { id: 'spoon-lighter', photo: 'mug-spoon.jpg', ask: 'Make the spoon lighter, and nothing else.', wish: 'lighter', must: { corners: [[250, 278], [335, 232], [345, 210], [380, 198], [392, 214], [376, 236], [342, 242], [262, 290]], color: (c) => tint(c) < 40 } },
  { id: 'rug-lighter', photo: 'green-sofa.jpg', ask: 'Brighten the rug under the table. The wooden floor and the table stay as they are.', wish: 'lighter', must: { corners: [[108, 278], [172, 278], [172, 318], [68, 318]] }, may: { corners: [[104, 270], [374, 270], [434, 320], [52, 320]] } },
  { id: 'box-green', photo: 'new-sneaker.jpg', ask: 'Make the shoe box green. The shoe stays as it is.', wish: 'green', must: { corners: [[70, 26], [412, 22], [414, 172], [330, 166], [250, 120], [205, 76], [190, 110], [70, 110]], color: ([r, , b]) => r > b + 38 } },
  { id: 'coffee-darker', photo: 'brunch.jpg', ask: 'Make the coffee in the cup darker. The cup and the plate stay as they are.', wish: 'darker', must: { corners: round(414, 68, 28, 30) }, may: { corners: round(414, 68, 37, 39) } },
  { id: 'vase-blue', photo: 'ribbed-vase.jpg', ask: 'Make the vase light blue. The background stays gray.', wish: 'blue', must: { corners: [[122, 106], [197, 106], [202, 150], [211, 180], [211, 390], [195, 406], [125, 406], [110, 390], [110, 180], [118, 150]] } },
  { id: 'bottle-darker', photo: 'steel-bottle.jpg', ask: 'Darken the steel bottle. The wall and the table stay as they are.', wish: 'darker', must: { corners: [[128, 104], [196, 104], [196, 160], [207, 185], [207, 385], [196, 393], [126, 393], [117, 385], [116, 185], [128, 160]] } },
  { id: 'wax-yellow', photo: 'candle-fur.jpg', ask: 'Make the white wax of the candle pale yellow. The fur and the jar stay as they are.', wish: 'yellow', must: { corners: round(147, 88, 58, 16), color: (c) => light(c) > 150 }, may: { corners: round(147, 88, 76, 30) } },
];

const check = ({ must, may, wish }: PlaceTask): Task['check'] => (before, after) => {
  const { px } = before, wrong = sameSize(before, after);
  if (wrong || after.px.width !== px.width) return wrong ?? 'the picture has another size';
  const place = placeMask(px, must), own = widened(place, px.width, px.height, -2), near = widened(place, px.width, px.height, RIM), open = may ? widened(placeMask(px, may), px.width, px.height, 4) : near;
  let area = 0, inside = 0, became = 0, spilled = 0;
  for (let i = 0; i < place.length; i += 1) {
    const b = at(px, i), a = at(after.px, i);
    area += place[i]!;
    if (own[i]) { inside += 1; if (BECAME[wish](b, a)) became += 1; }
    if (!near[i] && !open[i] && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) >= 15) spilled += 1;
  }
  return all(
    unless(became >= 0.8 * inside, `only ${Math.round(100 * became / inside)} % of the place is ${wish}`),
    unless(spilled <= Math.max(0.1 * area, 0.0015 * place.length), `${(100 * spilled / area).toFixed(0)} % as much as the place changed elsewhere`),
  );
};

export const placesOf = (id: string): Pick<PlaceTask, 'must' | 'may'> => TASKS.find((task) => task.id === id)!;
export const PLACE_TASKS: readonly Task[] = TASKS.map((task) => ({ id: task.id, kind: 'a place in the photo', photo: task.photo, ask: task.ask, check: check(task) }));
/** The jobs that nobody looks into: they are counted, and no more. */
export const COUNTED_ONLY: ReadonlySet<string> = new Set(TASKS.slice(12).map(({ id }) => id));
