import { countNoun } from '@/lib/shell/copyFormat';
import { ASK_REFINE_TURN_WORDS } from './askStepCopy';

/** Collapses internal whitespace and strips "Look closely." and trailing full stops or exclamation marks for short chip labels. */
function cleanChipFragment(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '').replace(/[.!]+ Look closely$/, '');
}

/** Strips a leading prefix (for example "Fix:" or "Try:") so callers can pass either raw or pre-labelled text. */
function stripLeadingPrefix(text: string, prefix: RegExp): string {
  return cleanChipFragment(text).replace(prefix, '').trim();
}

/** Plain-English words for the refine row mounted directly above the photo result bar. */
export const ASK_REFINE_ROW_COPY = Object.freeze({
  group: 'Refine this draft',
  less: 'Less',
  lessText: ASK_REFINE_TURN_WORDS.less,
  more: 'More',
  moreText: ASK_REFINE_TURN_WORDS.more,
  onlyHere: 'Only Here',
  onlyHereHint: 'Click what should change',
  tryAgain: 'Try Again',
  moreMenu: 'Refine…',
  moreMenuName: 'More ways to refine this draft',
  wrongSubject: 'Wrong subject? Click it',
  fixOne: (note: string): string => {
    const cleaned = stripLeadingPrefix(note, /^fix:\s*/iu);
    return cleaned ? `Fix: ${cleaned}` : 'Fix issue';
  },
  fixMany: (count: number): string => `Fix ${countNoun(count, 'issue')}`,
  fixAccessibleName: (note: string, actionLabel?: string, count?: number): string => {
    const cleaned = stripLeadingPrefix(note, /^fix:\s*/iu);
    const suffix = actionLabel?.trim() ? ` (${actionLabel.trim()})` : '';
    if (count !== undefined && count > 1) {
      return cleaned
        ? `Fix ${countNoun(count, 'issue')}, starting with: ${cleaned}${suffix}`
        : `Fix ${countNoun(count, 'issue')}${suffix}`;
    }
    return cleaned ? `Fix: ${cleaned}${suffix}` : `Fix issue${suffix}`;
  },
  tryPart: (part: string): string => {
    const cleaned = stripLeadingPrefix(part, /^try:\s*/iu);
    return cleaned ? `Try: ${cleaned}` : '';
  },
  reasons: Object.freeze({
    edges: Object.freeze({
      label: 'Edges',
      text: 'The edges of the changed area look rough or have a fringe. Clean them up and keep everything else as it is.',
    }),
    colour: Object.freeze({
      label: 'Color',
      text: 'The colour is not right. Match what I asked for more closely and keep the shading and texture.',
    }),
  }),
  paidBadge: 'Paid',
  paidTitle: 'May use paid images',
});
