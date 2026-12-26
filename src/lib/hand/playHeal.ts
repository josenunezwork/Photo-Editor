import { healAlong } from '@/tools/paint/healAlong';
import { REACH } from './feel';
import { cutOut, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverAlong, coverInside, curveThrough, rectAround, type HandCover } from './shape';
import { snapToLine, snapToSpot, type HandPoint } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

/** The least of the surroundings the fill looks for its texture in. */
const SURROUND = 60;
/** Half the width of the ring that looks for a thin line, in pixels of the picture the program saw. */
const RING = 11;

/** Fills what `cover` marks from its surroundings. */
async function fillUnder({ photo, ports, signal }: HandTask, cover: HandCover): Promise<HandPatch | null> {
  const { rect } = cover, margin = Math.max(SURROUND, Math.round(Math.min(rect.w, rect.h) * 0.75));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo);
  if (!around) return null;
  const pixels = cutOut(photo, around), state = new Uint8Array(around.w * around.h), at = (x: number, y: number) => (y + rect.y - around.y) * around.w + x + rect.x - around.x;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (cover.data[y * rect.w + x]! > 0) state[at(x, y)] = 1;
  const filled = await ports.fill(pixels, state, around.w, around.h, signal);
  if (!filled) return null;
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, from = at(x, y) * 4;
    data.set(filled.subarray(from, from + 3), i);
    data[i + 3] = Math.round(Math.min(1, cover.data[i / 4]! * 2) * 255);
  }
  return { rect, data };
}

/** The scratch, cable, stain or fold under a rough line, healed by the healing brush; null when none lies there. */
async function healLine({ photo, ports, signal }: HandTask, way: readonly HandPoint[], radius: number): Promise<HandPatch | null> {
  const result = await healAlong({ way: [...way], kept: [], start: null, radius, clicked: false }, {
    rest: [], size: photo, strengthAt: () => 1, signal,
    read: (rect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(cutOut(photo, rect).buffer) }),
    fill: (rect, pixels, state) => ports.fill(pixels, state, rect.w, rect.h, signal),
  });
  if (!result) return null;
  const { rect, now, healed } = result, data = new Uint8ClampedArray(healed.length);
  for (let i = 0; i < healed.length; i += 4) if (healed[i] !== now[i] || healed[i + 1] !== now[i + 1] || healed[i + 2] !== now[i + 2]) { data.set(healed.subarray(i, i + 3), i); data[i + 3] = 255; }
  return { rect, data };
}

const NOTHING = 'Nothing near it could be used to heal it.';

export async function playHeal(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke, scale } = task, { path, size } = stroke;
  if (stroke.area) {
    const { line, note, numbers } = strokeCover(task), cover = coverInside(line, stroke.soft, photo);
    if (!cover) return { say: OUTSIDE, patch: null, path: line };
    const patch = await fillUnder(task, cover);
    return { say: patch ? `Filled the area from its surroundings.${note}` : NOTHING, patch, path: line, numbers };
  }
  if (path.length === 1) {
    const at = path[0]!, found = snapToSpot(photo, at, { reach: Math.round(REACH * Math.max(1, scale)), largest: Math.max(6, Math.round(Math.max(size * 0.7, 14 * scale))) });
    if (!found && !(size > 0)) return { say: 'There is no small spot near that point. Give "size" to heal the place anyway.', patch: null, path };
    const center = found ?? at, radius = found ? found.radius * 1.35 + 1 : size / 2;
    const cover = coverAlong([center], radius * 2, 2, photo), patch = cover && await fillUnder(task, cover);
    return { say: patch ? 'Healed the spot.' : NOTHING, patch, path: [center], numbers: { moved: rounded(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1), width: rounded(radius * 2 / scale, 1) } };
  }
  const way = stroke.corners ? path : curveThrough(path, false, 4), patch = await healLine(task, way, Math.max(4, size > 0 ? size / 2 : RING * scale));
  if (patch) {
    const line = snapToLine(photo, way, { reach: Math.round(REACH * scale) }), width = [...line.widths].sort((a, b) => a - b)[line.widths.length >> 1] ?? 0;
    return { say: 'Healed the line under the path and left what lies beside it.', patch, path: line.points, numbers: { width: rounded(width / scale, 1) } };
  }
  if (!(size > 0)) return { say: 'No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', patch: null, path: way };
  const cover = coverAlong(way, size, 3, photo), strip = cover && await fillUnder(task, cover);
  return { say: strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : NOTHING, patch: strip, path: way };
}
