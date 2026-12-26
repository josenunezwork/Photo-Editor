import { convolveKernel, convolveRegion } from '@/tools/paint/convolve';
import { beginSmudgeStroke, extendSmudgeStroke, smudgeStrokeDirtyRect } from '@/tools/paint/smudge';
import { changedPatch, cutOut } from './patch';
import type { HandAnswer, HandTask } from './play';
import { rectAround } from './shape';
import { OUTSIDE, strokeCover } from './strokeCover';

/** Blur, sharpen and smudge, with the code of the brushes of that name. */
export function playFocus(task: HandTask): HandAnswer {
  const { photo, stroke } = task, { tool, soft, amount, size } = stroke, { line, cover, note, numbers } = strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  if (tool === 'smudge') {
    const own = size > 0 ? rectAround(line, size, photo) : null;
    if (!own) return { say: OUTSIDE, patch: null, path: line };
    const moved = line.map((p) => ({ x: p.x - own.x, y: p.y - own.y, pressure: p.press }));
    const options = { size, hardness: Math.max(0, 100 * (1 - soft / size)), spacing: 8, rate: amount * 100, transparencyLocked: true }, plane = { w: own.w, h: own.h };
    const smear = beginSmudgeStroke(new Uint8Array(cutOut(photo, own).buffer), own.w, own.h, { offset: { x: 0, y: 0 }, rotation: 0, size: plane, sourceSize: plane }, moved[0]!, options, null);
    for (const p of moved.slice(1)) extendSmudgeStroke(smear, p, options);
    return { say: `Smeared along the path.${note}`, patch: smudgeStrokeDirtyRect(smear) ? changedPatch(photo, own, smear.pixels, true) : null, path: line, numbers };
  }
  const kernel = convolveKernel(tool === 'blur' ? 'blur' : 'sharpen', amount * 100, stroke.longSide, stroke.longSide);
  const source = { x: 0, y: 0, width: photo.width, height: photo.height, data: new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength) };
  const pixels = convolveRegion(source, photo.width, photo.height, cover.data, cover.rect, kernel);
  return { say: `${tool === 'blur' ? 'Blurred' : 'Sharpened'} it.${note}`, patch: changedPatch(photo, cover.rect, pixels, true), path: line, numbers };
}
