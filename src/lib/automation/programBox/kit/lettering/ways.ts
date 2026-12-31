/** The three commands a program has for lettering: `write` words, `point` to parts, and (in sheet.ts) `sheet` for several photos. */
import { readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { badge, measured, pointed, price, wordsOf, write, type Kept, type Lettered, type Letters, type Write } from './lettering';
import { behindThing, type Behind } from './behind';
import { namesNear, type Solid } from './names';
import { post } from './sheet';

const WAYS = ['title', 'caption', 'badge', 'price', 'tag', 'strip'] as const;
type Text = string | number | readonly (string | readonly string[])[];
export interface Ways extends Omit<Write, 'small'> { readonly as?: (typeof WAYS)[number]; /** The price before, struck through. */ readonly was?: string; readonly shape?: 'round' | 'label'; /** Of a badge. */ readonly small?: boolean; /** Of the whole picture with its strip. */ readonly width?: number; readonly height?: number; /** Under front 4: large words behind this, which stands before their lower part. */ readonly behind?: Behind['behind']; readonly others?: Behind['others'] }
export function writeAs(letters: Letters, photo: Picture, text: Text, { was, as = was === undefined ? 'title' : 'price', behind, height, others, shape, width, ...how }: Ways = {}): Lettered {
  if (!WAYS.includes(as)) throw new Error(`as is ${WAYS.map((one) => `'${one}'`).join(', ')}, not '${String(as)}'.`);
  if (as !== 'strip' && (width !== undefined || height !== undefined)) throw new Error("width and height belong to write(photo, lines, {as: 'strip', keep, width, height}). Lettering on a photo leaves it as large as it is; large words take big: true.");
  if (behind) return behindThing(letters, photo, typeof text === 'number' ? String(text) : text, { behind, ...(others ? { others } : {}), ...(how.apart ? { apart: how.apart } : {}), ...(how.bold === undefined ? {} : { bold: how.bold }), ...(how.color === undefined ? {} : { color: how.color }), ...(how.keep === undefined ? {} : { keep: how.keep }) });
  const line = Array.isArray(text) ? (text as readonly (string | readonly string[])[]).flat().join(' ') : String(text ?? '');
  if (as === 'strip') return post(letters, photo, Array.isArray(text) ? (text as readonly (string | readonly string[])[]).map((one) => (typeof one === 'string' ? one : one.join(' '))) : line, { ...how, ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) });
  if (as === 'badge') return badge(letters, photo, line, { ...how, ...(shape ? { shape } : {}) });
  if (as === 'price' || as === 'tag') return price(letters, photo, line, { ...how, tag: as === 'tag', ...(was === undefined ? {} : { was }) });
  return write(letters, photo, typeof text === 'number' ? line : text, { ...how, small: as === 'caption' });
}

export interface Pointed { readonly to: Kept | readonly number[]; readonly say?: string | number; readonly height?: string; readonly width?: string }
type PointHow = Omit<NonNullable<Parameters<typeof pointed>[3]>, never> & { readonly as?: 'names' | 'numbers' | 'sizes'; /** Under front 4: the one thing whose parts get names, each on the side nearest to its part. */ readonly thing?: Solid };
export function pointAt(letters: Letters, photo: Picture, list: Pointed | readonly Pointed[], { as, thing, ...how }: PointHow = {}): Picture {
  const all = (Array.isArray(list) ? list : [list]) as readonly Pointed[], sizes = all.filter((one) => one?.height !== undefined || one?.width !== undefined);
  if (as !== undefined && as !== 'names' && as !== 'numbers' && as !== 'sizes') throw new Error(`as is 'names', 'numbers' or 'sizes', not '${String(as)}'.`);
  if (!all.length || sizes.length && sizes.length < all.length || as === 'sizes' && !sizes.length) throw new Error("point(photo, [{to: seen(photo, [x, y]), say: 'Brass arm'}], {keep}) names parts; point(photo, [{to: seen(photo, [left, top, right, bottom]), height: '28 cm', width: '12 cm'}], {as: 'sizes'}) sets sizes. One call does one of the two.");
  if (sizes.length) return sizes.reduce((made, { height, to, width }) => measured(letters, made, to as Kept, { ...how, ...(height === undefined ? {} : { height }), ...(width === undefined ? {} : { width }) }), photo);
  const near = thing && as === 'names' ? namesNear(letters, photo, all.map(({ say, to }) => { const [x, y] = to as readonly [number, number]; return { x, y, say: wordsOf(say, 'label') }; }), thing, how, how.color ? readColor(how.color) : undefined, 'label') : null;
  return near ?? pointed(letters, photo, all.map(({ say, to }) => ({ to, say: say! })) as Parameters<typeof pointed>[2], how);
}
