/**
 * What no given pixel shows, an image model draws. It gets the photo (or one place of it) with words, and gives back a whole new
 * picture, in which more changed than it was asked to. `imagine/takeOver` lays that over the photo and takes only what was
 * wanted; all else stays the photo's own pixels, and what is clear is drawn.
 */
import { wholePart } from '@/lib/automation/askChain/part';
import { cut, scaled, sized } from '@/lib/automation/askChain/picture';
import { MOST_EDGE, sentOf, told } from '@/lib/automation/askChain/shown';
import { NoAnswer, type Box, type Pixels, type Size } from '@/lib/automation/askChain/types';
import { drawWords } from '@/lib/automation/askChain/words';
import { toldPlace } from '@/lib/automation/programBox/seenUnit';
import { away } from '@/lib/automation/imagine/plane';
import { takeOver } from '@/lib/automation/imagine/takeOver';

import type { Imagine, Thing, Tooled } from './contract';
import { opaque } from './opaque';

/** So far inside of its outline, as a share of its short side, a thing that stays is itself for sure: nearer to it a piece of what held it may have come along. */
const RIM = 0.1;
/** From its rim to so many times as far inside new light runs out: at one line it would show as an edge. */
const RUNS_OUT = 4;
/** A cover below this is outside of the thing. Frosted glass is not fully covered everywhere, and stays all the same. */
const OUTSIDE = 128;
/** 255 where nothing may change, and less towards the rim. */
function staying(keep: readonly Thing[], { left, top }: Box, { height, width }: Size): Uint8Array {
  const out = new Uint8Array(width * height);
  for (const { box, pixels: { data, height: high, width: wide } } of keep) {
    const rim = Math.max(3, Math.round(Math.min(wide, high) * RIM)), deep = rim * RUNS_OUT, far = away((p) => data[p * 4 + 3]! < OUTSIDE, wide, high, deep + 1);
    for (let y = rim; y < high - rim; y += 1) for (let x = rim; x < wide - rim; x += 1) {
      const u = x + box.left - left, v = y + box.top - top, to = v * width + u, share = Math.min(1, (Math.min(far[y * wide + x]!, x + 1, y + 1, wide - x, high - y) - rim) / (deep - rim));
      if (share > 0 && u >= 0 && v >= 0 && u < width && v < height) out[to] = Math.max(out[to]!, Math.ceil(share * share * (3 - 2 * share) * 255));
    }
  }
  return out;
}
/** The layer over the photo, by its own cover; where there was no photo, all of it is there now. */
function lay({ data, height, width }: Pixels, over: Pixels, left: number, top: number): void {
  for (let y = Math.max(0, -top); y < Math.min(over.height, height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(over.width, width - left); x += 1) {
    const from = (y * over.width + x) * 4, to = ((y + top) * width + x + left) * 4, a = data[to + 3] === 255 ? over.data[from + 3]! / 255 : 1;
    if (a > 0) { for (let c = 0; c < 3; c += 1) data[to + c] = data[to + c]! * (1 - a) + over.data[from + c]! * a; data[to + 3] = 255; }
  }
}

const DRAWN_LETTERS = 'The image model drew lettering in it, and that can be wrong. Read it before you use the picture.';

export const imagine: Imagine = async ({ at, keep, photo, see, words }, ports, signal) => {
  let usd = 0;
  const no = (say: string): Tooled<Pixels> => ({ ok: false, usd, say: `imagine “${words}”: ${say}` });
  if (!ports.paint) return no('there is no image model here. Do it with the kit, or let `answer` say that it cannot be done.');
  const area = sentOf(at, photo), here = cut(photo, area), full = opaque(here), fits = wholePart(here, ports.by);
  if (!fits) return no('the picture is too long and narrow for the image model. Name one place of it with `at`.');
  const part = sized(full, fits.size), { patch: drawn, usd: cost } = await ports.paint({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, asDrawn: true, others: see.map((one) => scaled(opaque(one), MOST_EDGE)), words: drawWords('', words, see.length > 0), attempt: 1, shape: fits.shape }, signal);
  usd += cost;
  const inside: Box | null = at && { left: at.left - area.left, top: at.top - area.top, right: at.right - area.left, bottom: at.bottom - area.top };
  const tell = (box: Box): string => { const at = { left: box.left + area.left, top: box.top + area.top, right: box.right + area.left, bottom: box.bottom + area.top }; return ports.counted !== undefined && ports.counted !== 3 ? toldPlace(at, photo, ports.counted) : told(at, photo); };
  const taken = await takeOver({ photo: here, drawn, sent: part, words, tell, keep: staying(keep, area, here), ...(inside ? { at: inside } : {}), sort: async ({ page, picture, words: question }) => {
    // The drawing is paid: when nobody can say which changes were wanted, all of them count, and the close look follows.
    try {
      const { text, usd: asked } = await ports.ask({ for: 'changes', model: 'small', page, words: question, pictures: [picture] }, signal);
      usd += asked;
      return text;
    } catch (error) { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return ''; }
  } });
  signal.throwIfAborted();
  if (!taken.ok) return { ...no(`${taken.say}${taken.why === 'other' ? ' Say what stays exactly where it is and as it is, or name one place with `at`.' : ''}`), ...(taken.why === 'same' ? { isSame: true } : {}) };
  const done: Pixels = { width: here.width, height: here.height, data: here.data.slice() };
  lay(done, taken.layer, taken.left, taken.top);
  const data = photo.data.slice(), wide = here.width;
  for (let y = area.top; y < area.bottom; y += 1) data.set(done.data.subarray((y - area.top) * wide * 4, (y - area.top + 1) * wide * 4), (y * photo.width + area.left) * 4);
  const changed = taken.places.flatMap(({ box, taken: is, why }) => (is ? [`${tell(box)} ${why}`] : []));
  return { ok: true, usd, ...(taken.letters.length ? { doubt: DRAWN_LETTERS } : {}), made: { width: photo.width, height: photo.height, data }, said: [`imagine “${words}”: ${changed.length ? `changed ${changed.join('; ')}` : 'drew what was clear'}. Every other pixel is as it was.`, ...taken.say].join(' ') };
};
