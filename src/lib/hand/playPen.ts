import { LINEAR, toByte } from './patch';
import type { HandAnswer, HandTask } from './play';
import { OUTSIDE, strokeCover } from './strokeCover';

type Rgb = readonly [number, number, number];

/** Keeps light and dark of the photo and gives it another color. */
function tinted(light: number, color: Rgb): Rgb {
  const own = color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722 || 1e-3, k = light / own, top = Math.max(...color) * k;
  // What the color cannot reach at this light goes to white, as paint in the sun does.
  const over = top > 1 ? (1 - light) / Math.max(1e-6, top - light) : 1;
  return [light + (color[0] * k - light) * over, light + (color[1] * k - light) * over, light + (color[2] * k - light) * over];
}

const SAY = { clone: 'Copied it there.', tint: 'Gave it the color and kept its light.', paint: 'Painted it.' };

/** Paint, tint and clone: what puts something new on the photo. */
export function playPen(task: HandTask): HandAnswer {
  const { photo, stroke } = task, tool = stroke.tool as keyof typeof SAY, { line, cover, note, numbers } = strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const { rect } = cover, data = new Uint8ClampedArray(rect.w * rect.h * 4), color: Rgb = [LINEAR[stroke.color[0]]!, LINEAR[stroke.color[1]]!, LINEAR[stroke.color[2]]!];
  const dx = tool === 'clone' ? Math.round(stroke.from!.x - line[0]!.x) : 0, dy = tool === 'clone' ? Math.round(stroke.from!.y - line[0]!.y) : 0;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, v = cover.data[i / 4]! * stroke.amount, px = x + rect.x + dx, py = y + rect.y + dy;
    if (!(v > 0.002) || px < 0 || py < 0 || px >= photo.width || py >= photo.height) continue;
    const p = (py * photo.width + px) * 4;
    if (tool === 'clone') data.set(photo.data.subarray(p, p + 3), i);
    else if (tool === 'paint') data.set(stroke.color, i);
    else tinted(LINEAR[photo.data[p]!]! * 0.2126 + LINEAR[photo.data[p + 1]!]! * 0.7152 + LINEAR[photo.data[p + 2]!]! * 0.0722, color).forEach((value, c) => { data[i + c] = toByte(value); });
    data[i + 3] = Math.round(v * 255);
  }
  return { say: `${SAY[tool]}${note}`, patch: { rect, data }, path: line, numbers };
}
