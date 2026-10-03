/**
 * The tool rail's user-facing sentences, following `documentTabStripCopy.ts` and
 * `toolOptionsBarCopy.ts`.
 *
 * `moreToolsSummary` takes the count from `MORE_TOOL_IDS` at the render site. The
 * sentence it replaced was a hard-coded list of five labels while the menu below it
 * was already built from the registry and held fourteen, so the tooltip denied nine
 * tools existed — including every vector and every retouch tool. Deriving the count
 * means the next tool added to the group is announced without editing this file, and
 * the opening count keeps the body inside the tooltip's 230px column instead of
 * spilling fourteen labels over five lines.
 */

import { countNoun } from '@/lib/shell/copyFormat';

export const TOOLBAR_COPY = {
  keyboardInstructions: 'Up and Down or Home and End explore tools. Enter or Space chooses a tool. Escape returns to the canvas.',
  next: 'Show more tools',
  overflowHint: 'More tools are available in this column.',
  previous: 'Show previous tools',
  moreToolsSelected: (label: string) => label + ' is selected. Open to choose another specialist tool.',
  moreToolsSummary: (count: number) => (
    countNoun(count, 'more tool') + ', including Lasso, Magic Wand, Pencil, Clone, and Liquify.'
  ),
} as const;
