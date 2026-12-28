import { foundIn, frameOf, type FindObject, type ShownBox, type ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { paintedOver } from '@/lib/automation/generalImage/thingsLeftOut';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';

/** A program names a number more surely than it draws a box: these are the boxes it may name. */
export const MOST_BOXES = 6;
/** Least size of a thing as a share of the photo, and how alike two boxes may be before one of them goes. */
const LEAST = 0.004, ALIKE = 0.8;
/** Parts of the photo that the finder is asked about by themselves, since in the whole photo it names only what strikes it most. */
const PARTS: readonly ShownBox[] = [
  { left: 0.15, top: 0.15, right: 0.85, bottom: 0.85 }, { left: 0, top: 0, right: 0.6, bottom: 1 }, { left: 0.4, top: 0, right: 1, bottom: 1 },
  { left: 0, top: 0, right: 1, bottom: 0.6 }, { left: 0, top: 0.4, right: 1, bottom: 1 },
];
/** With this many boxes the parts of the photo are not looked at. */
const LOOKS = 2, ENOUGH = 3;

export const sameBox = (a: ShownBox, b: ShownBox): number => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top), size = (c: ShownBox) => (c.right - c.left) * (c.bottom - c.top);
  return w <= 0 || h <= 0 ? 0 : w * h / (size(a) + size(b) - w * h);
};
const round = (boxes: readonly ShownBox[]): ShownBox => ({ left: Math.min(...boxes.map(b => b.left)), top: Math.min(...boxes.map(b => b.top)), right: Math.max(...boxes.map(b => b.right)), bottom: Math.max(...boxes.map(b => b.bottom)) });

/** What the finder sees in the photo, the likeliest product first: the main thing, all of it together, its parts, and what else is there. With `most` 1, usually after one look. */
export async function placesToName(photo: ShownPhoto, find: FindObject, most = MOST_BOXES): Promise<readonly ShownBox[]> {
  const { width, height } = photo, whole = frameOf(photo, { left: 0, top: 0, right: 1, bottom: 1 }, 0), found: { box: ShownBox; good: number }[] = [];
  const things = (alpha: Uint8Array, least: number, part: ShownBox) => {
    const { labels, components } = labelComponents(alpha.map(v => Number(v >= least)), width, height, 8), sure = new Float64Array(components.length + 1);
    labels.forEach((id, i) => { if (id) sure[id]! += alpha[i]!; });
    return components.filter(({ pixels }) => pixels >= LEAST * width * height).map(({ id, pixels, box: { x, y, width: w, height: h } }) => {
      const box = { left: x / width, top: y / height, right: (x + w) / width, bottom: (y + h) / height };
      // What the edge of the part cuts through is seen whole in another one.
      const cut = part.left > 0 && box.left <= part.left + 0.004 || part.top > 0 && box.top <= part.top + 0.004 || part.right < 1 && box.right >= part.right - 0.004 || part.bottom < 1 && box.bottom >= part.bottom - 0.004;
      return { box, cut, good: Math.sqrt(pixels / (width * height)) * sure[id]! / pixels / 255 };
    }).filter(({ cut }) => !cut);
  };
  const first = await foundIn(photo, whole, find), main = things(first, 128, { left: 0, top: 0, right: 1, bottom: 1 });
  main.sort((a, b) => b.good - a.good).forEach(({ box, good }, i) => found.push({ box, good: good + (i ? 0.5 : 2) }));
  // Nothing found later is ever likelier than the first main thing.
  if (most === 1 && found.length) return [found[0]!.box];
  if (main.length > 1) found.push({ box: round(main.map(({ box }) => box)), good: 1.5 });
  const wide = things(first, 40, { left: 0, top: 0, right: 1, bottom: 1 });
  if (wide.length) found.push({ box: round(wide.map(({ box }) => box)), good: 1 });
  const known = first.map(v => Number(v >= 128));
  for (let look = 0; look < LOOKS && known.some(Boolean); look += 1) {
    const more = await foundIn(paintedOver(photo, dilate(known, width, height, Math.round(Math.max(width, height) * 0.008))), whole, find), others = things(more, 128, { left: 0, top: 0, right: 1, bottom: 1 });
    if (!others.length) break;
    for (const { box, good } of others) found.push({ box, good: good + 0.3 });
    if (main.length && !look) found.push({ box: round([...main, ...others].map(({ box }) => box)), good: 0.7 });
    more.forEach((v, i) => { if (v >= 128) known[i] = 1; });
  }
  const pick = (): ShownBox[] => {
    const kept: ShownBox[] = [];
    for (const { box } of found.sort((a, b) => b.good - a.good)) if (kept.length < most && kept.every(other => sameBox(other, box) < ALIKE)) kept.push(box);
    return kept;
  };
  if (pick().length < Math.min(most, ENOUGH)) for (const part of PARTS) for (const { box, good } of things(await foundIn(photo, frameOf(photo, part, 0), find), 128, part)) found.push({ box, good: good + 0.2 });
  return pick();
}
