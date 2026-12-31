/** Of two finished pictures for one wish, the better one. A doubt may be wrong, and a mend may cost what was good: so the same judge holds both side by side before one is let go. */
import { view } from '@/lib/automation/askChain/shown';
import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { quoted } from '@/lib/automation/programBox/seenWords';
import { isRecord } from '@/lib/guards';

import type { Finished } from './look';
import { beside, closePlaces } from './pairs';

export const BETTER_PAGE = `Two finished pictures, A and B, were made for one wish of a person who runs a small shop. They get only one of them, and want to use it today, in their shop or in print. You made neither. You see what they gave, then A, then B, each whole; then close-ups of places where the two differ, A on the left and B on the right. All may be scaled for you: never judge size or sharpness by that.

First hold each against the wish, thing by thing: what was asked for is there, wholly, and nothing else was changed or lost. Then look for what would make the person send it back: a rest or a shadow of what should be gone, a piece of a thing missing or covered, something that sticks to it, a hard patch or a seam, a thing that floats or is tipped, words cut off or hard to read.
What only one of them has wrong decides. Another taste, a slightly other light or place, and what one has to search for, does not: then say "same".

Answer with one JSON object and nothing else:
{"A": "what the person would send A back for, one short plain sentence, or nothing", "B": "the same for B", "better": "A", "B" or "same"}`;

const WHOLE = 900, MOST_CLOSE = 4;
type Asker = (question: Omit<ModelAsk, 'model'>) => Promise<string>;

function betterIn(answer: string): 'A' | 'B' | 'same' | null {
  try { const raw: unknown = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)), said = isRecord(raw) ? raw.better : null; return said === 'A' || said === 'B' || said === 'same' ? said : null; } catch { return null; }
}

/** How much more the second one is worth: 2 when it is better in whichever order they are shown, -2 when the first one is; 0 when nobody can tell. */
export async function gainOf(wish: string, first: Finished, second: Finished, ask: Asker, known = ''): Promise<number> {
  const given = [first.given, first.before].filter((one) => one !== null), { isPair, places } = closePlaces(first.now, second.now, [], MOST_CLOSE), whole = (one: Pixels): Pixels => view(one, '', undefined, WHOLE).pixels;
  const [one, other] = [whole(first.now), whole(second.now)], close = isPair ? places.flatMap(({ before, now }) => (before ? [[before, now] as const] : [])) : [];
  const gains = await Promise.all([false, true].map(async (isTurned) => {
    const said = betterIn(await ask({
      for: 'result', page: BETTER_PAGE, pictures: [...given.map(whole), ...(isTurned ? [other, one] : [one, other]), ...close.map(([left, right]) => (isTurned ? beside(right, left) : beside(left, right)))],
      words: `The person said: ${quoted(wish)}\n\n${given.length ? `The first ${given.length === 1 ? 'picture shows' : `${given.length.toString()} pictures show`} what they gave. ` : ''}Then come A and B${close.length ? `, and ${close.length.toString()} close-up${close.length === 1 ? '' : 's'}, A on the left, B on the right` : ''}.${known && `\n\nA program checked this, and it is certain: ${known}`}`,
    }));
    return said === null || said === 'same' ? 0 : (said === 'B') === isTurned ? -1 : 1;
  }));
  return gains[0]! + gains[1]!;
}
