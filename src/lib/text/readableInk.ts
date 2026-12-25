import type { TextContent } from '@/model/Layer';

/** The ink Readable replaced, so turning it off gives it back while nobody has changed the words or their ink since. */
export const inkBefore = new Map<string, { readonly before: TextContent; readonly chosen: TextContent }>();

/** Words added since took the same ink; letters inked one by one are only known by the words they were in. */
export const sameInk = (a: TextContent, b: TextContent) => a.color === b.color && (a.content === b.content || (!a.runs && !b.runs)) && JSON.stringify(a.runs) === JSON.stringify(b.runs);

/** Words made readable while they were typed become a layer of their own, which can still give their first ink back. */
export function carryReadableInk(draftId: string, layerId: string): void {
  const earlier = inkBefore.get(draftId);
  inkBefore.delete(draftId);
  if (earlier) inkBefore.set(layerId, earlier);
}
