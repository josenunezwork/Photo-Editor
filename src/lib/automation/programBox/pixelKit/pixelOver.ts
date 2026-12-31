/** One picture over another, mixed as a doc mixes its layers (draw.ts): through a mask, with an opacity and a blend mode. And the alpha of a picture by itself. */
import { drawLayers, type Drawable } from '@/lib/automation/programBox/kit/draw';
import { asCover } from '@/lib/automation/programBox/kit/grids';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { blankPicture, checkedPicture, inRange, readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';

type Color = string | readonly number[];
interface Cover { readonly width: number; readonly height: number; readonly data: Uint8Array }

const MODES = { normal: 'normal', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', add: 'linear dodge', difference: 'difference' } as const satisfies Readonly<Record<string, Drawable['blendMode']>>;
const MODE_WORDS = Object.keys(MODES).map((mode) => `'${mode}'`).join(', ').replace(/, ([^,]+)$/u, ' or $1');
interface How { readonly opacity?: number; readonly mode?: keyof typeof MODES; readonly left?: number; readonly top?: number }

const CALL = 'composite(base, top, mask, {opacity, mode, left, top})';
const sizeText = ({ height, width }: { readonly width: number; readonly height: number }): string => `${width.toString()} by ${height.toString()}`;

/** A wrong value in a few words, and never the numbers of a whole picture. */
function shown(value: unknown): string {
  if (typeof value === 'string') return `'${value.slice(0, 40)}'`;
  if (typeof value !== 'object' || value === null) return typeof value === 'function' ? 'a function' : String(value);
  if (value instanceof Mask) return 'a mask';
  if (ArrayBuffer.isView(value)) return 'a row of numbers';
  if ('data' in value) return 'a picture';
  if (Array.isArray(value)) return value.length <= 4 ? `[${value.map(shown).join(', ')}]` : `a list of ${value.length.toString()}`;
  return `{${Object.keys(value).slice(0, 6).join(', ')}}`;
}

const isOptions = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value) && !('data' in value);

/** A box, as `bounds`, `calmest` and the others give one, is a place too: its upper left corner says where. */
const OF_A_BOX: ReadonlySet<string> = new Set(['right', 'bottom', 'width', 'height', 'centerX', 'centerY']);
const isBox = (value: Readonly<Record<string, unknown>>): boolean => typeof value.left === 'number' && typeof value.top === 'number' && typeof value.right === 'number' && typeof value.bottom === 'number';

function pictureIn(value: unknown, call: string): Picture {
  const picture = checkedPicture(value as Picture);
  if (!picture.width || !picture.height) throw new Error(`${call}: this picture is empty, 0 pixels, so there is nothing to work on. Look at the step that made it.`);
  return picture;
}

/** A color counts in bytes. Numbers that go no higher than 1 are shares, which would be read as nearly black or nearly clear without a word: they are refused. */
function colorIn(color: unknown, name: string): readonly [number, number, number, number] {
  if (color === 'transparent') return [0, 0, 0, 0];
  if (typeof color === 'string') {
    const [, r, g, b] = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(color) ?? [], [red, green, blue] = readColor(r === undefined ? color : `#${r}${r}${g!}${g!}${b!}${b!}`);
    return [red, green, blue, 255];
  }
  if (!Array.isArray(color) || (color.length !== 3 && color.length !== 4) || !color.every((one) => typeof one === 'number' && one >= 0 && one <= 255)) throw new Error(`${name} is a color: '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes from 0 to 255, or 'transparent'. Not ${shown(color)}.`);
  const [r, g, b, a = 255] = color as readonly number[], most = Math.max(r!, g!, b!);
  if ((most > 0 && most <= 1) || (a > 0 && a <= 1)) throw new Error(`${name} counts in bytes from 0 to 255, its alpha too (255 is solid), and ${shown(color)} looks like shares from 0 to 1. Multiply them by 255, or write a color that dark as '#rrggbb'.`);
  return [Math.round(r!), Math.round(g!), Math.round(b!), Math.round(a)];
}

function solid(width: number, height: number, [r, g, b, a]: readonly [number, number, number, number]): Picture {
  const out = blankPicture(width, height);
  if (a > 0) new Uint32Array(out.data.buffer).fill((a << 24 | b << 16 | g << 8 | r) >>> 0);
  return out;
}

const coverIn = (value: unknown): Cover | null => (value instanceof Mask ? value : typeof value === 'object' && value !== null && 'data' in value ? asCover(value) : null);

/** `top`, a picture or a color, laid over `base`, in the size of `base`: `mask` is a mask as large as either, or a number from 0 to 1 for how strong, and left out the alpha of `top` decides; `how` is {opacity, mode, left, top} and may stand in the place of the mask, with mode 'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add' or 'difference'; a smaller top lies at left, top of the base, else where its own place says, in its own size, and a box, as `calmest` or `bounds` gives one, may stand for the two. */
function composite(base: Picture, top: Picture | Color, mask?: Mask | Cover | number | How | null, how?: How): Picture {
  const ground = pictureIn(base, CALL), isHowThird = how === undefined && isOptions(mask), given: unknown = isHowThird ? mask : how ?? {}, through = isHowThird ? undefined : mask ?? undefined;
  if (!isOptions(given)) throw new Error(`${CALL}: the last is {opacity, mode, left, top}, not ${shown(given)}.`);
  const { left, mode = 'normal', opacity: strength = 1, top: down, ...more } = given, odd = Object.keys(more).find((name) => !isBox(given) || !OF_A_BOX.has(name));
  if (odd !== undefined) throw new Error(`composite takes {opacity, mode, left, top} at the end, not ${odd}. A mask, or a number from 0 to 1 for how strong, goes before it.`);
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) throw new Error(`mode is ${MODE_WORDS}, not ${shown(mode)}. Left out, the top is laid on as it is.`);
  let share = inRange(strength, 0, 1, 'opacity', 'It is a share: 0.5 lays the top on half as strong.'), cover: Cover | null = null;
  if (typeof through === 'number') share *= inRange(through, 0, 1, 'A number in the place of the mask', 'It says how strong the top is laid on; a mask says where, and {left, top} places a smaller top.');
  else if (through !== undefined) {
    cover = coverIn(through);
    if (!cover) throw new Error(`${CALL}: the third is a mask, a number from 0 to 1 for how strong, or {opacity, mode, left, top}. Not ${shown(through)}${typeof through === 'object' && 'data' in through ? ': a mask has one number for each pixel, a picture has four' : ''}.`);
  }

  const isColor = typeof top === 'string' || Array.isArray(top);
  if (top === 'transparent') throw new Error(`${CALL}: a clear top lays nothing over the base. To make a part of a picture clear, applyMask(picture, mask) keeps only what the mask covers.`);
  if (isColor && (left !== undefined || down !== undefined)) throw new Error(`${CALL}: left and top place a picture, and a color covers the whole base. A mask says where the color goes.`);
  const over = isColor ? solid(ground.width, ground.height, colorIn(top, 'top')) : pictureIn(top, CALL), isSameSize = over.width === ground.width && over.height === ground.height;
  const placed = (at: unknown, own: number, side: string): number => Math.round(at === undefined ? (isSameSize ? 0 : own) : inRange(at, -30_000, 30_000, side, 'It is where the upper left corner of the top goes, in pixels of the base.'));
  const dx = placed(left, over.left - ground.left, 'left'), dy = placed(down, over.top - ground.top, 'top');
  if (dx >= ground.width || dy >= ground.height || dx + over.width <= 0 || dy + over.height <= 0) throw new Error(`${CALL}: the top would lie at left ${dx.toString()}, top ${dy.toString()} of a base of ${sizeText(ground)}, wholly beside it, so nothing of it would show. Give {left, top}: where its upper left corner goes, in pixels of the base.`);

  let coverage: ((x: number, y: number) => number) | null = null;
  if (cover) {
    const { data, width } = cover, isOnBase = width === ground.width && cover.height === ground.height, ox = isOnBase ? 0 : dx, oy = isOnBase ? 0 : dy;
    if (!isOnBase && (width !== over.width || cover.height !== over.height)) throw new Error(`${CALL}: the mask is ${sizeText(cover)}, and neither the base (${sizeText(ground)}) nor the top (${sizeText(over)}) has that size. A mask is as large as the picture it was made with: crop or resize both alike.`);
    coverage = (x, y) => data[(y - oy) * width + x - ox]!;
  }
  const out: Picture = { width: ground.width, height: ground.height, left: 0, top: 0, data: ground.data.slice() };
  if (share > 0) drawLayers(out, [{ name: 'top', hidden: false, opacity: share, fillOpacity: 1, blendMode: MODES[mode as keyof typeof MODES], clipping: false, inside: null, facts: {}, isStale: false, pixels: () => ({ ...over, left: dx, top: dy }), coverage: () => coverage }]);
  return { ...out, left: ground.left, top: ground.top };
}

function inMode(mode: 'multiply' | 'screen', [one, other, ...more]: readonly unknown[]): Picture {
  const call = `${mode}(one, other)`, base = pictureIn(one, call);
  if (more.length) throw new Error(`${call} takes two pictures of one size, and nothing after them. With a mask or an opacity: composite(one, other, mask, {mode: '${mode}', opacity}).`);
  if (typeof other === 'object' && other !== null && !Array.isArray(other)) {
    const top = pictureIn(other, call);
    if (top.width !== base.width || top.height !== base.height) throw new Error(`${call} takes two pictures of one size, and these are ${sizeText(base)} and ${sizeText(top)}. composite(one, other, {mode: '${mode}', left, top}) lays a smaller one at a place.`);
  }
  return composite(base, other as Picture | Color, { mode });
}

/** Two pictures of one size, or a picture and a color, multiplied, which darkens: composite in the mode 'multiply'. */
function multiply(one: Picture, other: Picture | Color): Picture;
function multiply(...given: readonly unknown[]): Picture { return inMode('multiply', given); }

/** Two pictures of one size, or a picture and a color, screened, which lightens: composite in the mode 'screen'. */
function screen(one: Picture, other: Picture | Color): Picture;
function screen(...given: readonly unknown[]): Picture { return inMode('screen', given); }

function withAlpha({ data, height, left, top, width }: Picture, share: number): Picture {
  const out = data.slice(), by = Uint8Array.from({ length: 256 }, (_, alpha) => Math.round(alpha * share));
  if (share < 1) for (let at = 3; at < out.length; at += 4) out[at] = by[out[at]!]!;
  return { width, height, left, top, data: out };
}

/** The picture with its alpha times `share`, from 0 to 1: 1 changes nothing, 0 leaves it clear. */
function opacity(picture: Picture, share: number): Picture {
  return withAlpha(pictureIn(picture, 'opacity(picture, share)'), inRange(share, 0, 1, 'opacity(picture, share): share', 'It is what stays of the alpha: 0.5 leaves half of it.'));
}

/** The picture with its alpha times 1 - `by`, from 0 to 1: 0 changes nothing, 1 leaves it clear. */
function fade(picture: Picture, by: number): Picture {
  return withAlpha(pictureIn(picture, 'fade(picture, by)'), 1 - inRange(by, 0, 1, 'fade(picture, by): by', 'It is what goes of the alpha: 0.25 leaves three quarters of it.'));
}

/** The picture with a mask of its own size as its alpha, times the alpha it had: what the mask leaves out turns clear. */
function applyMask(picture: Picture, mask: Mask | Cover): Picture {
  const call = 'applyMask(picture, mask)', { data, height, left, top, width } = pictureIn(picture, call), cover = coverIn(mask);
  if (!cover) throw new Error(`${call}: the second is a mask, or a grid with one number for each pixel. Not ${shown(mask)}.`);
  if (cover.width !== width || cover.height !== height) throw new Error(`${call}: the mask is ${sizeText(cover)} and the picture ${sizeText({ width, height })}. A mask is as large as the picture it was made with: crop or resize both alike.`);
  const out = data.slice(), shares = cover.data;
  for (let p = 0, at = 3; p < shares.length; p += 1, at += 4) { const much = shares[p]!; if (much < 255) out[at] = Math.round(out[at]! * much / 255); }
  return { width, height, left, top, data: out };
}

export const OVER = { composite, multiply, screen, opacity, fade, applyMask } as const;
export const OVER_ALSO = { blend: 'composite', overlay: 'composite', paste: 'composite', place: 'composite', merge: 'composite', over: 'composite', alphaComposite: 'composite', alpha: 'opacity', transparency: 'opacity', cutout: 'applyMask', maskOut: 'applyMask', alphaMask: 'applyMask' } as const satisfies Readonly<Record<string, keyof typeof OVER>>;
