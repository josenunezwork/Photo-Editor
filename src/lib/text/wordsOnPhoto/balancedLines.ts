/** Words that lean on the one after them: no line ends on one of these, or on a number, if it can be helped. */
const LEANING = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'at', 'by', 'for', 'from', 'with', 'or', 'and', 'as', 'is', 'my', 'our', 'your', '&']);

/** One word over another looks set on purpose only when neither is much shorter than the other. */
const PAIR = 0.4;

/** What it costs to end a line on this word; a line of just the even width costs 1. The end of a clause is a good place. */
function endingCost(word: string): number {
  if (LEANING.has(word.toLowerCase()) || /^\d+$/u.test(word)) return 1.5;
  return /[,;:.!?]$/u.test(word) ? -0.6 : 0;
}

/**
 * The words on `count` lines. Null where that would leave one word alone on the last line; two words of about the same
 * length may stand one over the other. The higher `evenness`, the more it matters that no line is wider than the rest.
 */
export function balancedLines(words: readonly string[], count: number, widthOf: (line: string) => number, evenness: number): string[] | null {
  const total = words.length;
  if (total === 0 || count < 1) return null;
  if (count === 1) return [words.join(' ')];
  if (total === 2 && count === 2) {
    const [first, second] = [widthOf(words[0]!), widthOf(words[1]!)];
    return Math.min(first, second) >= PAIR * Math.max(first, second) ? [...words] : null;
  }
  if (count >= total) return null;
  const even = widthOf(words.join(' ')) / count;
  if (!Number.isFinite(even) || even <= 0) return [words.join(' ')];
  // cheapest[end] and startOf[line][end]: the best way to set the first `end` words on the lines so far, and where its last line starts.
  let cheapest = Array.from({ length: total + 1 }, (_, end) => (end === 0 ? 0 : Infinity));
  const startOf: number[][] = [];
  for (let line = 1; line <= count; line += 1) {
    const next = Array<number>(total + 1).fill(Infinity);
    const starts = Array<number>(total + 1).fill(-1);
    for (let end = line; end <= total; end += 1) {
      for (let start = line - 1; start < end; start += 1) {
        if (!Number.isFinite(cheapest[start]!) || (line === count && end - start < 2)) continue;
        const cost = cheapest[start]! + (widthOf(words.slice(start, end).join(' ')) / even) ** evenness + (line < count ? endingCost(words[end - 1]!) : 0);
        if (cost < next[end]!) { next[end] = cost; starts[end] = start; }
      }
    }
    cheapest = next;
    startOf.push(starts);
  }
  if (!Number.isFinite(cheapest[total]!)) return null;
  const lines: string[] = [];
  for (let line = count - 1, end = total; line >= 0; line -= 1) {
    const start = startOf[line]![end]!;
    lines.unshift(words.slice(start, end).join(' '));
    end = start;
  }
  return lines;
}
