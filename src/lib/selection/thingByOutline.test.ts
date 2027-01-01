import { beforeEach, expect, it, vi } from 'vitest';

import { cutThingUnderClick } from './subjectFinish';
import { thingByOutline } from './thingByOutline';

const WIDE = 160, HIGH = 120, CELLS = WIDE * HIGH;
type Inside = (x: number, y: number) => boolean;
const told = vi.hoisted((): { pale: Uint8Array | null; across: Uint8Array | null; shade: Uint8Array | null } => ({ pale: null, across: null, shade: null }));
const outline = (seed: Uint8Array | null) => seed && { width: 160, height: 120, seed, onEdge: 0.97 };
vi.mock('./paleOnPaper', () => ({ outlinePaleOnPaper: () => outline(told.pale) }));
vi.mock('./subjectByHue', () => ({ findSubjectByHue: () => null }));
vi.mock('./subjectByOutline', () => ({ findSubjectByOutline: () => null }));
vi.mock('./subjectAcrossSurfaces', async (original) => ({ ...await original<typeof import('./subjectAcrossSurfaces')>(), findSubjectAcrossSurfaces: () => outline(told.across) }));
vi.mock('./thingUnderClick', () => ({ thingUnderClick: () => null }));
vi.mock('./thrownShade', () => ({ withoutShadeDrawnIn: (alpha: Uint8Array) => alpha, withoutThrownShade: (alpha: Uint8Array) => told.shade && { alpha: alpha.map((v, i) => (told.shade![i] ? 0 : v)) } }));

const mask = (inside: Inside): Uint8Array => Uint8Array.from({ length: CELLS }, (_, i) => (inside(i % WIDE, Math.floor(i / WIDE)) ? 255 : 0));
const photo = (level: (x: number, y: number) => number) => ({ width: WIDE, height: HIGH, data: Uint8Array.from({ length: CELLS * 4 }, (_, i) => (i % 4 === 3 ? 255 : level((i >> 2) % WIDE, Math.floor((i >> 2) / WIDE)))) });
const clickAt = (shown: ReturnType<typeof photo>, x: number, y: number) => thingByOutline(shown, (x + 0.5) / WIDE, (y + 0.5) / HIGH);
const box = (left: number, top: number, right: number, bottom: number): Inside => (x, y) => x >= left && x < right && y >= top && y < bottom;
const thing = box(80, 30, 130, 100), onWall = photo((x, y) => (thing(x, y) ? 90 : 215));

beforeEach(() => { told.pale = mask(thing); told.across = null; told.shade = null; });

it('takes the outlined thing under the click, and nothing beside it', () => {
  expect(clickAt(onWall, 100, 60)?.seed).toEqual(told.pale);
  expect(clickAt(onWall, 30, 60)).toBeNull();
});

it('believes no outline that took a piece of the wall along, wherever it was clicked', () => {
  told.pale = mask((x, y) => thing(x, y) || Math.hypot(x - 60, y - 65) < 40);
  expect([clickAt(onWall, 40, 60), clickAt(onWall, 100, 60)]).toEqual([null, null]);
});

it('believes no outline before a ground as restless as itself', () => {
  expect(clickAt(photo((x, y) => (thing(x, y) ? 90 : 190 + 30 * Math.sin(x * 0.5) * Math.sin(y * 0.4))), 100, 60)).toBeNull();
});

it('takes no road or sea that runs on to three sides of the photo', () => {
  told.pale = mask((_, y) => y >= 50);
  expect(clickAt(photo((_, y) => (y >= 50 ? 90 : 215)), 100, 80)).toBeNull();
});

it('takes the bottle that was clicked and not the one beside it', () => {
  const left = box(30, 30, 60, 100), right = box(90, 30, 120, 100);
  told.pale = mask((x, y) => left(x, y) || right(x, y));
  expect(clickAt(photo((x, y) => (left(x, y) || right(x, y) ? 90 : 215)), 100, 60)?.seed).toEqual(mask(right));
});

it('finds the ground in the opening of a handle that another outline leaves open', () => {
  const opening = box(95, 50, 115, 80);
  told.across = mask((x, y) => thing(x, y) && !opening(x, y));
  expect(clickAt(onWall, 105, 65)).toBeNull();
  expect(clickAt(onWall, 85, 40)).not.toBeNull();
});

it('gives nothing for a click on the shade that the cut-out leaves behind', async () => {
  const foot = box(80, 85, 130, 100), ports = { preview: () => Promise.resolve(onWall), full: () => Promise.resolve(onWall), refine: (seed: Uint8Array) => Promise.resolve(seed) };
  told.shade = mask(foot);
  const cut = (x: number, y: number) => cutThingUnderClick((x + 0.5) / WIDE, (y + 0.5) / HIGH, false, WIDE, HIGH, ports);
  expect(await cut(100, 92)).toBeNull();
  expect((await cut(100, 50))?.isSecondLook).toBe(true);
});
