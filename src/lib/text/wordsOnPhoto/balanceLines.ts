/**
 * Balanced magazine-style line breaking for photo typography.
 *
 * Uses dynamic programming over word boundaries so lines stay visually even and a multi-line block
 * never strands a single word alone on its last line when any balanced break can avoid it.
 */

const SHORT_STICKY_WORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'to', 'at', 'by', 'for', 'or', 'and', 'as', 'is', 'it', 'be', 'no', 'so', 'we',
]);

/** Splits one paragraph into balanced lines inside `maxWidth`, preventing an orphan last word. */
function balanceParagraph(
  paragraph: string,
  maxWidth: number,
  measureWidth: (text: string) => number,
  maxLines?: number,
): string[] {
  const words = paragraph.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [];
  if (words.length === 1) return [words[0]!];

  const whole = words.join(' ');
  const wholeWidth = measureWidth(whole);
  if (wholeWidth <= maxWidth || maxLines === 1) return [whole];

  const n = words.length;
  const lineWidth = (start: number, end: number): number => measureWidth(words.slice(start, end).join(' '));

  // Estimate the minimum number of lines needed to fit inside maxWidth.
  let minLines = 1;
  let currentStart = 0;
  for (let i = 1; i < n; i += 1) {
    if (lineWidth(currentStart, i + 1) > maxWidth) {
      minLines += 1;
      currentStart = i;
    }
  }
  if (maxLines !== undefined && maxLines >= 1) {
    minLines = Math.min(minLines, maxLines);
  }

  // When n >= 3, any partition into n lines puts 1 word alone on every line (guaranteeing an orphan).
  // Cap targetLines at n - 1 so a 2-word last line is always preferred; callers shrink font size if
  // that tighter line count slightly exceeds maxWidth.
  const maxAllowedLines = n >= 3 ? n - 1 : n;
  const startLines = Math.max(2, Math.min(maxAllowedLines, minLines));
  const maxTryLines = maxLines !== undefined
    ? Math.min(maxAllowedLines, Math.max(startLines, maxLines))
    : Math.min(maxAllowedLines, minLines + 1);
  const unit = Math.max(1, maxWidth);
  let bestLines: string[] | null = null;
  let bestCost = Infinity;

  for (let targetLines = startLines; targetLines <= maxTryLines; targetLines += 1) {
    const ideal = wholeWidth / targetLines;
    const idealUnit = ideal / unit;
    // dp[k][i] = min cost to place words[0..i) onto k lines.
    const dp: number[][] = Array.from({ length: targetLines + 1 }, () => Array<number>(n + 1).fill(Infinity));
    const prev: number[][] = Array.from({ length: targetLines + 1 }, () => Array<number>(n + 1).fill(-1));
    dp[0]![0] = 0;

    for (let k = 1; k <= targetLines; k += 1) {
      const isLast = k === targetLines;
      for (let i = k; i <= n; i += 1) {
        const minStart = k - 1;
        for (let j = minStart; j < i; j += 1) {
          const prevCost = dp[k - 1]![j]!;
          if (!Number.isFinite(prevCost)) continue;

          const count = i - j;
          const width = lineWidth(j, i);
          const overflows = count > 1 && width > maxWidth;
          // Scale-invariant penalties so 400 px previews and 24 MP photos keep the exact same priority:
          // orphan (1e6) >> overflow (100+) >> visual rag and line-count tie-breakers (~0..1).
          const overflowRatio = overflows ? (width - maxWidth) / unit : 0;
          const overflowPenalty = overflows ? 100 + overflowRatio * overflowRatio * 500 : 0;

          // Hard penalty against leaving a single word alone on the last line whenever n >= 3.
          const orphanPenalty = isLast && count === 1 && n >= 3 ? 1e6 : 0;

          // Gentle typographic preference against ending a non-final line with a short article/prep.
          const lastWord = words[i - 1]!.toLowerCase().replace(/[^a-z]/gu, '');
          const stickyPenalty = !isLast && count > 1 && SHORT_STICKY_WORDS.has(lastWord) ? idealUnit * idealUnit * 0.14 : 0;

          // Favor even line widths across all lines (slightly gentler on the last line so natural
          // sentence cadence still breathes).
          const diff = (width - ideal) / unit;
          const ragWeight = isLast ? 0.85 : 1.0;
          const ragCost = diff * diff * ragWeight;

          // Slight penalty for adding an extra line when fewer lines already balance cleanly.
          const lineCountBias = isLast ? Math.max(0, targetLines - minLines) * idealUnit * idealUnit * 0.35 : 0;

          const total = prevCost + ragCost + stickyPenalty + overflowPenalty + orphanPenalty + lineCountBias;
          if (total < dp[k]![i]!) {
            dp[k]![i] = total;
            prev[k]![i] = j;
          }
        }
      }
    }

    const candidateCost = dp[targetLines]![n]!;
    if (candidateCost < bestCost) {
      bestCost = candidateCost;
      const breaks: number[] = [];
      let cursor = n;
      for (let k = targetLines; k >= 1; k -= 1) {
        const start = prev[k]![cursor]!;
        breaks.push(start);
        cursor = start;
      }
      breaks.reverse();
      const lines: string[] = [];
      for (let idx = 0; idx < breaks.length; idx += 1) {
        const start = breaks[idx]!;
        const end = idx + 1 < breaks.length ? breaks[idx + 1]! : n;
        lines.push(words.slice(start, end).join(' '));
      }
      bestLines = lines;
    }
  }

  return bestLines ?? [whole];
}

/**
 * Wraps `text` into balanced lines within `maxWidth`, preserving explicit paragraph breaks and
 * preventing single-word orphan last lines.
 */
export function balanceWordsLines(
  text: string,
  maxWidth: number,
  measureWidth: (text: string) => number,
  maxLines?: number,
): string[] {
  const normalized = text.replace(/\r\n?/gu, '\n').trim();
  if (!normalized) return [];
  const paragraphs = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    lines.push(...balanceParagraph(paragraph, maxWidth, measureWidth, maxLines));
  }
  return lines;
}

/** Counts words across non-empty whitespace-separated tokens. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}
