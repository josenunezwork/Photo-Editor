/**
 * What no given pixel shows, an image model draws. It gets the photo (or one place of it) with words, and gives back a whole new
 * picture, in which more changed than it was asked to. `imagine/takeOver` lays that over the photo and takes only what was
 * wanted; all else stays the photo's own pixels. Things that are to stay are laid on top as they were cut out.
 */
import { wholePart } from '@/lib/automation/askChain/part';
import { cut, scaled, sized, whole } from '@/lib/automation/askChain/picture';
import { MOST_EDGE, roomy, told } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { drawWords } from '@/lib/automation/askChain/words';
import { takeOver } from '@/lib/automation/imagine/takeOver';

import type { Imagine, Tooled } from './contract';
import { opaque } from './opaque';

/** Over what lies there, by its own alpha. */
function lay({ data, height, width }: Pixels, over: Pixels, left: number, top: number): void {
  for (let y = Math.max(0, -top); y < Math.min(over.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(over.width, width - left); x += 1) {
    const from = (y * over.width + x) * 4, to = ((y + top) * width + x + left) * 4, a = over.data[from + 3]! / 255;
    if (a > 0) for (let c = 0; c < 3; c += 1) data[to + c] = data[to + c]! * (1 - a) + over.data[from + c]! * a;
  }
}

/** What is sent of a photo: one place goes with ground around it, as sharp as it is. */
export const sentOf = (at: Box | null, photo: Pixels): Box => (at ? roomy(at, photo, 0.5) : whole(photo));

export const imagine: Imagine = async ({ at, keep, photo, see, words }, ports, signal) => {
  let usd = 0;
  const no = (say: string): Tooled<Pixels> => ({ ok: false, usd, say: `imagine “${words}”: ${say}` });
  if (!ports.paint) return no('there is no image model here. Do it with the kit, or let `answer` say that it cannot be done.');
  const area = sentOf(at, photo), own = cut(photo, area), here = opaque(own), fits = wholePart(here), many = here.width * here.height;
  if (!fits) return no('the picture is too long and narrow for the image model. Name one place of it with `at`.');
  const stays = new Uint8Array(many);
  for (const { box, pixels } of keep) for (let p = 0; p < pixels.width * pixels.height; p += 1) {
    const x = p % pixels.width + box.left - area.left, y = Math.floor(p / pixels.width) + box.top - area.top;
    if (pixels.data[p * 4 + 3] === 255 && x >= 0 && y >= 0 && x < here.width && y < here.height) stays[y * here.width + x] = 1;
  }
  const part = sized(here, fits.size), { patch: drawn, usd: cost } = await ports.paint({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, asDrawn: true, others: see.map((one) => scaled(opaque(one), MOST_EDGE)), words: drawWords('', words, see.length > 0), attempt: 1, shape: fits.shape }, signal);
  usd += cost;
  const inside: Box | null = at && { left: at.left - area.left, top: at.top - area.top, right: at.right - area.left, bottom: at.bottom - area.top };
  const taken = await takeOver({ photo: here, drawn, words, keep: stays, ...(inside ? { at: inside } : {}), sort: async ({ page, picture, words: question }) => {
    const { text, usd: asked } = await ports.ask({ for: 'changes', model: 'small', page, words: question, pictures: [picture] }, signal);
    usd += asked;
    return text;
  } });
  signal.throwIfAborted();
  if (!taken.ok) return no(`${taken.say}${taken.why === 'other' ? ' Say what stays exactly where it is and as it is, or name one place with `at`.' : ''}`);
  const done: Pixels = { width: here.width, height: here.height, data: here.data.slice() };
  // What was clear has no pixels of its own: all of it is drawn.
  if (own !== here) { const full = sized(drawn, here); for (let p = 0; p < many; p += 1) if (own.data[p * 4 + 3]! < 128) done.data.set(full.data.subarray(p * 4, p * 4 + 3), p * 4); }
  lay(done, taken.layer, taken.left, taken.top);
  for (const { box, pixels } of keep) lay(done, pixels, box.left - area.left, box.top - area.top);
  const data = photo.data.slice(), wide = here.width;
  for (let y = area.top; y < area.bottom; y += 1) data.set(done.data.subarray((y - area.top) * wide * 4, (y - area.top + 1) * wide * 4), (y * photo.width + area.left) * 4);
  const changed = taken.places.flatMap(({ box, taken: is, why }) => (is ? [`${told({ left: box.left + area.left, top: box.top + area.top, right: box.right + area.left, bottom: box.bottom + area.top }, photo)} ${why}`] : []));
  return { ok: true, usd, made: { width: photo.width, height: photo.height, data }, said: [`imagine “${words}”: changed ${changed.join('; ')}. Every other pixel is as it was.`, ...taken.say].join(' ') };
};
