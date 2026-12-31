/**
 * The same photo in another format or size. What matters stays whole and well placed; where the format asks for more, even ground goes on (carry.ts); a
 * restless one is cropped where least is lost. One search weighs both: every frame of that shape is asked what it cuts off, what it cuts through and
 * how much ground it would need. After Suh (2003) and Liu (2010): what is unlike the border of the photo counts, and a good edge runs through calm.
 */
import { boxOf, frameIn, seenIn, type Frame } from './frameSearch';
import { carryOn, rimAt, type Side } from './carry';
import { enlargeWithDetail } from './enlarge';
import { qualityFor, rememberQuality } from './fileWeight';
import { Mask } from './maskOf';
import { blankPicture, checkedPicture, cut, fill, inRange, resize, type Box, type Picture } from './pictures';
import { told, type Told } from './told';

export interface FitHow { /** Where the middle of its foot stands, in shares of the new picture. */ readonly at?: readonly [number, number]; /** What stays whole: a box or an outline in the photo, a thing that was cut out, a mask, or a list of them. */ readonly keep?: unknown; /** Free ground around it, as a share of the shorter side. */ readonly margin?: number; /** The file is to be no heavier than so many kB. */ readonly weight?: number }
export type Shape = string | readonly number[];
const NAMED: Readonly<Record<string, readonly [number, number]>> = { square: [1, 1], portrait: [4, 5], landscape: [3, 2], story: [9, 16], wide: [16, 9], banner: [3, 1] };
const PLAIN_ENLARGED = 1.3, MOST_ENLARGED = 1.6, DOUBT = 0.4;

/** `size` is null for a shape without a size: then no pixel of the photo is made anew. */
export function shapeOf(shape: unknown, second?: unknown, called = 'fit'): { readonly ratio: number; readonly size: { readonly width: number; readonly height: number } | null; readonly name: string } {
  const pair = Array.isArray(shape) ? shape as readonly unknown[] : typeof shape === 'number' ? [shape, typeof second === 'number' ? second : shape] : null, words = typeof shape === 'string' ? shape.trim().toLowerCase() : '';
  const sized = pair ?? /^(\d{3,5})\s*[x×*]\s*(\d{3,5})(?:\s*px)?$/u.exec(words)?.slice(1).map(Number);
  if (sized) { const [width, height] = [Math.round(inRange(sized[0], 16, 12_000, `${called}: the width in size`)), Math.round(inRange(sized[1], 16, 12_000, `${called}: the height in size`))]; return { ratio: width / height, size: { width, height }, name: `${width.toString()}x${height.toString()}` }; }
  const [across, down] = NAMED[words] ?? /^(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)$/u.exec(words)?.slice(1).map(Number) ?? [0, 0];
  if (!(across > 0 && down > 0) || across / down > 8 || down / across > 8) throw new Error(`${called}: a size is a shape like '4:5', ${Object.keys(NAMED).map((name) => `'${name}'`).join(', ')}, or [width, height] in pixels, like [1600, 1600]. Not ${JSON.stringify(shape) ?? 'nothing'}.`);
  return { ratio: across / down, size: null, name: NAMED[words] ? words : `${across.toString()}x${down.toString()}` };
}

/** What the file of this format ends on. */
export const nameOfShape = (shape: Shape): string => shapeOf(shape).name;

/** A mask of the photo as it lies in the fitted one. */
export function carriedOver(mask: Mask, { came: { by, left, top }, height, width }: Fitted, photo: Picture): Mask {
  const made = blankPicture(width, height), data = new Uint8Array(width * height), dx = left - (photo.left || 0), dy = top - (photo.top || 0);
  for (let y = 0; y < height; y += 1) { const from = Math.floor((y + 0.5) / by + dy); if (from >= 0 && from < mask.height) for (let x = 0; x < width; x += 1) { const at = Math.floor((x + 0.5) / by + dx); if (at >= 0 && at < mask.width) data[y * width + x] = mask.data[from * mask.width + at]!; } }
  return new Mask(made, data);
}

/** Where the photo went: what lay at x, y in it lies at (x - left) * by, (y - top) * by now. */
export interface Fitted extends Picture, Told { /** What it has to be told, where it cannot know what counts. */ readonly asks: string | null; /** Of `wrong`, what nobody would want to be handed. */ readonly stops: readonly string[]; readonly came: { readonly left: number; readonly top: number; readonly by: number } }

export function fit(given: Picture, shape: Shape, { at, keep, margin, weight, ...more }: FitHow = {}): Fitted {
  const photo = { ...checkedPicture(given), left: 0, top: 0 }, { name, ratio, size } = shapeOf(shape), wrongName = Object.keys(more)[0];
  if (wrongName) throw new Error(`fit takes {keep, at, margin, weight}, not ${wrongName}.`);
  if (margin !== undefined) inRange(margin, 0, 0.45, 'fit: margin', 'It is a share of the shorter side: 0.1 is a tenth.');
  if (at !== undefined) { if (!Array.isArray(at) || at.length !== 2) throw new Error('fit: at is where the middle of its foot stands, in shares of the new picture, like [0.8, 0.9].'); at.forEach((one) => inRange(one, 0, 1, 'fit: at', 'Shares go from 0 at the left and top to 1.')); }
  if (weight !== undefined) inRange(weight, 5, 100_000, 'fit: weight', 'It is in kB: 500 is half a megabyte.');
  if (photo.width < 32 || photo.height < 32) throw new Error('This picture is too small for another format: it needs 32 pixels each way.');
  const seen = seenIn(photo), named = keep === undefined ? null : boxOf(keep, given);
  const frame = frameIn(seen, ratio, { named, ...(margin === undefined ? {} : { margin }), ...(at ? { at } : {}), ...(size ? { size } : {}) }), made = built(photo, frame, size);
  if (at !== undefined && !frame.stays) throw new Error('fit: at says where something stands, and no one thing stands out here: name it, as {keep: [left, top, right, bottom], at: [0.8, 0.9]}, or with find before it.');
  const wrong: string[] = [], { cutsOff, cutsWords, isLaid, loses, more: grown, stays } = frame, share = (value: number): string => `${Math.round(value * 100).toString()} %`;
  const again = size ? `[${size.width.toString()}, ${size.height.toString()}]` : `'${name.replace('x', ':')}'`, asks = frame.asks ? `This is a scene, and ${name.replace('x', ':')} cuts much of it away: say what has to stay whole, as you see it, .fit(${again}, {keep: [left, top, right, bottom]}), or a list of places. Of a photo in your own hands: fit(photo, ${again}, {keep: seen(photo, [left, top, right, bottom])}).` : null;
  const off = `What matters did not fit whole: it is cut at the ${cutsOff.join(' and the ')}. Another shape, or less in \`keep\`, holds it.`, stops = [...(asks ? [asks] : []), ...(cutsOff.length ? [off] : []), ...(cutsWords ? ['A side of it runs through words: name them in `keep`, or take another shape.'] : [])];
  if (asks) wrong.push(asks);
  if (isLaid) wrong.push('Words or things reach the edges, so the format could not be had by cropping: all of the photo stays, with a plain band beside it.');
  wrong.push(...stops.slice(asks ? 1 : 0));
  if (!cutsOff.length && !isLaid && loses > 0.12) wrong.push('Something of the scene around it is cut off.');
  if (stays && !named && (stays.right - stays.left) * (stays.bottom - stays.top) < 0.04 * (frame.right - frame.left) * (frame.bottom - frame.top)) wrong.push('The thing is small in the picture.');
  if (size && made.width < size.width - 1) wrong.push(`It is ${made.width.toString()} by ${made.height.toString()} pixels and not ${name.replace('x', ' by ')}: larger it would get soft.`);
  const did = isLaid ? 'with a plain band' : [loses > 0.001 || frame.crops > 0.02 ? `${share(frame.crops)} of the photo cropped` : '', grown > 0.005 ? 'the ground carried on at the edge' : ''].filter(Boolean).join(', ');
  // A file that is to be light is pressed first, and made smaller only when that would show.
  let out = made, quality: number | null = null;
  if (weight !== undefined) for (let tries = 0; tries < 6; tries += 1) {
    const now = qualityFor(out, weight * 1000);
    quality = now.quality;
    if (now.isEnough || Math.min(out.width, out.height) < 200) break;
    out = resize(made, { width: Math.round(out.width * 0.8), height: Math.round(out.height * 0.8), fit: 'stretch' });
  }
  if (out !== made) wrong.push(`It is ${out.width.toString()} by ${out.height.toString()} pixels, or a file of ${(weight ?? 0).toString()} kB would look bad.`);
  const result = Object.assign(told(out, { said: `The picture is ${size ? `${out.width.toString()} by ${out.height.toString()}` : name.replace('x', ':')} now${did ? `, ${did}` : ''}.`, sure: asks ? Math.min(DOUBT, frame.sure) : frame.sure, wrong }), { asks, stops, came: { left: frame.left + (given.left || 0), top: frame.top + (given.top || 0), by: out.width / (frame.right - frame.left) } });
  return quality === null ? result : rememberQuality(result, quality);
}

function built(photo: Picture, frame: Frame, size: { readonly width: number; readonly height: number } | null): Picture {
  const wide = frame.right - frame.left, high = frame.bottom - frame.top, by = size ? Math.min(MOST_ENLARGED, size.width / wide) : 1, isFull = size !== null && size.width / wide <= MOST_ENLARGED;
  const width = isFull ? size.width : Math.max(1, Math.round(wide * by)), height = isFull ? size.height : Math.max(1, Math.round(high * by));
  const rim = (side: Side, isOut: boolean): number => (isOut && !frame.isLaid && !frame.isClear ? rimAt(photo, side) : 0), inside: Box = {
    left: Math.max(rim('left', frame.left < -0.5), Math.round(frame.left)), top: Math.max(rim('top', frame.top < -0.5), Math.round(frame.top)),
    right: Math.min(photo.width - rim('right', frame.right > photo.width + 0.5), Math.round(frame.right)), bottom: Math.min(photo.height - rim('bottom', frame.bottom > photo.height + 0.5), Math.round(frame.bottom)),
  };
  const isWhole = frame.left >= -0.5 && frame.top >= -0.5 && frame.right <= photo.width + 0.5 && frame.bottom <= photo.height + 0.5, part = cut(photo, inside);
  const to = isWhole ? { width, height } : { width: Math.min(width, Math.max(1, Math.round((inside.right - inside.left) * by))), height: Math.min(height, Math.max(1, Math.round((inside.bottom - inside.top) * by))) };
  const sized = to.width === part.width && to.height === part.height ? part : by > PLAIN_ENLARGED ? enlargeWithDetail(part, to) : resize(part, { ...to, fit: 'stretch' });
  if (isWhole) return { width, height, left: 0, top: 0, data: sized.data };
  const left = Math.min(width - to.width, Math.max(0, Math.round((inside.left - frame.left) * by))), top = Math.min(height - to.height, Math.max(0, Math.round((inside.top - frame.top) * by))), out = frame.isLaid && frame.color ? fill(width, height, frame.color) : blankPicture(width, height);
  for (let y = 0; y < to.height; y += 1) out.data.set(sized.data.subarray(y * to.width * 4, (y + 1) * to.width * 4), ((y + top) * width + left) * 4);
  if (frame.isLaid || frame.isClear) return out;
  // The two sides first, over the height of the photo; then what is above and below over all of the width, so that the corners go on, too.
  const bare = (side: Side): number => frame.bare[side] * by;
  if (left) carryOn(out, sized, 'left', { more: left, bare: bare('left') }, { left, top });
  if (left + to.width < width) carryOn(out, sized, 'right', { more: width - left - to.width, bare: bare('right') }, { left, top });
  if (top || top + to.height < height) {
    const band = to.width === width ? sized : cut(out, { left: 0, top, right: width, bottom: top + to.height });
    if (top) carryOn(out, band, 'top', { more: top, bare: bare('top') }, { left: 0, top });
    if (top + to.height < height) carryOn(out, band, 'bottom', { more: height - top - to.height, bare: bare('bottom') }, { left: 0, top });
  }
  return out;
}
