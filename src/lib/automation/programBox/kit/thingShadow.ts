/** The shadow under a thing in a layered file, where the kit's own `shadow` made it: it goes with the thing into another size, and another thing in its place gets its own. */
import { shadow } from './castShadow';
import type { Layer } from './kit';
import { blankPicture, readColor, type Picture } from './pictures';
import { onlyColor } from './records';
import type { Named } from './setting';

export interface ShadowWay { readonly on: 'floor' | 'wall'; /** Null: away from the light on its thing, whichever that is. */ readonly toRight: number | null; /** Its darkness beside the usual one. */ readonly by: number; readonly color: string }
export interface OwnShadow { readonly layer: Layer; readonly way: ShadowWay }
/** As much of both, and in the same places, that nobody drew it by hand; and so much that no other way is nearer. */
const ALIKE = 0.8, SAME = 0.98, DARK = 60;
/** The usual one first. */
const LEANS = { floor: [null, 0, 0.4, -0.4, 0.8, -0.8], wall: [null, 0, 0.3, -0.3, 0.8, -0.8] } as const;
const castAs = (thing: Named, { on, toRight }: Pick<ShadowWay, 'on' | 'toRight'>): Picture => shadow(thing, { on, ...(toRight === null ? {} : { toRight }) });

/** 1 where both lie in the same places, however dark each is; and how much darker the first is. */
function likeness(one: Picture, other: Picture): { readonly alike: number; readonly by: number } {
  const step = Math.max(1, Math.round(Math.max(one.width, one.height) / 160)), left = Math.min(one.left, other.left), top = Math.min(one.top, other.top), right = Math.max(one.left + one.width, other.left + other.width), bottom = Math.max(one.top + one.height, other.top + other.height);
  const at = ({ data, height, left: x0, top: y0, width }: Picture, x: number, y: number): number => (x < x0 || y < y0 || x >= x0 + width || y >= y0 + height ? 0 : data[((y - y0) * width + x - x0) * 4 + 3]!), pairs: (readonly [number, number])[] = [];
  let a = 0, b = 0;
  for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) { const u = at(one, x, y), v = at(other, x, y); if (u || v) { pairs.push([u, v]); a += u; b += v; } }
  if (!a || !b) return { alike: 0, by: 1 };
  let both = 0, all = 0;
  for (const [u, v] of pairs) { both += Math.min(u / a, v / b); all += Math.max(u / a, v / b); }
  return { alike: both / all, by: a / b };
}
function wayOf(own: Picture, thing: Picture): ShadowWay | null {
  const color = own.data.length ? onlyColor(own) : null;
  if (color === null || readColor(color).some((value) => value > DARK)) return null;
  let best: (ShadowWay & { alike: number }) | null = null;
  for (const on of ['floor', 'wall'] as const) for (const toRight of LEANS[on]) {
    const { alike, by } = likeness(own, castAs(thing, { on, toRight }));
    if (alike >= SAME) return { on, toRight, by, color };
    if (alike >= ALIKE && alike > (best?.alike ?? 0)) best = { on, toRight, by, color, alike };
  }
  return best;
}

/** Of a pattern it is looked for once, by the records of both. */
const known = new WeakMap<object, { readonly under: object; readonly way: ShadowWay | null }>();
/** The layer right under the thing that could be its shadow: a picture by itself that lies there, too. */
function pictureUnder(thing: Layer): Layer | null {
  const beside = thing.parent ? thing.parent.layers : thing.doc.layers, under = beside[beside.findIndex(({ record }) => record === thing.record) + 1];
  if (!under || under.kind !== 'picture' || under.hasMask || under.clipping || (thing.kind !== 'picture' && thing.kind !== 'smart object') || thing.right <= under.left || thing.left >= under.right || thing.bottom <= under.top || thing.top >= under.bottom) return null;
  return under;
}
/** That layer when it is dark and of one color, whoever drew it. */
export function darkUnder(thing: Layer): Picture | null {
  const own = pictureUnder(thing)?.picture(), color = own?.data.length ? onlyColor(own) : null;
  return own && color !== null && readColor(color).every((value) => value <= DARK) ? own : null;
}
/** The layer right under the thing, when it is the shadow that `shadow` gives of it. */
export function shadowUnder(thing: Layer): OwnShadow | null {
  const under = pictureUnder(thing);
  if (!under) return null;
  const kept = known.get(thing.record), way = kept?.under === under.record ? kept.way : wayOf(under.picture(), thing.picture());
  known.set(thing.record, { under: under.record, way });
  return way && { layer: under, way };
}
/** All of a design, by the keys of its layers: which shadow belongs to which thing. */
export function shadowsIn(layers: ReadonlyMap<string, Layer>): ReadonlyMap<string, { readonly key: string; readonly way: ShadowWay }> {
  const keys = new Map([...layers].map(([key, { record }]) => [record, key]));
  return new Map([...layers].flatMap(([key, layer]) => { const own = shadowUnder(layer); return own ? [[key, { key: keys.get(own.layer.record)!, way: own.way }] as const] : []; }));
}

const made = new WeakMap<Uint8ClampedArray, Map<string, Picture>>();
/** The shadow of another thing, cast as the old one was; none on the floor for what its photo cuts off at the bottom, for its foot is not there. The same thing in the next row has the same one. */
export function shadowOfNew(thing: Named, { by, color, on, toRight }: ShadowWay): Picture {
  if (on === 'floor' && thing.cutOff?.includes('bottom')) return blankPicture(1, 1, thing.left, thing.top);
  const all = made.get(thing.data) ?? new Map<string, Picture>(), key = [thing.width, thing.height, on, toRight, by, color].join(), known = all.get(key);
  if (known) return { ...known, left: known.left + thing.left, top: known.top + thing.top };
  const cast = castAs({ ...thing, left: 0, top: 0 }, { on, toRight }), [r, g, b] = readColor(color);
  for (let at = 0; at < cast.data.length; at += 4) { cast.data[at] = r; cast.data[at + 1] = g; cast.data[at + 2] = b; cast.data[at + 3] = cast.data[at + 3]! * by; }
  made.set(thing.data, all.set(key, cast));
  return { ...cast, left: cast.left + thing.left, top: cast.top + thing.top };
}
