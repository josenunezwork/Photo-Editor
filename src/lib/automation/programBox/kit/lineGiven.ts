/** What a program gives to a step of a line, held against the contract (lineFront.ts) before any work: what is not known there would otherwise change nothing, and nobody would hear of it. */
import { shapeOf } from './fit';
import type { Size, Takes } from './lineFront';

const NONE = 'no options', HOLDS = ['data', 'mask', 'then', 'cx', 'names'] as const;
/** `{size: …}`, and no picture, mask, find, line, circle or saved layered file. */
export const isHow = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value) && !HOLDS.some((name) => name in value);

export function checkGiven(called: string, { how = [], like, most, trial = [] }: Takes, given: readonly unknown[]): void {
  const count = given.reduce<number>((last, one, n) => (one === undefined ? last : n + 1), 0), unknown = given.filter(isHow).flatMap((one) => Object.keys(one)).filter((name) => !how.includes(name) && !trial.includes(name));
  if (unknown.length) throw new Error(`${called} takes ${how.length ? `{${how.join(', ')}}` : NONE}, and not ${unknown.join(', ')}${unknown.some((name) => name === 'width' || name === 'height') && how.includes('size') ? ': write {size: [1200, 1200]} or {size: \'4:5\'}' : ''}. Like ${like}.`);
  if (count > most) throw new Error(`${called} takes ${most === 1 ? 'one value' : most ? `${most.toString()} values at most` : 'no value'}, not ${count.toString()}. Like ${like}.`);
}

/** In pixels. A shape alone is the smallest of that shape that holds all of `was`. */
export function pixelsOf(called: string, size: Size, { height, width }: { readonly width: number; readonly height: number }): { readonly width: number; readonly height: number } {
  const { ratio, size: exact } = shapeOf(size, undefined, called);
  return exact ?? (width / height > ratio ? { width, height: Math.round(width / ratio) } : { width: Math.round(height * ratio), height });
}
