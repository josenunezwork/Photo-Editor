/** Pictures set side by side, and layers that lie to one thing as they lie to another. */
import { blankPicture, checkedPicture, cut, inRange, readColor, resize, type Box, type Picture } from './pictures';

/** One picture of several, side by side or one below the other; clear between them unless a color is given. */
export function row(pictures: readonly Picture[], { align = 'center', color, down = false, gap = 0 }: { down?: boolean; gap?: number; align?: 'start' | 'center' | 'end'; color?: string } = {}): Picture {
  if (!Array.isArray(pictures) || !pictures.length) throw new Error('row takes a list of pictures: row([one, two], { gap: 20 }). For layers: layer.draw().');
  if (!['start', 'center', 'end'].includes(align)) throw new Error(`align is 'start', 'center' or 'end', not '${String(align)}'.`);
  inRange(gap, 0, 10_000, 'gap', 'It is in pixels.');
  const all = (pictures as readonly Picture[]).map(checkedPicture), long = (one: Picture): number => (down ? one.height : one.width), wide = (one: Picture): number => (down ? one.width : one.height);
  const length = all.reduce((sum, one) => sum + long(one), Math.round(gap) * (all.length - 1)), depth = Math.max(...all.map(wide)), out = blankPicture(down ? depth : length, down ? length : depth);
  if (color !== undefined) { const [r, g, b] = readColor(color); for (let at = 0; at < out.data.length; at += 4) out.data.set([r, g, b, 255], at); }
  let next = 0;
  for (const one of all) {
    const beside = Math.round((depth - wide(one)) * { start: 0, center: 0.5, end: 1 }[align]), left = down ? beside : next, top = down ? next : beside;
    next += long(one) + Math.round(gap);
    for (let y = 0; y < one.height; y += 1) for (let x = 0; x < one.width; x += 1) {
      const at = (y * one.width + x) * 4, to = ((y + top) * out.width + x + left) * 4, share = one.data[at + 3]! / 255, under = out.data[to + 3]! / 255, sum = share + under * (1 - share);
      if (!sum) continue;
      for (let channel = 0; channel < 3; channel += 1) out.data[to + channel] = (one.data[at + channel]! * share + out.data[to + channel]! * under * (1 - share)) / sum;
      out.data[to + 3] = sum * 255;
    }
  }
  return out;
}

/** Another size for a frame, a plate or a button: its corners stay as they are, only its middle grows or shrinks. */
export function stretchMiddle(picture: Picture, width: number, height: number): Picture {
  const oneWay = (from: Picture, to: number, isDown: boolean): Picture => {
    const size = isDown ? from.height : from.width, side = Math.floor(size / 3);
    if (to === size) return from;
    // Too small for its own corners: then all of it shrinks.
    if (to <= side * 2) return resize(from, isDown ? { width: from.width, height: to, fit: 'stretch' } : { width: to, height: from.height, fit: 'stretch' });
    const part = (low: number, high: number): Picture => cut(from, isDown ? { left: from.left, right: from.left + from.width, top: from.top + low, bottom: from.top + high } : { top: from.top, bottom: from.top + from.height, left: from.left + low, right: from.left + high });
    const middle = resize(part(side, size - side), isDown ? { width: from.width, height: to - side * 2, fit: 'stretch' } : { width: to - side * 2, height: from.height, fit: 'stretch' });
    return { ...row([part(0, side), middle, part(size - side, size)], { down: isDown }), left: from.left, top: from.top };
  };
  return oneWay(oneWay(picture, width, false), height, true);
}

/** Where something belongs beside `other` so that it lies to it as `own` lies to `first`. What covers `first` from edge to edge keeps its margins and takes another size; all else keeps its size and its distance from the nearest edge or the center. */
export function sameTo(own: Box, first: Box, other: Box): Box {
  const oneWay = (low: 'left' | 'top', high: 'right' | 'bottom'): readonly [number, number] => {
    const size = own[high] - own[low];
    if (size >= (first[high] - first[low]) * 0.9 && own[low] < first[high] && own[high] > first[low]) return [other[low] + own[low] - first[low], other[high] + own[high] - first[high]];
    const ways = [
      { off: (own[low] + own[high] - first[low] - first[high]) / 2, at: (other[low] + other[high] - size) / 2 },
      { off: own[low] - first[low], at: other[low] }, { off: own[high] - first[high], at: other[high] - size },
      { off: own[low] - first[high], at: other[high] }, { off: own[high] - first[low], at: other[low] - size },
    ], nearest = ways.reduce((best, way) => (Math.abs(way.off) < Math.abs(best.off) - 1 ? way : best)), start = Math.round(nearest.at + nearest.off);
    return [start, start + size];
  };
  const [left, right] = oneWay('left', 'right'), [top, bottom] = oneWay('top', 'bottom');
  return { left, top, right, bottom };
}
