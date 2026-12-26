import { lightOfPlace } from './matchCopy';
import { LINEAR, toByte } from './patch';
import type { HandAnswer, HandTask } from './play';
import type { HandCover } from './shape';
import type { HandPhoto } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

type Rgb = readonly [number, number, number];

/** A color at another light. */
function tinted(light: number, color: Rgb): Rgb {
  const own = color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722 || 1e-3, k = light / own, top = Math.max(...color) * k;
  // What the color cannot reach at this light goes to white, as paint in the sun does.
  const over = top > 1 ? (1 - light) / Math.max(1e-6, top - light) : 1;
  return [light + (color[0] * k - light) * over, light + (color[1] * k - light) * over, light + (color[2] * k - light) * over];
}

const SAY = { clone: 'Copied it there as it is: what lies around the place is something else.', tint: 'Gave it the color and kept its light.', paint: 'Painted it.' };

/** The middle light of the place under `cover`, 0 to 1. */
function middleLight(photo: HandPhoto, { rect, data }: HandCover): number {
  const seen: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 20_000)));
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) if (data[y * rect.w + x]! > 0.6) {
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    if (photo.data[p + 3]! === 0) continue;
    seen.push(LINEAR[photo.data[p]!]! * 0.2126 + LINEAR[photo.data[p + 1]!]! * 0.7152 + LINEAR[photo.data[p + 2]!]! * 0.0722);
  }
  return seen.sort((a, b) => a - b)[seen.length >> 1] ?? 0.2;
}

/** Paint, tint and clone: what puts something new on the photo. */
export function playPen(task: HandTask): HandAnswer {
  const { photo, stroke } = task, tool = stroke.tool as keyof typeof SAY, { line, cover, mix, note, numbers } = strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const { rect } = cover, data = new Uint8ClampedArray(rect.w * rect.h * 4), color: Rgb = [LINEAR[stroke.color[0]]!, LINEAR[stroke.color[1]]!, LINEAR[stroke.color[2]]!];
  // A deep blue makes the place deep: its middle light becomes that of the color, and light and dark keep their distance from it.
  const depth = tool === 'tint' ? Math.min(3, Math.max(0.2, (color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722) / middleLight(photo, cover))) : 1;
  const dx = tool === 'clone' ? Math.round(stroke.from!.x - line[0]!.x) : 0, dy = tool === 'clone' ? Math.round(stroke.from!.y - line[0]!.y) : 0;
  const light = tool === 'clone' ? lightOfPlace(photo, cover, dx, dy, stroke.area ? Math.min(rect.w, rect.h) / 2 : stroke.size) : null;
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, v = cover.data[i / 4]! * stroke.amount, px = x + rect.x + dx, py = y + rect.y + dy;
    if (!(v > 0.002) || px < 0 || py < 0 || px >= photo.width || py >= photo.height) continue;
    const p = (py * photo.width + px) * 4, dst = ((y + rect.y) * photo.width + x + rect.x) * 4;
    const share = tool === 'paint' ? 1 : photo.data[p + 3]! / 255;
    if (!(share > 0)) continue;
    const more = light?.(x + rect.x, y + rect.y) ?? [1, 1, 1];
    const there: Rgb = [LINEAR[photo.data[p]!]! * more[0], LINEAR[photo.data[p + 1]!]! * more[1], LINEAR[photo.data[p + 2]!]! * more[2]];
    const change = (own: Rgb): Rgb => (tool === 'clone' ? there : tool === 'paint' ? color : tinted((own[0] * 0.2126 + own[1] * 0.7152 + own[2] * 0.0722) * depth, color));
    // A pixel the thing shares with its background changes only by the thing's own part of it.
    const shared = share === 1 && photo.data[dst + 3] === 255 ? mix(i / 4, change, stroke.amount) : null;
    const alpha = Math.round((shared ? 1 : v * share) * 255);
    if (alpha === 0) continue;
    data.set(shared ?? change(there).map(toByte), i);
    data[i + 3] = alpha; any = true;
  }
  if (!any) return { say: tool === 'clone' ? 'Nothing lay at "from" to copy.' : 'Nothing opaque lay under the path.', patch: null, path: line, numbers };
  return { say: `${light ? 'Copied it there and matched it to the light of the place.' : SAY[tool]}${note}`, patch: { rect, data }, path: line, numbers };
}
