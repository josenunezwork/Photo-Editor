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
  keyboardInstructions: 'Up and Down or Home and End explore tools. Enter or Space chooses a tool. Esc returns to the canvas.',
  /** The Pro rail, where one button can hold several tools. */
  keyboardInstructionsSlots: 'Up and Down or Home and End explore tools. Right opens the other tools of a button. Enter or Space chooses a tool. Esc returns to the canvas.',
  /** Under a shared slot's tooltip, naming the tools behind it. */
  slotHold: (labels: readonly string[]) => 'Hold for ' + labels.join(', '),
  slotMenu: (label: string) => label + ' and related tools',
  next: 'Show more tools',
  /**
   * Why every tool and the More menu are inert with no document. Worded exactly as the
   * status hint (`statusHintText` in lib/shell/statusHints.ts), so the rail's tooltip, a tool's
   * accessible name and the menu all give one reason in one spelling; a test holds them equal.
   */
  noDocument: 'Open, paste, or create a document to start editing.',
  overflowHint: 'More tools are available in this column.',
  previous: 'Show previous tools',
  /** Headings of the More list, one for each family that has a tool in it. */
  moreFamilies: { arrange: 'Arrange', select: 'Select', crop: 'Crop', paint: 'Paint', fill: 'Fill', retouch: 'Retouch', draw: 'Draw', view: 'View' },
  moreToolsSelected: (label: string) => label + ' is selected. Open to choose another tool.',
  moreToolsSummary: (count: number) => (
    countNoun(count, 'more tool') + ', including Lasso, Quick Selection, Pencil, Clone, and Liquify.'
  ),
} as const;
