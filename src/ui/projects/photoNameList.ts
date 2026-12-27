import { countNoun } from '@/lib/shell/copyFormat';

/*
 * What Ask's set and the consistency check both say. A file of its own: neither may load the other for one sentence.
 */

/** The answer to a wish that names a photo past the last one ("match them to photo 9" with three photos). */
export const onlySoManyPhotosHere = (count: number): string => `There ${count === 1 ? 'is' : 'are'} only ${countNoun(count, 'photo')} here.`;

/** Short photo-name list ("A, B and C", or "A, B and 3 more photos" above three). */
export function photoNameList(titles: readonly string[]): string {
  return titles.length > 3 ? `${titles.slice(0, 2).join(', ')} and ${countNoun(titles.length - 2, 'more photo')}`
    : titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)!}` : titles[0]!;
}
