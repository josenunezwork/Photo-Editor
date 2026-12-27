import { labelComponents } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField, sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';

// What Ask still mends in a cut-out after the last look Select Subject gives it (`finishFoundSubject`). It needs a plain
// wall to compare with; without one the outline stays as it is.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Most a doubted addition may hold of the thing. A larger one is a white thing of which only the rim was found. */
const DOUBTED = 0.06;
/** How far above the found thing its rim may lie, as a share of its height. */
const ABOVE = 0.05;
/** Least difference from the wall, and least step at its outer edge, of a pale piece that belongs to the thing. */
const PALE = 4, PALE_EDGE = 8;
/** Its pixels to its rim: a sliver along the side is the soft edge, not a piece. */
const THICK = 1.6;

/** `finished`, without small pieces that only the doubting last look added. `doubted` is its own word. */
export function withoutDoubtedPieces(found: Uint8Array, finished: Uint8Array, doubted: boolean): Uint8Array {
  if (!doubted) return finished;
  let area = 0, added = 0;
  for (let i = 0; i < found.length; i += 1) { if (found[i]! >= 128) area += 1; else if (finished[i]! >= 128) added += 1; }
  return added > 0 && added <= area * DOUBTED ? found : finished;
}

/** The outline with the pale upper parts the finder let go, such as a white vase's rim before a white wall, or `alpha` itself. */
export function withPaleUpperParts(photo: Photo, alpha: Uint8Array, wall: StudioSweepField | null = estimateStudioSweepField(photo)): Uint8Array {
  if (!wall) return alpha;
  const { width, height, data } = photo, out = alpha.slice(), sample = new Float64Array(3);
  let top = height, bottom = -1;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) { const y = Math.floor(i / width); if (y < top) top = y; bottom = y; }
  if (bottom <= top) return alpha;
  const wallAt = (x: number, y: number) => sampleStudioSweepAt(wall, Math.min(wall.width - 1, Math.floor((x + 0.5) * wall.width / width)), Math.min(wall.height - 1, Math.floor((y + 0.5) * wall.height / height)), sample);
  const step = (i: number, j: number) => Math.max(Math.abs(data[i * 4]! - data[j * 4]!), Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!), Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!));
  const tall = bottom - top + 1;
  let mended = false;

  // Ground the thing closes in all round, as in a handle, lies in its shade and is no part of it.
  const ground = labelComponents(alpha.map(value => value < 128 ? 1 : 0), width, height, 4), open = new Set<number>();
  for (const { id, box } of ground.components) if (box.x === 0 || box.y === 0 || box.x + box.width === width || box.y + box.height === height) open.add(id);

  // A pale piece the finder let go, high enough that it is no shadow on the ground.
  const lost = new Uint8Array(alpha.length), floor = top + Math.round(tall * 0.65), least = Math.max(0, top - Math.max(4, Math.round(tall * ABOVE)));
  for (let y = least; y < floor; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (out[i]! >= 128 || !open.has(ground.labels[i]!)) continue;
    wallAt(x, y);
    if (Math.max(Math.abs(data[i * 4]! - sample[0]!), Math.abs(data[i * 4 + 1]! - sample[1]!), Math.abs(data[i * 4 + 2]! - sample[2]!)) >= PALE) lost[i] = 1;
  }
  const { components, labels } = labelComponents(lost, width, height, 4);
  for (const { id, box, pixels } of components) {
    if (pixels < 40 || pixels > (width * height) * 0.02) continue;
    let joined = 0, free = 0, edge = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id || x < 3 || y < 3 || x >= width - 3 || y >= height - 3) continue;
      for (const d of [-1, 1, -width, width]) {
        if (labels[i + d] === id) continue;
        if (out[i + d]! >= 128) joined += 1; else { free += 1; edge += step(i - d * 2, i + d * 3); }
      }
    }
    if (free < 4 || joined < (joined + free) * 0.25 || edge / free < PALE_EDGE || pixels < (joined + free) * THICK) continue;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) if (labels[y * width + x] === id) out[y * width + x] = 255;
    mended = true;
  }
  return mended ? out : alpha;
}
