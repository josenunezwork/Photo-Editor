import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_METHOD_GROUP_DECISION_COPY as DECISION_COPY } from './projectMethodGroupDecisionCopy';
import type { GroupDecisionKind } from './projectMethodGroupDecisions';

const DELIVERY_ACTION: Readonly<Record<GroupDecisionKind, string>> = {
  original: 'Use Input Originals',
  omit: 'Leave Out of This Delivery',
};

/** Copy for choosing which photos of a Need a check group a delivery decision covers. */
export const PROJECT_METHOD_CHECK_SELECTION_COPY = {
  include: (title: string) => `Include ${title}`,
  /** One button: Tick All while any photo in the group is unticked, then Tick None. */
  tickAll: 'Tick All',
  tickNone: 'Tick None',
  /** The group's overflow menu: Select in the Project and the group's check list. */
  more: 'More',
  ticked: (ticked: number, total: number) => `${ticked} of ${countNoun(total, 'photo')} ticked`,
  help: 'Delivery choices apply to ticked photos. Space ticks the focused photo.',
  /** With every photo ticked the label is exactly the whole-group label. */
  delivery: (kind: GroupDecisionKind, ticked: number, total: number) => ticked === total
    ? DECISION_COPY[kind](total)
    : `${DELIVERY_ACTION[kind]} (${ticked} of ${total})`,
} as const;
