/**
 * Which of two results for one wish is the worse one, by what was found against each. The order is the one in which a person would send them back:
 *
 * 1. Nothing is there: an empty picture, or the photo as it was. Nobody can use it, whatever speaks against the other one.
 * 2. Code is certain that much of the thing is gone or wrong, weighed by how much, in tenths: half of a cup that is missing, a thing that is soft all over.
 * 3. How many faults a person would see at a normal look: each doubt for which the look would send it back, and each other fault of code. A small hole is
 *    certain, and still only one fault among them. A result that nobody saw, or not all of it, counts as one, for nothing is known of it.
 *
 * Light doubts do not count: they may be none. Of two that are equal the later one stands, for it was made by a larger model that knew what was wrong.
 */
import type { Finding } from './resultEye';

export interface FoundAgainst { readonly findings: readonly Finding[]; readonly files: number; readonly isSeen: boolean }

/** The checks of glance.py that tell it. */
const NOTHING_THERE: ReadonlySet<string> = new Set(['changed', 'not_empty']);
/** Of the thing. From here on nobody misses it. */
const MUCH = 0.1;

function order({ files, findings, isSeen }: FoundAgainst): readonly number[] {
  const code = findings.filter(({ by }) => by === 'code'), nothing = new Set(code.filter(({ id }) => NOTHING_THERE.has(id)).map(({ picture }) => picture)).size;
  const others = code.filter(({ id }) => !NOTHING_THERE.has(id)), much = others.filter(({ share = 0 }) => share >= MUCH);
  return [
    nothing / Math.max(1, files),
    Math.round(10 * much.reduce((sum, { share = 0 }) => sum + share, 0)),
    others.length - much.length + findings.filter(({ by, isUnasked, weight }) => by === 'eye' && !isUnasked && weight === 2).length + Number(!isSeen),
  ];
}
export function isWorse(later: FoundAgainst, earlier: FoundAgainst): boolean {
  const now = order(later), before = order(earlier), at = now.findIndex((one, n) => one !== before[n]);
  return at >= 0 && now[at]! > before[at]!;
}
