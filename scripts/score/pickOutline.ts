/** The true outlines of things in the demo photos, fitted to their edges and checked by eye. They stand in `pickOutlines.json`. */
import { readFileSync } from 'node:fs';

export interface Outline { readonly photo: string; readonly size: readonly [number, number]; readonly loops: readonly (readonly (readonly [number, number, boolean])[])[] }
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Each corner as its step from the one before, two letters a number; `~` marks an unsure one. */
export const outlines: Readonly<Record<string, Outline>> = Object.fromEntries(Object.entries(JSON.parse(readFileSync(new URL('./pickOutlines.json', import.meta.url), 'utf8')) as Record<string, { photo: string; size: [number, number]; loops: string[] }>)
  .map(([name, { photo, size, loops }]): [string, Outline] => [name, { photo, size, loops: loops.map(text => {
    let x = 0, y = 0;
    const step = (letters: string) => LETTERS.indexOf(letters[0]!) * 64 + LETTERS.indexOf(letters[1]!) - 2048;
    return [...text.matchAll(/(..)(..)(~?)/gu)].map(([, across, down, unsure]) => { x += step(across!); y += step(down!); return [x, y, unsure === '~'] as const; });
  }) }]));

export function outlineOf(thing: string): Outline {
  const outline = outlines[thing];
  if (!outline) throw new Error(`No outline of ${thing}.`);
  return outline;
}
