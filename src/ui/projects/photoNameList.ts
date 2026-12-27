import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Short photo-name list ("A, B and C", or "A, B and 3 more photos" above three). A file of its own: Ask's set and the
 * consistency check both say it, and neither may load the other for one sentence.
 */
export function photoNameList(titles: readonly string[]): string {
  return titles.length > 3 ? `${titles.slice(0, 2).join(', ')} and ${countNoun(titles.length - 2, 'more photo')}`
    : titles.length > 1 ? `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)!}` : titles[0]!;
}
