/** Pictures, masks and values of a call as the tools behind cg read them. */
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import type { DeskPicture, NamedAnswer, NamedTool } from '../pydesk/deskToolsPort';

export type Size = Parameters<NamedTool>[1][number];
export const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
export const isWhole = (value: unknown, least: number, most: number): value is number => Number.isSafeInteger(value) && isIn(value, least, most);
export const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
export const isOneOf = <T>(value: unknown, all: readonly T[]): value is T => all.includes(value as T);
/** So many pixels a side at most, and the farthest that a place may lie outside of a picture. */
export const MOST_SIDE = 30_000;

export const asPicture = ({ data, height, width }: DeskPicture): Picture => ({ width, height, left: 0, top: 0, data });
export const bytesOf = ({ data }: Pick<Picture, 'data'>): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
export const areaOf = ({ height, width }: Size): number => width * height * 4;

/** A mask comes as a picture a quarter as wide: four of its pixels in each one of that. */
export const isMaskOf = (mask: Size | undefined, { height, width }: Size): boolean => mask?.width === Math.ceil(width / 4) && mask.height === height;
export function maskIn(photo: Picture, { data, width: quarter }: DeskPicture): Mask {
  const { height, width } = photo, cover = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) cover.set(data.subarray(y * quarter * 4, y * quarter * 4 + width), y * width);
  return new Mask(photo, cover);
}

/** The kit will not do it, and the program is told why. `isNone`: the call was right, and there is no such thing. It is not kept: another font may come. */
export const refused = (why: string, isNone = false): NamedAnswer => ({ value: { why, isNone }, blocks: [], isPassing: true });
/** What the kit says to its own programs, by a part of it, and what a program at the desk is told instead. Of any other error it hears that the tool failed. */
export type Refusals = readonly (readonly [part: RegExp, told: (...found: readonly string[]) => string])[];
export function toldBy(refusals: Refusals, said: string): string | null {
  for (const [part, told] of refusals) { const found = part.exec(said); if (found) return told(...found.slice(1)); }
  return null;
}
