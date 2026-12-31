import { expect, it } from 'vitest';

import type { Pixels, Size } from '@/lib/automation/askChain/types';

import { heldByCode } from './heldByCode';

const WIDE = 200, HIGH = 160;
type Is = (x: number, y: number) => boolean;
/** A beam on two feet; with `slope` the right one stands lower, as a long thing seen from its corner. */
const beam = (slope: number): Is => (x, y) => { const down = Math.round((x - 20) * slope); return x >= 20 && x < 180 && ((y >= 40 + down && y < 64 + down) || ((x < 36 || x >= 164) && y >= 64 + down && y < 76 + down)); };
const drawn = (is: Is, ground: readonly number[]): Pixels => { const data = new Uint8ClampedArray(WIDE * HIGH * 4).fill(255); for (let p = 0; p < WIDE * HIGH; p += 1) data.set(is(p % WIDE, Math.floor(p / WIDE)) ? [110, 70, 40] : ground, p * 4); return { width: WIDE, height: HIGH, data }; };
const coverOf = (is: Is) => ({ height, width }: Size): Uint8Array => Uint8Array.from({ length: width * height }, (_, p) => (is(Math.floor((p % width + 0.5) * WIDE / width), Math.floor((Math.floor(p / width) + 0.5) * HIGH / height)) ? 255 : 0));
const faultsOf = (is: Is, program: string): readonly string[] => heldByCode('beam.png', drawn(is, [240, 240, 242]), drawn(is, [233, 226, 214]), coverOf(is), program).faults.map(({ why }) => why);

it('names a thing that is set with its shadow under one of two feet, and nothing else about its stand', () => {
  const ON_BRAND = "(photo, knobs) => photo.find('the beam', own.box).ground('#e9e2d6', {size: '5:4', fills: 0.8})";
  expect(faultsOf(beam(0.3), ON_BRAND)).toEqual([expect.stringContaining('two heights')]);
  expect(faultsOf(beam(0), ON_BRAND)).toEqual([]);
  expect(faultsOf(beam(0.3), ON_BRAND.replace('fills: 0.8', 'fills: 0.8, shadow: false'))).toEqual([]);
});

it('names a thing that the photo cuts off at the bottom, where it is set anew with a shade all around it', () => {
  const ON_BRAND = "(photo, knobs) => photo.find('the person', own.box).ground('#e9e2d6', {size: '5:4', fills: 0.8})", person: Is = (x, y) => x >= 70 && x < 130 && y >= 30;
  expect(faultsOf(person, ON_BRAND)).toEqual([expect.stringContaining('cuts it off at the bottom')]);
  expect(faultsOf(person, ON_BRAND.replace('fills: 0.8', 'fills: 0.8, shadow: false'))).toEqual([]);
  expect(faultsOf(person, "(photo, knobs) => photo.find('the person', own.box).ground('#e9e2d6')")).toEqual([]);
});

it('counts a photo that came back as it was as not done, but where its recipe only makes the file lighter or gives it another format', () => {
  const same = drawn(beam(0), [240, 240, 242]), never = (program: string): string | null => heldByCode('beam.jpg', same, same, null, program).never;
  expect([never("photo.fit([200, 160], {weight: 150}).save({format: 'jpg'})"), never("photo.save({format: 'webp'})")]).toEqual([null, null]);
  expect([never('photo.light(0.2)'), never("photo.light(0.2).fit([200, 160], {weight: 150})"), never('photo.fit([200, 160])')]).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
});
