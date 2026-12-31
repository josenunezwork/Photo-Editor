import { expect, it } from 'vitest';

import { bareGroundOf } from './bareGroundOf';
import { shadow } from './castShadow';
import type { Doc } from './kit';
import { newGround, type GroundOptions } from './newGround';
import { ownShadow } from './ownShadow';
import type { Picture } from './pictures';
import type { Named } from './setting';

const W = 420, H = 360;
/** Right at the foot the darkest line is a little softer than it was. */
const NEAR = [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]] as const;
/** A round jar, cut out, where it stands in the photo. */
const jar = (): Named => {
  const width = 120, height = 160, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const isIn = y < height - 14 || ((x - 60) / 60) ** 2 + ((y - height + 14) / 14) ** 2 < 1; data.set([150, 60, 40, isIn ? 255 : 0], (y * width + x) * 4); }
  return { width, height, left: 140, top: 110, data, name: 'jar' };
};
/** Something faint and dark that lies apart below it. */
const blot = (across: number, down: number): Picture => { const width = across * 2, height = down * 2, data = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data[(y * width + x) * 4 + 3] = 17 * Math.max(0, 1 - ((x - across) / across) ** 2 - ((y - down) / down) ** 2); return { width, height, left: 200 - across, top: 275 - down, data }; };
/** The jar on a ground of its own light, with the shadow given; the grain is the same each time. */
function photoOf(thing: Named, cast: Picture | null, groundAt: (x: number, y: number) => number): Picture {
  const data = new Uint8ClampedArray(W * H * 4), over = ({ data: from, height, left, top, width }: Picture, x: number, y: number): readonly number[] => (x < left || y < top || x >= left + width || y >= top + height ? [0, 0, 0, 0] : [...from.subarray(((y - top) * width + x - left) * 4, ((y - top) * width + x - left) * 4 + 4)]);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const grain = (Math.imul(y * W + x, 0x9e3779b1) >>> 24) / 64 - 2, dark = cast ? over(cast, x, y)[3]! / 255 : 0, [r, g, b, a] = over(thing, x, y) as [number, number, number, number], light = groundAt(x, y) * (1 - dark) + grain;
    data.set(a ? [r, g, b, 255] : [light, light * 0.98, light * 0.94, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, left: 0, top: 0, data };
}

it('takes the shadow off a ground whose own light falls off, as deep as it was and nowhere else', () => {
  const thing = jar(), cast = shadow(thing), made = ownShadow(photoOf(thing, cast, (x, y) => 225 - x * 0.05 - y * 0.04), [thing]);
  if (!('shadow' in made)) throw new Error(made.why);
  const at = ({ data, height, left, top, width }: Picture, x: number, y: number): number => (x < left || y < top || x >= left + width || y >= top + height ? 0 : data[((y - top) * width + x - left) * 4 + 3]!);
  let off = 0, many = 0, far = 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { if (NEAR.some(([u, v]) => at(thing, x + u, y + v))) continue; const was = at(cast, x, y), is = at(made.shadow, x, y); if (was > 12) { off += Math.abs(was - is); many += 1; } else if (!was) far = Math.max(far, is); }
  expect(many).toBeGreaterThan(500);
  expect(off / many).toBeLessThan(5);
  expect(far).toBeLessThan(8);
});

it('finds the faint shadow far below a thing in the air, all of it, and takes no faint stain for one', () => {
  const thing = { ...jar(), top: 40 };
  const made = ownShadow(photoOf(thing, blot(80, 18), () => 215), [thing]);
  if (!('shadow' in made)) throw new Error(made.why);
  const { data, left, top, width } = made.shadow, at = (x: number, y: number): number => data[((y - top) * width + x - left) * 4 + 3] ?? 0;
  expect(at(200, 275)).toBeGreaterThan(9);
  expect(Math.min(at(155, 275), at(245, 275))).toBeGreaterThan(5);
  expect('why' in ownShadow(photoOf(thing, blot(20, 18), () => 215), [thing])).toBe(true);
});

/** A dark place as a layer over the whole photo, `at` gives how dark. */
const shadeOf = (at: (x: number, y: number) => number): Picture => { const data = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data[(y * W + x) * 4 + 3] = 255 * at(x, y); return { width: W, height: H, left: 0, top: 0, data }; };

it('takes no shade of the wall beside a thing for its shadow, and keeps one cast to the side, one that runs up along it, and a deep one on a wall close behind', () => {
  // The jar stands from 140 to 260 across and from 110 to 270 down.
  const thing = jar(), what = (at: (x: number, y: number) => number): string => { const made = ownShadow(photoOf(thing, shadeOf(at), () => 220), [thing]); return 'why' in made ? made.why : 'its own'; };
  const soft = (off: number): number => { const t = Math.min(1, Math.max(0, off)); return t * t * (3 - 2 * t); }, foot = (x: number, y: number): number => 0.3 * soft(1.2 - Math.hypot((x - 200) / 75, (y - 266) / 12)), wall = (x: number, y: number): number => 0.1 * soft((1 - Math.hypot((x - 275) / 75, (y - 205) / 80)) * 2.5);
  expect(what(wall)).toMatch(/wall or the room/u);
  expect(what((x, y) => Math.max(wall(x, y), foot(x, y)))).toMatch(/wall or the room/u);
  expect(what(foot)).toBe('its own');
  // Far to the side on the floor, as from a low lamp, and as faint and even as the shade of a wall.
  expect(what((x, y) => 0.11 * soft((1 - Math.hypot((x - 310) / 95, (y - 252) / 22)) * 2.5))).toBe('its own');
  // Seen from above it lies along the whole side, and is deepest at the thing.
  expect(what((x, y) => (x < 200 || y < 120 || y > 268 ? 0 : 0.22 * soft(1 - (x - 250) / 55)))).toBe('its own');
  expect(what((x, y) => 0.3 * soft((x - 150) / 8) * soft((310 - x) / 8) * soft((y - 125) / 8) * soft((275 - y) / 8))).toBe('its own');
});

it('the ground without a thing in the air has not its shadow either, so that one goes along with it', () => {
  const thing = { ...jar(), top: 40 }, ground = (x: number, y: number): number => 215 - x * 0.03 - y * 0.02, bare = bareGroundOf(photoOf(thing, blot(80, 18), ground), thing), plain = photoOf({ ...thing, data: new Uint8ClampedArray(thing.data.length) }, null, ground);
  const light = ({ data }: Picture, at: number, down: number): number => { let sum = 0; for (let y = down - 4; y <= down + 4; y += 1) for (let x = at - 4; x <= at + 4; x += 1) sum += data[(y * W + x) * 4 + 1]! / 81; return sum; };
  for (const [x, y] of [[200, 275], [160, 275], [240, 275], [200, 120]] as const) expect(Math.abs(light(bare!, x, y) - light(plain, x, y))).toBeLessThan(2.5);
});

it('says why where there is none, and where the ground is not plain', () => {
  const thing = jar(), why = (photo: Picture): string => { const made = ownShadow(photo, [thing]); return 'why' in made ? made.why : 'a shadow'; };
  expect(why(photoOf(thing, null, () => 220))).toMatch(/no shadow/u);
  expect(why(photoOf(thing, shadow(thing), (x, y) => ((Math.floor(x / 30) + Math.floor(y / 30)) % 2 ? 220 : 90)))).toMatch(/not plain/u);
});

it('sets the photo’s own shadow on a new ground, a new one when asked or when there is none, and says which', () => {
  const thing = jar(), cast = shadow(thing), photo = photoOf(thing, cast, () => 225), bare = photoOf(thing, null, () => 220);
  const made = (of: Picture, how: GroundOptions, one = thing): { readonly names: readonly string[]; readonly said: string } => {
    const names: string[] = [], said: string[] = [], doc = { add: (_: Picture, { name }: { name: string }) => { names.push(name); }, draw: () => of } as unknown as Doc;
    newGround(() => doc, of, one, '#336699', how, (words) => { said.push(words); });
    return { names, said: said.join(' ') };
  };
  const own = made(photo, {}), none = made(bare, {});
  expect(own.names).toHaveLength(3);
  expect(own.said).toMatch(/photo’s own/u);
  expect(none.names).toHaveLength(3);
  expect(none.said).toMatch(/new one, not the photo’s: .*no shadow/u);
  expect(made(photo, { on: 'floor' })).toEqual({ names: [own.names[0], cast.name, 'jar'], said: '' });
  expect(made(photo, { on: false }).names).toEqual(['Ground', 'jar']);
  // Moved, it is no longer where its shadow was.
  expect(made(photo, {}, { ...thing, left: 20 }).said).toMatch(/new one/u);
});
