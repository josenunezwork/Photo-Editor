/** More room around a photo: even ground goes on past the edge, with its light and its grain. It paints no thing anew, so an edge that a thing reaches is refused. */
import { blankPicture, checkedPicture, inRange, type Picture } from './pictures';

type Side = 'left' | 'top' | 'right' | 'bottom';
const SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];
/** How far in the ground is read, at most; past that, or past the first thing, the same strip comes again, turned round. */
const DEPTH = 160, BLUR = 10;
/** A change of this much along the edge, of 255, is a thing and not light. */
const STEP = 24;
/** Fewer rows of ground than this before a thing begins, and their repeating would be seen. */
const LEAST = 12;
/** The slope of the light is read over this many rows. It darkens the ground by this share at most, and brightens it by less, so that nothing turns blank white. */
const SLOPE = 32, DARKER = 0.5, BRIGHTER = 0.12;
/** An edge of one color: nearly all of it is no farther off than this, of 255. */
const ONE_COLOR = 2, NEARLY = 0.99;

/** Averages over `radius` to both sides, along `count` numbers that lie `stride` apart. */
function smooth(values: Float32Array, start: number, count: number, stride: number, radius: number, line: Float32Array): void {
  const at = (index: number): number => values[start + Math.min(count - 1, Math.max(0, index)) * stride]!;
  let sum = 0;
  for (let index = -radius; index <= radius; index += 1) sum += at(index);
  for (let index = 0; index < count; index += 1) { line[index] = sum / (2 * radius + 1); sum += at(index + radius + 1) - at(index - radius); }
  for (let index = 0; index < count; index += 1) values[start + index * stride] = line[index]!;
}

function widenOne(picture: Picture, side: Side, more: number): Picture {
  const { data, height, width } = picture, isAcross = side === 'left' || side === 'right', isFirst = side === 'left' || side === 'top';
  const long = isAcross ? height : width, depth = Math.max(1, Math.min(DEPTH, Math.floor((isAcross ? width : height) / 3)));
  const out = blankPicture(width + (isAcross ? more : 0), height + (isAcross ? 0 : more), picture.left - (side === 'left' ? more : 0), picture.top - (side === 'top' ? more : 0));
  const shift = (side === 'left' ? more : 0) + (side === 'top' ? more * out.width : 0);
  for (let y = 0; y < height; y += 1) out.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), (y * out.width + shift) * 4);

  // `along` steps along the edge, `inward` away from it; both in pixels.
  const along = isAcross ? width : 1, inward = (isAcross ? 1 : width) * (isFirst ? 1 : -1), edge = isFirst ? 0 : isAcross ? width - 1 : (height - 1) * width;
  const outAlong = isAcross ? out.width : 1, outward = (isAcross ? 1 : out.width) * (isFirst ? -1 : 1), outEdge = shift + (isFirst ? 0 : isAcross ? width - 1 : (height - 1) * out.width);
  for (let index = 0; index < long; index += 1) if (data[(edge + index * along) * 4 + 3]! < 255) throw new Error(`The ${side} edge is clear, so there is no ground to go on with. doc.crop makes the canvas larger.`);

  const lows: Float32Array[] = [], roughest = new Float32Array(depth), line = new Float32Array(Math.max(depth, long)), window = Math.max(8, Math.round(long / 200)), wide = Math.max(BLUR, Math.round(long / 12));
  for (let channel = 0; channel < 3; channel += 1) {
    const low = new Float32Array(depth * long);
    lows.push(low);
    for (let deep = 0; deep < depth; deep += 1) for (let index = 0; index < long; index += 1) low[deep * long + index] = data[(edge + index * along + deep * inward) * 4 + channel]!;
    for (let deep = 0; deep < depth; deep += 1) smooth(low, deep * long, long, 1, BLUR, line);
    for (let index = 0; index < long; index += 1) smooth(low, index, depth, long, BLUR, line);
    for (let index = window; index < long - window; index += 1) if (Math.abs(low[index + window]! - low[index - window]!) > STEP) {
      throw new Error(`Something reaches the ${side} edge near ${isAcross ? 'y' : 'x'} ${(index + (isAcross ? picture.top : picture.left)).toString()}, and only even ground can go on. Give more room on the other sides, or tell the person.`);
    }
    for (let deep = 0; deep < depth; deep += 1) for (let index = 0; index < long; index += 1) {
      roughest[deep] = Math.max(roughest[deep]!, Math.abs(data[(edge + index * along + deep * inward) * 4 + channel]! - low[deep * long + index]!));
    }
  }
  // Only the grain in front of the first thing goes on: past it, the thing's own outline would come again beside the photo.
  const usual = [...roughest.subarray(0, LEAST)].sort((a, b) => a - b)[LEAST >> 1]!, thing = roughest.findIndex(rough => rough > usual * 1.6 + 4), ground = thing < 0 ? depth : thing;
  if (ground < LEAST) throw new Error(`Something stands right at the ${side} edge, and only even ground can go on. Give more room on the other sides, or tell the person.`);
  // Light that falls off toward the edge goes on falling, less and less, and for all colors alike.
  const fall = new Float32Array(long), run = Math.min(SLOPE, ground - 1 - BLUR), soft = more * 0.25 + 40, bright = (deep: number, index: number): number => lows[0]![deep * long + index]! + lows[1]![deep * long + index]! + lows[2]![deep * long + index]!;
  if (run >= SLOPE / 2) for (let index = 0; index < long; index += 1) fall[index] = (bright(BLUR, index) / Math.max(1, bright(BLUR + run, index)) - 1) / run;
  // On one flat color a shadow that has died out at the edge is neither falling light nor grain: gone on with, one would see where the photo ended.
  const middle = (all: Iterable<number>, share = 0.5): number => [...all].sort((a, b) => a - b)[Math.floor((long - 1) * share)]!, isOneColor = [0, 1, 2].every((channel) => { const own = Array.from({ length: long }, (_, index) => data[(edge + index * along) * 4 + channel]!), usually = middle(own); return middle(own.map((one) => Math.abs(one - usually)), NEARLY) <= ONE_COLOR; });
  const isFlat = isOneColor && middle(fall.map(Math.abs)) * run < 1 / 255;
  if (isFlat) fall.fill(0);
  smooth(fall, 0, long, 1, wide, line);
  const lit = (index: number, way: number): number => { const most = fall[index]! < 0 ? DARKER : BRIGHTER; return 1 + most * Math.tanh(fall[index]! * way / most); };
  for (const [channel, low] of lows.entries()) {
    // Further out the light along the edge grows softer, as it does on real ground.
    const far = low.slice(0, long);
    smooth(far, 0, long, 1, wide, line);
    for (let step = 0; step < more; step += 1) {
      const turn = step % (2 * ground), deep = turn < ground ? turn : 2 * ground - 1 - turn, share = Math.min(1, step / soft), way = soft * (1 - Math.exp(-step / soft));
      for (let index = 0; index < long; index += 1) {
        const grain = isFlat ? 0 : data[(edge + index * along + deep * inward) * 4 + channel]! - low[deep * long + index]!, to = (outEdge + index * outAlong + (step + 1) * outward) * 4;
        out.data[to + channel] = (low[index]! * (1 - share) + far[index]! * share) * lit(index, way) + grain;
        out.data[to + 3] = 255;
      }
    }
  }
  return out;
}

export function widen(picture: Picture, more: Partial<Record<Side, number>>): Picture {
  let now = checkedPicture(picture);
  const wrong = Object.keys(more ?? {}).find((name) => !SIDES.includes(name as Side));
  if (wrong !== undefined || !more || !SIDES.some((side) => more[side])) throw new Error('widen takes how many pixels more on each side: widen(picture, { left: 200, right: 200 }).');
  if (now.width < 32 || now.height < 32) throw new Error('This picture is too small to go on with its ground: it needs 32 pixels each way.');
  for (const side of SIDES) if (more[side]) now = widenOne(now, side, Math.round(inRange(more[side], 1, 20_000, side, 'It is in pixels.')));
  return now;
}
