/** Where a thing or a picture goes, under front 4: a corner word, two shares from 0 to 1, or a spot in pixels as the picture is seen (photoChain.ts). */
import { unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';

import type { Corner } from './lineFront';

const WORDS: readonly string[] = ['top left', 'top', 'top right', 'left', 'middle', 'right', 'bottom left', 'bottom', 'bottom right'] satisfies readonly Corner[];
type Two = readonly [number, number];
interface Size { readonly width: number; readonly height: number }
const isNumbers = (value: unknown, many: number): value is readonly number[] => Array.isArray(value) && value.length === many && value.every((one) => typeof one === 'number' && Number.isFinite(one));
export const isWord = (at: unknown): at is Corner => typeof at === 'string' && WORDS.includes(at);
/** The same corner said the other way round, or as a page has it. */
const OTHERS: Readonly<Record<string, string>> = { center: 'middle', centre: 'middle', 'middle left': 'left', 'middle right': 'right', 'center left': 'left', 'center right': 'right', 'top center': 'top', 'bottom center': 'bottom', 'top middle': 'top', 'bottom middle': 'bottom' };
export function wordIn(at: unknown): Corner | null {
  if (typeof at !== 'string') return null;
  const plain = at.trim().toLowerCase().replace(/[\s_-]+/gu, ' '), turned = plain.split(' ').reverse().join(' '), one = [plain, OTHERS[plain], turned, OTHERS[turned]].find(isWord);
  return one ?? null;
}
/** Numbers of which one is above 1 are pixels, not shares. */
export const isPixels = (at: unknown): at is Two => isNumbers(at, 2) && at.some((one) => one > 1);
export const isBoxAt = (at: unknown): at is readonly [number, number, number, number] => isNumbers(at, 4) && at[2]! > at[0]! && at[3]! > at[1]!;

/**
 * Shares or a word, for a picture that is only made by this step. `isExact`: its size was given in pixels, so a spot that lies outside of it as it is
 * seen and inside of it as it was given can only be meant that way.
 */
export function spotIn(called: string, at: unknown, size: Size, counted: CountedAs, { is, isExact }: { readonly is: string; readonly isExact: boolean }): Corner | Two | undefined {
  if (at === undefined) return undefined;
  const word = wordIn(at);
  if (word) return word;
  const unit = unitOf(size, counted), [wide, high] = [size.width / unit, size.height / unit];
  if (isNumbers(at, 2) && at.every((one) => one >= 0)) {
    const [x, y] = at as unknown as Two;
    if (x <= 1 && y <= 1) return [x, y];
    if (x <= wide && y <= high) return [x / wide, y / high];
    if (isExact && x <= size.width && y <= size.height) return [x / size.width, y / size.height];
    throw new Error(`${called}: at [${at.join(', ')}] lies outside of the new picture, which is ${Math.round(wide).toString()} by ${Math.round(high).toString()} as it is seen, its longer side at most 1000. ${is}: a word like 'bottom right', shares from 0 to 1 like [0.7, 0.9], or a spot in those pixels like [${Math.round(wide * 0.7).toString()}, ${Math.round(high * 0.9).toString()}].`);
  }
  throw new Error(`${called}: ${is}: a word like 'bottom right', shares of the new picture from 0 to 1 like [0.5, 0.9], or a spot as the new picture is seen, its longer side 1000, like [${Math.round(wide * 0.5).toString()}, ${Math.round(high * 0.9).toString()}].`);
}
/** For a step that sets by shares alone: about where a thing stands that lies in that corner. */
export const sharesOf = (at: Corner | Two | undefined): Two | undefined => (typeof at !== 'string' ? at : [at.includes('left') ? 0.27 : at.includes('right') ? 0.73 : 0.5, at.includes('top') ? 0.46 : at.includes('bottom') ? 0.94 : 0.7]);
