import { countText, shortenName } from '@/lib/shell/copyFormat';

/** A notice shows three lines. */
export const NAMES_SHOWN = 3;

/** For the result of a run, whose photos nobody watched one by one: `a.tif, b.psd and 2 more: why`, once for each reason. */
export function photosByReason(photos: readonly { readonly title: string; readonly reason: string }[]): string[] {
  const names = new Map<string, string[]>();
  for (const { reason, title } of photos) names.set(reason, [...names.get(reason) ?? [], ...(title ? [shortenName(title, 28)] : [])]);
  return [...names].map(([reason, titles]) => {
    const more = titles.length > NAMES_SHOWN ? ` and ${countText(titles.length - NAMES_SHOWN)} more` : '';
    return titles.length > 0 ? `${titles.slice(0, NAMES_SHOWN).join(', ')}${more}: ${reason}` : reason;
  });
}
