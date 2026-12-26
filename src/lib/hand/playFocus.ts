import { convolveKernel, convolveRegion, convolveSourceRect } from '@/tools/paint/convolve';
import { beginSmudgeStroke, extendSmudgeStroke, smudgeStrokeDirtyRect } from '@/tools/paint/smudge';
import { changedPatch, cutOut } from './patch';
import type { HandAnswer, HandTask } from './play';
import { rectAround } from './shape';
import { OUTSIDE, strokeCover } from './strokeCover';

/** Blur, sharpen and smudge, with the code of the brushes of that name. */
export async function playFocus(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke } = task, { tool, soft, amount, size } = stroke, { line, cover, note, numbers } = await strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  if (tool === 'smudge') {
    const own = rectAround(line, size, photo)!, moved = line.map((p) => ({ x: p.x - own.x, y: p.y - own.y, pressure: p.press }));
    const options = { size, hardness: Math.max(0, 100 * (1 - soft / size)), spacing: 8, rate: amount * 100 }, plane = { w: own.w, h: own.h };
    const smear = beginSmudgeStroke(new Uint8Array(cutOut(photo, own).buffer), own.w, own.h, { offset: { x: 0, y: 0 }, rotation: 0, size: plane, sourceSize: plane }, moved[0]!, options, null);
    for (const p of moved.slice(1)) extendSmudgeStroke(smear, p, options);
    return { say: `Smeared along the path.${note}`, patch: smudgeStrokeDirtyRect(smear) ? changedPatch(photo, own, smear.pixels) : null, path: line, numbers };
  }
  const kernel = convolveKernel(tool === 'blur' ? 'blur' : 'sharpen', amount * 100, photo.width, photo.height), needed = convolveSourceRect(cover.rect, photo.width, photo.height, kernel.radius);
  const source = { x: needed.x, y: needed.y, width: needed.w, height: needed.h, data: new Uint8Array(cutOut(photo, needed).buffer) };
  const pixels = convolveRegion(source, photo.width, photo.height, cover.data, cover.rect, kernel);
  return { say: `${tool === 'blur' ? 'Blurred' : 'Sharpened'} it.${note}`, patch: changedPatch(photo, cover.rect, pixels), path: line, numbers };
}
