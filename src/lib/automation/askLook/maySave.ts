/**
 * The one question after a step that changed a picture: may the result be saved by itself? What stops it is so plain that no eye is needed;
 * all else is a hint for whoever looks. No fault found is no proof that it is good: it says that nothing measured speaks against it.
 */
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { flaws, STOPS, type FlawKind, type Wanted } from './flaws';
import { mendFlaw } from './mendFlaw';

export interface Fault {
  readonly kind: FlawKind;
  /** A plain sentence without a place: whoever tells it knows in which pixels its reader thinks. */
  readonly say: string;
  /** Nothing is saved by itself as long as one of these stands. */
  readonly stops: boolean;
  readonly box: Box;
  /** From 0 to 1. */
  readonly sure: number;
}
export interface MaySave {
  readonly saves: boolean;
  /** The surest first. */
  readonly wrong: readonly Fault[];
  /** To go on with: the very same picture that was given; only where a place far from the work had changed, too, one with the photo put back there. */
  readonly pixels: Pixels;
  /** 0 is nothing. Of two ways to do the same step the one with less goes on. */
  readonly much: number;
}

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** `before`: the picture as it was before this step, of the same size. `wanted.mask`: where the step was to change it, if that is known; it makes the answer surer. */
export function maySave(before: Pixels, after: Pixels, wanted: Wanted = {}): MaySave {
  const found = flaws(before, after, wanted), stops = found.filter(({ sure }) => sure >= STOPS);
  // Only a place that nobody named is put right here. An edge that is wrong in one place is seldom right in the next: mended there alone, a bad picture would pass.
  const pixels = stops.length && stops.every(({ kind }) => kind === 'stray') ? stops.reduce((now, flaw) => mendFlaw(before, now, flaw) ?? now, after) : after, wrong = (pixels === after ? found : flaws(before, pixels, wanted)).map(({ box, kind, sure, words }): Fault => ({ kind, box, sure, say: sentence(words), stops: sure >= STOPS }));
  return { saves: !wrong.some(({ stops: isStop }) => isStop), wrong, pixels, much: wrong.reduce((sum, { stops: isStop, sure }) => sum + (isStop ? 1 : 0) + sure, 0) };
}
