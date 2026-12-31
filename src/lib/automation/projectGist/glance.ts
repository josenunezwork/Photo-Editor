/** The one look over what came out: many pairs on a sheet, each photo beside its result, and what code found already. Only what is sent back here or stands out by measure is looked at large. */
import { pairsSheet } from '@/lib/automation/askSet/sheets';
import type { SetAsk } from '@/lib/automation/askSet/types';
import type { Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

/** Pairs in one question, each picture 490 pixels large; all questions leave at once. Measured on 24 pairs with 14 planted faults (30 December): Sonnet found 13 with 2 pairs and 8 with 8; Haiku 9 to 11 with 1 or 2, and 6 with 8 or 12. */
export const ON_PAGE = 2;
export const GLANCE_PAGE = `You check what one short program made of a group of product photos before a shop puts them up. The sheet shows pairs, both with the same number: first the shop's photo, right after it the finished picture. Look at each pair for itself and take your time.
For each pair, hold the finished picture against the photo:
- What the wish wants gone: is all of it gone, also what is clear, pale or thin (a stand, a foot, a hand, a thread)? Is the old ground gone in every opening, and is no rim of it left around the thing?
- What the wish wants: is it there, a shadow too, and the same as on the other pairs? A badge or words may be a little smaller, or in another corner, where the thing leaves no room.
- The thing: is it whole, with all its parts, in its own color, as sharp as in the photo?
Name only what you see. If a place is too small to tell, say "look" and where: somebody then sees it large. Most pairs are usually right; none has to be wrong.
Answer with one JSON object alone, one entry for EVERY number: {"pairs": [{"n": 1, "is": "right"}, {"n": 2, "is": "wrong", "why": "in at most 12 words what and where"}, {"n": 3, "is": "look", "why": "where, in at most 8 words"}]}`;
export interface Glance { readonly is: 'right' | 'wrong' | 'look'; readonly why: string }

/** `pairs`: photo and result, small. Numbers start at 1. `measured`: for each what code says against it, '' for nothing. */
export function askGlance(wish: string, pairs: readonly (readonly [photo: Pixels, result: Pixels])[], measured: readonly string[] = []): SetAsk {
  const odd = measured.flatMap((why, n) => (why ? [`${(n + 1).toString()}: ${why.slice(0, 400)}`] : []));
  return { for: 'look', page: GLANCE_PAGE, words: `The wish: “${wish}”\n${pairs.length.toString()} pairs.${odd.length ? `\nMeasured, and not always true, so look there yourself:\n${odd.join('\n')}` : ''}`, pictures: [pairsSheet(pairs)] };
}
/** The same pair once more as large as a question takes, two pictures instead of one: for a "look", which costs far less than sending a right photo to be mended. */
export function askCloser(wish: string, photo: Pixels, result: Pixels, why: string): SetAsk {
  return { for: 'look', page: GLANCE_PAGE, words: `The wish: “${wish}”\n1 pair, large: the first picture is the photo, the second the finished one. Somebody who saw it small could not tell: ${why || 'look at all of it'}. Look there and say "right" or "wrong", not "look".`, pictures: [photo, result] };
}
/** Whoever is not spoken of was not looked at. */
export function glancesIn(text: string, count: number): (Glance | null)[] {
  const out = Array.from({ length: count }, (): Glance | null => null);
  let said: unknown;
  try { said = JSON.parse(text.slice(Math.max(0, text.indexOf('{')), text.lastIndexOf('}') + 1)); } catch { return out; }
  if (!isRecord(said) || !Array.isArray(said.pairs)) return out;
  for (const one of said.pairs) if (isRecord(one) && (one.is === 'right' || one.is === 'wrong' || one.is === 'look')) { const n = Number(one.n); if (Number.isInteger(n) && n >= 1 && n <= count) out[n - 1] = { is: one.is, why: typeof one.why === 'string' ? one.why.trim() : '' }; }
  return out;
}
