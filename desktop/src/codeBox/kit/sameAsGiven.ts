/**
 * Copies in which nothing is changed: a program that goes through all files saves the ones that needed nothing, too, and the
 * person gets them twice. Told by our own code from what came out, for no tokens; its writer decides, because a complete set
 * or a plain copy can be what the person wants.
 */
export interface SameCopy { readonly name: string; readonly from: string }

/** The first words, by which a runner knows that a look is needed even where it would go without. */
export const SAME_AS_GIVEN = 'Not changed at all: ';

export const isSameBytes = (one: Uint8Array, other: Uint8Array): boolean => one.byteLength === other.byteLength && one.every((byte, at) => byte === other[at]);

export function sameAsGiven(copies: readonly SameCopy[], changed: number): string {
  if (!copies.length) return '';
  const are = copies.slice(0, 40).map(({ from, name }) => `${name} (from ${from})`).join(', '), more = copies.length > 40 ? ` and ${(copies.length - 40).toString()} more` : '';
  return `${SAME_AS_GIVEN}${are}${more}. ${changed
    ? 'The person has these files already. Save only what had to change, unless they asked for a complete set or for copies.'
    : 'Either what they asked for did not happen, or it needs no copy: a new name or folder is `rename`.'}`;
}
