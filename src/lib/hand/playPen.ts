import { lightOfPlace } from './matchCopy';
import { LINEAR, toByteFast, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import type { HandCover } from './shape';
import { withoutPale } from './paleParts';
import type { HandPhoto } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

type Rgb = readonly [number, number, number];
const lightOf = (r: number, g: number, b: number): number => r * 0.2126 + g * 0.7152 + b * 0.0722;

/** A color at another light. */
function tinted(light: number, cr: number, cg: number, cb: number, own: number, maxC: number): Rgb {
  // What the color cannot reach at this light goes to white, as paint in the sun does.
  const k = light / own, top = maxC * k;
  const over = top > 1 ? Math.max(0, 1 - light) / Math.max(1e-6, top - light) : 1;
  return [light + (cr * k - light) * over, light + (cg * k - light) * over, light + (cb * k - light) * over];
}

const SAY = { clone: 'Copied it there as it is: what lies around the place is something else.', tint: 'Gave it the color and kept its light.', paint: 'Painted it.' };

/** How strong the same color shows at a light, measured on nine things in photos: full in the shade, half of it by a fourth of white. */
export const strengthAt = (light: number): number => 1 / (1 + (Math.max(0.03, light) / 0.25) ** 0.85);
/** The color of a thing at another light than the one it was named at. */
function atLight([r, g, b]: Rgb): (light: number) => Rgb {
  const g0 = Math.log(g + 0.002), warm = Math.log(r + 0.002) - g0, cold = Math.log(b + 0.002) - g0, named = strengthAt(lightOf(r, g, b));
  return (light) => { const k = Math.min(1.15, strengthAt(light) / named), cr = Math.exp(warm * k), cb = Math.exp(cold * k); return tinted(light, cr, 1, cb, lightOf(cr, 1, cb), Math.max(cr, 1, cb)); };
}

/** From this strength on a hue unlike the asked one is a color of its own. */
const OWN = 0.14;
/** How much of `color` a pixel lacks: all where it is gray, nothing where it has as much of any color. */
function lacksOf(color: Rgb): (r: number, g: number, b: number) => number {
  const hue = (r: number, g: number, b: number): number => { const l = Math.log(g + 0.004); return Math.hypot(Math.log(r + 0.004) - l, Math.log(b + 0.004) - l); }, asked = Math.max(0.02, hue(...color));
  const way = (r: number, g: number, b: number) => { const l = Math.log(g + 0.004); return [Math.log(r + 0.004) - l, Math.log(b + 0.004) - l] as const; }, [ax, ay] = way(...color), isOther = (r: number, g: number, b: number) => { const [x, y] = way(r, g, b); return x * ax + y * ay < 0.7 * asked * Math.hypot(x, y); };
  // A pale green wall beside a red shoe has little color next to the red, but it has its own.
  return (r, g, b) => { const own = hue(r, g, b); return Math.min(1, Math.max(0, 2 * (1 - own / (own > OWN && isOther(r, g, b) ? Math.min(asked, 2 * OWN) : asked)))); };
}

/** The middle light of the place under `cover`, 0 to 1. */
function middleLight(photo: HandPhoto, { rect, data }: HandCover): number {
  const seen: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 20_000)));
  const src = photo.data, pw = photo.width;
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const p = ((y + rect.y) * pw + x + rect.x) * 4;
    if (data[y * rect.w + x]! > 0.6 && src[p + 3]!) seen.push(lightOf(LINEAR[src[p]!]!, LINEAR[src[p + 1]!]!, LINEAR[src[p + 2]!]!));
  }
  return Math.max(0.004, seen.sort((a, b) => a - b)[seen.length >> 1] ?? 0.2);
}

/** What light becomes on something that is dyed, so that its `middle` becomes that of the color (`asked`); light and dark keep their distance from it. */
function dyedLight(asked: number, middle: number): (light: number) => number {
  // Nothing shows on a thing dyed all white: above a light gray, white goes only a part of the way, though never below what the thing has.
  const ink = asked <= 0.65 || middle >= asked ? asked : Math.max(middle, 0.65 + (asked - 0.65) * 0.35);
  // On something much darker the folds are drawn together, or its grain would shout; on something much lighter a little of the shine stays.
  const more = ink / middle, keep = more > 4.5 ? Math.log(4.5) / Math.log(more) : 1, shine = more < 0.2 ? 0.04 : 0;
  // Folds in the sun would all run into white: from the middle on, light bends so that only what was white becomes white.
  const rise = keep * more * (1 - middle) / Math.max(1e-4, 1 - ink);
  return (light) => {
    const x = (light - middle) / Math.max(1e-4, 1 - middle);
    return x > 0 && rise > 1 ? ink + (1 - ink) * rise * x / (1 + (rise - 1) * x) : ink * Math.max(keep < 1 ? 0.06 : 0, light / middle) ** keep + shine * light;
  };
}

/** How much lighter or darker than the photo under it a drawing is, as a ratio, and whether most of it can be seen. */
function contrastOf(photo: HandPhoto, { rect, data }: HandPatch): { readonly contrast: number; readonly shows: boolean } {
  const ratios: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 20_000)));
  const src = photo.data, pw = photo.width;
  let most = 0, seen = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i]! > most) most = data[i]!;
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const i = (y * rect.w + x) * 4, p = ((y + rect.y) * pw + x + rect.x) * 4, a = data[i + 3]!;
    if (a < most * 0.6 || !a) continue;
    const f = a / 255;
    const sr = src[p]!, sg = src[p + 1]!, sb = src[p + 2]!;
    const lr = Math.round(sr + (data[i]! - sr) * f), lg = Math.round(sg + (data[i + 1]! - sg) * f), lb = Math.round(sb + (data[i + 2]! - sb) * f);
    const under = lightOf(LINEAR[sr]!, LINEAR[sg]!, LINEAR[sb]!) + 0.05;
    const over = lightOf(LINEAR[lr]!, LINEAR[lg]!, LINEAR[lb]!) + 0.05;
    const ratio = under > over ? under / over : over / under;
    ratios.push(ratio);
    if (ratio >= 2 || Math.abs(lr - sr) >= 70 || Math.abs(lg - sg) >= 70 || Math.abs(lb - sb) >= 70) seen += 1;
  }
  return { contrast: ratios.sort((a, b) => a - b)[ratios.length >> 1] ?? 1, shows: seen >= ratios.length * 0.6 };
}

/** Paint, tint and clone: what puts something new on the photo. */
export async function playPen(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke } = task, tool = stroke.tool as keyof typeof SAY, { line, cover, mix, hasRim, note, numbers } = await strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const cr = LINEAR[stroke.color[0]]!, cg = LINEAR[stroke.color[1]]!, cb = LINEAR[stroke.color[2]]!, color: Rgb = [cr, cg, cb];
  if (tool === 'tint' && stroke.natural) {
    const patch = await task.ports.natural(photo, cover, {
      color, natural: stroke.natural, amount: stroke.amount, scale: stroke.scale,
      softEdges: stroke.area && stroke.soft <= 3 * Math.max(1, stroke.scale),
      bounceLight: stroke.area,
    }, task.signal);
    return { say: patch ? `Colored it naturally as ${stroke.natural} and kept its light.${note}` : 'Nothing opaque lay under the path.', patch, path: line, numbers };
  }
  const { rect } = cover, rw = rect.w, rh = rect.h, rx = rect.x, ry = rect.y, cov = cover.data;
  const src = photo.data, pw = photo.width, ph = photo.height, data = new Uint8ClampedArray(rw * rh * 4);
  const marker = tool === 'paint' && stroke.pen === 'marker', middle = tool === 'tint' || marker ? middleLight(photo, cover) : 0.2;
  const amount = stroke.amount * (marker ? 0.75 : 1);
  const dx = tool === 'clone' ? Math.round(stroke.from!.x - line[0]!.x) : 0, dy = tool === 'clone' ? Math.round(stroke.from!.y - line[0]!.y) : 0;
  const light = tool === 'clone' ? lightOfPlace(photo, cover, dx, dy, stroke.area ? Math.min(rw, rh) / 2 : stroke.size) : null;
  const ownInk = lightOf(cr, cg, cb) || 1e-3, maxC = Math.max(cr, cg, cb), back = stroke.keep === 'light' ? lacksOf(color) : null, unlessPale = back && withoutPale(photo, cover), fades = back ? atLight(color) : null, dyed = dyedLight(ownInk, middle);
  // Middle gray says "without its color": a bright sky stays bright.
  const isGrayed = !stroke.drawn && stroke.color.every((v) => v === 128), dye = (l: number): Rgb => (isGrayed ? [l, l, l] : fades ? fades(l) : tinted(dyed(l), cr, cg, cb, ownInk, maxC));
  // The ink of a marker is a filter: print under it stays black. On a dark ground it covers a little, or nothing would show.
  const covers = marker ? 0.5 * Math.min(1, Math.max(0, (0.18 - middle) / 0.16)) : 0;
  const rimChange: ((own: Rgb) => Rgb) | null = !hasRim ? null
    : tool === 'tint' ? (own) => {
      const full = dye(lightOf(own[0], own[1], own[2])), k = back ? back(own[0], own[1], own[2]) : 1;
      return k === 1 ? full : [own[0] + (full[0] - own[0]) * k, own[1] + (full[1] - own[1]) * k, own[2] + (full[2] - own[2]) * k];
    }
    : marker ? (own) => [cr * (own[0] + (1 - own[0]) * covers), cg * (own[1] + (1 - own[1]) * covers), cb * (own[2] + (1 - own[2]) * covers)]
    : () => color;
  let tintLut: Uint8Array | null = null;
  if (tool === 'tint') {
    tintLut = new Uint8Array(4097 * 3);
    for (let k = 0; k <= 4096; k += 1) {
      const t = dye(k / 4096);
      tintLut[k * 3] = toByteFast(t[0]); tintLut[k * 3 + 1] = toByteFast(t[1]); tintLut[k * 3 + 2] = toByteFast(t[2]);
    }
  }
  const [paintR, paintG, paintB] = stroke.color, isPaint = tool === 'paint', isTint = tool === 'tint', isClone = tool === 'clone';
  let any = false;
  for (let y = 0; y < rh; y += 1) {
    const sy = y + ry + dy, dstY = y + ry;
    if (sy < 0 || sy >= ph) continue;
    let idx = y * rw, o = idx * 4;
    const srcRow = sy * pw, dstRow = dstY * pw;
    for (let x = 0; x < rw; x += 1, idx += 1, o += 4) {
      const own = amount * (unlessPale ? unlessPale(idx) : 1), v = cov[idx]! * own;
      if (!(v > 0.002)) continue;
      const sx = x + rx + dx;
      if (isClone && (sx < 0 || sx >= pw)) continue;
      const p = (srcRow + sx) * 4, srcA = isPaint ? 255 : src[p + 3]!;
      if (srcA === 0) continue;
      if (hasRim && srcA === 255 && src[(dstRow + x + rx) * 4 + 3] === 255 && hasRim(idx)) {
        const change = isClone ? (() => {
          const or = LINEAR[src[p]!]!, og = LINEAR[src[p + 1]!]!, ob = LINEAR[src[p + 2]!]!, m = light?.(x + rx, dstY);
          return () => (m ? [or * m[0], og * m[1], ob * m[2]] as const : [or, og, ob] as const);
        })() : rimChange!;
        // A pixel the thing shares with its background changes only by the thing's own part of it.
        const shared = mix(idx, change, own);
        if (shared) { data[o] = shared[0]; data[o + 1] = shared[1]; data[o + 2] = shared[2]; data[o + 3] = 255; any = true; continue; }
      }
      const share = back ? back(LINEAR[src[p]!]!, LINEAR[src[p + 1]!]!, LINEAR[src[p + 2]!]!) : 1, alpha = (v * share * srcA + 0.5) | 0;
      if (alpha === 0) continue;
      if (isTint) {
        const li = (((LINEAR[src[p]!]! * 0.2126 + LINEAR[src[p + 1]!]! * 0.7152 + LINEAR[src[p + 2]!]! * 0.0722) * 4096 + 0.5) | 0) * 3;
        data[o] = tintLut![li]!; data[o + 1] = tintLut![li + 1]!; data[o + 2] = tintLut![li + 2]!;
      } else if (marker) {
        const or = LINEAR[src[p]!]!, og = LINEAR[src[p + 1]!]!, ob = LINEAR[src[p + 2]!]!;
        data[o] = toByteFast(cr * (or + (1 - or) * covers)); data[o + 1] = toByteFast(cg * (og + (1 - og) * covers)); data[o + 2] = toByteFast(cb * (ob + (1 - ob) * covers));
      } else if (isClone) {
        const m = light?.(x + rx, dstY);
        data[o] = m ? toByteFast(LINEAR[src[p]!]! * m[0]) : src[p]!;
        data[o + 1] = m ? toByteFast(LINEAR[src[p + 1]!]! * m[1]) : src[p + 1]!;
        data[o + 2] = m ? toByteFast(LINEAR[src[p + 2]!]! * m[2]) : src[p + 2]!;
      } else { data[o] = paintR; data[o + 1] = paintG; data[o + 2] = paintB; }
      data[o + 3] = alpha > 255 ? 255 : alpha;
      any = true;
    }
  }
  if (!any) return { say: isClone ? 'Nothing lay at "from" to copy.' : 'Nothing opaque lay under the path.', patch: null, path: line, numbers };
  const patch = { rect, data };
  if (isClone || stroke.area) return { say: `${light ? 'Copied it there and matched it to the light of the place.' : back ? `Gave back the color where it was gone; the light, and what still had color, stayed.${unlessPale ? ' Its pale parts, which had none, stayed as they were.' : ''}` : SAY[tool]}${note}`, patch, path: line, numbers };
  const { contrast, shows } = contrastOf(photo, patch), done = stroke.drawn === 'write' ? 'Wrote it.' : stroke.drawn === 'sign' ? 'Drew the sign.' : SAY[tool];
  return { say: `${done}${shows ? '' : ` It hardly shows there: take a much ${middle > 0.2 ? 'darker' : 'lighter'} color${stroke.amount < 0.8 ? ' or a higher "amount"' : ''}.`}${note}`, patch, path: line, numbers: { ...numbers, contrast: rounded(contrast, 1) } };
}
