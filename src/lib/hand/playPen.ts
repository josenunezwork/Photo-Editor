import { lightOfPlace } from './matchCopy';
import { LINEAR, toByte, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import type { HandCover } from './shape';
import type { HandPhoto } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

type Rgb = readonly [number, number, number];
const lightOf = (color: Rgb): number => color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722;
const linearAt = (data: ArrayLike<number>, p: number): Rgb => [LINEAR[data[p]!]!, LINEAR[data[p + 1]!]!, LINEAR[data[p + 2]!]!];

/** A color at another light. */
function tinted(light: number, color: Rgb): Rgb {
  const own = lightOf(color) || 1e-3, k = light / own, top = Math.max(...color) * k;
  // What the color cannot reach at this light goes to white, as paint in the sun does.
  const over = top > 1 ? Math.max(0, 1 - light) / Math.max(1e-6, top - light) : 1;
  return [light + (color[0] * k - light) * over, light + (color[1] * k - light) * over, light + (color[2] * k - light) * over];
}

const SAY = { clone: 'Copied it there as it is: what lies around the place is something else.', tint: 'Gave it the color and kept its light.', paint: 'Painted it.' };

/** The middle light of the place under `cover`, 0 to 1. */
function middleLight(photo: HandPhoto, { rect, data }: HandCover): number {
  const seen: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 20_000)));
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    if (data[y * rect.w + x]! > 0.6 && photo.data[p + 3]!) seen.push(lightOf(linearAt(photo.data, p)));
  }
  return Math.max(0.004, seen.sort((a, b) => a - b)[seen.length >> 1] ?? 0.2);
}

/** Changes the light of something so that its middle becomes that of `color`; light and dark keep their distance from it. */
function dye(color: Rgb, middle: number, neutralGray: boolean): (own: Rgb) => Rgb {
  // Neutral middle gray (#808080) removes color while preserving original brightness (black and white / desaturation).
  if (neutralGray) return (own) => { const light = lightOf(own); return [light, light, light]; };
  // On something much darker the folds are drawn together, or its grain would shout; on something much lighter a little of the shine stays.
  const rawInk = lightOf(color), ink = rawInk <= 0.65 || middle >= rawInk ? rawInk : Math.max(middle, 0.65 + (rawInk - 0.65) * 0.35);
  const more = ink / middle, keep = more > 4.5 ? Math.log(4.5) / Math.log(more) : 1, shine = more < 0.2 ? 0.04 : 0;
  // C1 highlight rolloff above `middle` so light or saturated tints never clip sunlit folds or specular shine to flat white.
  const slope = keep * more * (1 - middle) / Math.max(1e-4, 1 - ink);
  return (own) => {
    const light = lightOf(own);
    let mapped: number;
    if (light <= middle || slope <= 1) mapped = ink * Math.max(keep < 1 ? 0.06 : 0, light / middle) ** keep + shine * light;
    else { const x = Math.min(1, (light - middle) / Math.max(1e-4, 1 - middle)); mapped = ink + (1 - ink) * (slope * x) / (1 + (slope - 1) * x); }
    return tinted(mapped, color);
  };
}

/** The ink of a marker is a filter: print under it stays black. On a dark ground it covers a little, or nothing would show. */
function marked(color: Rgb, middle: number): (own: Rgb) => Rgb {
  const covers = 0.5 * Math.min(1, Math.max(0, (0.18 - middle) / 0.16));
  return (own) => color.map((c, i) => c * (own[i]! + (1 - own[i]!) * covers)) as unknown as Rgb;
}

/** How much lighter or darker than the photo under it a drawing is, as a ratio, and whether most of it can be seen. */
function contrastOf(photo: HandPhoto, { rect, data }: HandPatch): { readonly contrast: number; readonly shows: boolean } {
  const ratios: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 20_000)));
  let most = 0, seen = 0;
  for (let i = 3; i < data.length; i += 4) most = Math.max(most, data[i]!);
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const i = (y * rect.w + x) * 4, p = ((y + rect.y) * photo.width + x + rect.x) * 4, a = data[i + 3]!;
    if (a < most * 0.6 || !a) continue;
    const laid = [0, 1, 2].map((c) => Math.round(photo.data[p + c]! + (data[i + c]! - photo.data[p + c]!) * a / 255)), under = lightOf(linearAt(photo.data, p)) + 0.05, over = lightOf(linearAt(laid, 0)) + 0.05;
    const ratio = Math.max(under, over) / Math.min(under, over);
    ratios.push(ratio);
    if (ratio >= 2 || laid.some((v, c) => Math.abs(v - photo.data[p + c]!) >= 70)) seen += 1;
  }
  return { contrast: ratios.sort((a, b) => a - b)[ratios.length >> 1] ?? 1, shows: seen >= ratios.length * 0.6 };
}

/** Paint, tint and clone: what puts something new on the photo. */
export function playPen(task: HandTask): HandAnswer {
  const { photo, stroke } = task, tool = stroke.tool as keyof typeof SAY, { line, cover, mix, note, numbers } = strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const { rect } = cover, data = new Uint8ClampedArray(rect.w * rect.h * 4), color = linearAt(stroke.color, 0), middle = middleLight(photo, cover), marker = tool === 'paint' && stroke.pen === 'marker';
  const neutralGray = stroke.color[0] === stroke.color[1] && stroke.color[1] === stroke.color[2] && Math.abs(stroke.color[0] - 128) <= 2;
  const ink = tool === 'tint' ? dye(color, middle, neutralGray) : marker ? marked(color, middle) : () => color, amount = stroke.amount * (marker ? 0.75 : 1);
  const dx = tool === 'clone' ? Math.round(stroke.from!.x - line[0]!.x) : 0, dy = tool === 'clone' ? Math.round(stroke.from!.y - line[0]!.y) : 0;
  const light = tool === 'clone' ? lightOfPlace(photo, cover, dx, dy, stroke.area ? Math.min(rect.w, rect.h) / 2 : stroke.size) : null;
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, v = cover.data[i / 4]! * amount, px = x + rect.x + dx, py = y + rect.y + dy;
    if (!(v > 0.002) || px < 0 || py < 0 || px >= photo.width || py >= photo.height) continue;
    const p = (py * photo.width + px) * 4, opaque = tool === 'paint' ? 1 : photo.data[p + 3]! / 255;
    if (!opaque) continue;
    const own = linearAt(photo.data, p), more = light?.(x + rect.x, y + rect.y);
    const there: Rgb = more ? [own[0] * more[0], own[1] * more[1], own[2] * more[2]] : own, change = tool === 'clone' ? () => there : ink;
    // A pixel the thing shares with its background changes only by the thing's own part of it.
    const shared = opaque === 1 && photo.data[((y + rect.y) * photo.width + x + rect.x) * 4 + 3] === 255 ? mix(i / 4, change, amount) : null, alpha = Math.round((shared ? 1 : v * opaque) * 255);
    if (!alpha) continue;
    data.set(shared ?? change(there).map(toByte), i);
    data[i + 3] = alpha; any = true;
  }
  if (!any) return { say: tool === 'clone' ? 'Nothing lay at "from" to copy.' : 'Nothing opaque lay under the path.', patch: null, path: line, numbers };
  const patch = { rect, data };
  if (tool === 'clone' || stroke.area) return { say: `${light ? 'Copied it there and matched it to the light of the place.' : SAY[tool]}${note}`, patch, path: line, numbers };
  const { contrast, shows } = contrastOf(photo, patch), done = stroke.drawn === 'write' ? 'Wrote it.' : stroke.drawn === 'sign' ? 'Drew the sign.' : SAY[tool];
  return { say: `${done}${shows ? '' : ` It hardly shows there: take a much ${middle > 0.2 ? 'darker' : 'lighter'} color${stroke.amount < 0.8 ? ' or a higher "amount"' : ''}.`}${note}`, patch, path: line, numbers: { ...numbers, contrast: rounded(contrast, 1) } };
}
